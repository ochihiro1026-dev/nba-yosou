"""毎日18時（JST）に GitHub Actions から実行されるメイン処理（15時半ごろに結果確認だけの回もある）。

1. ESPN（キー不要）で前後2週間の日程・結果、順位表、欠場者を取得
2. The Odds API で日本の朝に行われる試合のハンデ（スプレッド）を取得（1回1クレジット）
3. ハンデとオッズから点差の分布を作り、日本式の推定ハンデ・予想スコア・★評価を計算
4. 前日までの予想の結果を確認して振り返りデータを更新
5. docs/data/*.json に書き出し → GitHub Pages のサイトが読み込む

RESULTS_ONLY=1 のときは 1・4 だけ（オッズを取らないのでクレジットを使わない）。
"""
import json
import os
import sys
import urllib.request
from datetime import date, datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import analysis as an  # noqa: E402
import history as hs  # noqa: E402
import jp_handicap as jh  # noqa: E402
import model as md  # noqa: E402
import sources as src  # noqa: E402
import teams as tm  # noqa: E402
from config import (ARCHIVE_DAYS, JST, ODDS_MARKETS, ODDS_REGIONS, OT_INCLUDED, PAYOUT_RATE, SLATE_HOUR,  # noqa: E402
                    STRICT_BUMP)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "docs", "data")
WEEK = "月火水木金土日"


def iso(s):
    return an._iso(s)


def now_jst():
    fixed = os.environ.get("NOW_JST", "").strip()  # テスト用
    if fixed:
        return datetime.fromisoformat(fixed).replace(tzinfo=JST)
    return datetime.now(JST)


def slate_window(now):
    d = now.date() if now.hour >= SLATE_HOUR else (now - timedelta(days=1)).date()
    start = datetime(d.year, d.month, d.day, SLATE_HOUR, 0, tzinfo=JST)
    return d, start, start + timedelta(hours=24)


def fmt_jst(dt):
    j = dt.astimezone(JST)
    return f"{j.month}/{j.day}({WEEK[j.weekday()]}) {j:%H:%M}"


def md_w(d):
    return f"{d.month}/{d.day}({WEEK[d.weekday()]})"


def utc_str(dt):
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


# ---------------------------------------------------------------- オッズの整理

def parse_books(ev):
    home, away = ev["home_team"], ev["away_team"]
    books, updated = [], []
    for bm in ev.get("bookmakers", []):
        for mk in bm.get("markets", []):
            if mk.get("key") != "spreads":
                continue
            oc = mk.get("outcomes", [])
            oh = next((o for o in oc if o.get("name") == home), None)
            oa = next((o for o in oc if o.get("name") == away), None)
            if not (oh and oa) or oh.get("point") is None or oa.get("point") is None:
                continue
            if abs(float(oh["point"]) + float(oa["point"])) > 1e-6 or oh["price"] <= 1 or oa["price"] <= 1:
                continue
            books.append({"key": bm["key"], "title": bm.get("title", bm["key"]), "line": float(oh["point"]),
                          "ph": oh["price"], "pa": oa["price"]})
            if mk.get("last_update"):
                updated.append(mk["last_update"])
    return books, (max(updated) if updated else None)


def find_game(games, hk, ak, when, hours=8):
    for g in games:
        if g["h"] == hk and g["a"] == ak and abs((g["when"] - when).total_seconds()) <= hours * 3600:
            return g
    return None


# ---------------------------------------------------------------- 1試合の分析

def team_block(key, name_en, stand, cal, tip, inj, venue):
    s = stand.get(key) or {}
    sch = an.schedule_info(cal, key, tip)
    b = {"key": key, "name_ja": tm.ja(key), "name_en": name_en, "aliases": tm.aliases(key), "venue": venue,
         "conf": s.get("conf") or tm.conf(key), "seed": s.get("seed"), "n_conf": s.get("n_conf"),
         "w": s.get("w"), "l": s.get("l"), "pct": s.get("pct"), "ppg": s.get("ppg"), "oppg": s.get("oppg"),
         "diff": s.get("diff"), "streak": s.get("streak"), "home": s.get("home"), "road": s.get("road"), "l10": s.get("l10"),
         "injuries": inj.get(key, [])}
    b.update(sch)
    return b


def lines_of(mu):
    """平均点差 → 本命・勝率・点差の分布・推定ハンデ（延長を含めるかは config の OT_INCLUDED）。"""
    dist_h = md.margin_dist_home(mu)
    ph = md.win_prob_home(dist_h)
    fav = "h" if mu >= 0 else "a"
    dist = dist_h if fav == "h" else list(reversed(dist_h))
    k_fair = jh.fair_line(dist)
    k_est = min(jh.MAX_K, k_fair + STRICT_BUMP)
    return {"fav": fav, "prob": {"h": round(ph, 4), "a": round(1 - ph, 4)}, "margin": [round(p, 6) for p in dist],
            "line": {"fair": k_fair, "fair_label": jh.label(k_fair), "est": k_est, "est_label": jh.label(k_est)}}


def analyze(ev, ctx_data, slate):
    stand, cal, inj, games = ctx_data
    hk, ak = tm.key_of(ev["home_team"]), tm.key_of(ev["away_team"])
    if not hk or not ak:
        src._warn(f"チーム名を判別できません: {ev['home_team']} / {ev['away_team']}")
        return None
    books, updated = parse_books(ev)
    if not books:
        return None
    mu, basis = md.consensus(books)
    base = lines_of(mu)

    tip = iso(ev["commence_time"])
    home = team_block(hk, ev["home_team"], stand, cal, tip, inj, "home")
    away = team_block(ak, ev["away_team"], stand, cal, tip, inj, "away")
    lines = [b["line"] for b in books]

    pin = next((b for b in books if b["key"] == "pinnacle"), None)
    g = find_game(games, hk, ak, tip)
    score = md.predicted_score(mu, home, away)

    return {
        "id": ev["id"], "espn_id": g["id"] if g else None, "slate": slate,
        "kickoff": tip.astimezone(JST).isoformat(), "kickoff_jst": fmt_jst(tip),
        "home": home, "away": away, "fav": base["fav"],
        "odds": {"pinnacle": {"line": pin["line"], "ph": pin["ph"], "pa": pin["pa"]} if pin else None,
                 "avg_line": round(sum(lines) / len(lines), 2), "min_line": min(lines), "max_line": max(lines),
                 "books": len(books), "book_names": [b["title"] for b in books][:30], "basis": basis,
                 "updated": iso(updated).astimezone(JST).strftime("%m/%d %H:%M") if updated else None},
        "mu": round(mu, 2), "prob": base["prob"], "margin": base["margin"], "score": score, "line": base["line"],
    }


def evaluate(m, players):
    """逆条件（参考表示）・注意タグ・★評価を付ける。★は本ハンデを入れたときにサイト側で付く（ここでは「本ハンデ待ち」）。"""
    home, away, fav = m["home"], m["away"], m["fav"]
    ft, dt = (home, away) if fav == "h" else (away, home)
    k_est = m["line"]["est"]
    for t in (home, away):
        an.mark_injuries(t, players)
    bc = an.back_conditions(ft, dt, k_est)
    played = [t["w"] + t["l"] for t in (home, away) if t.get("w") is not None]
    info_low = len(played) < 2 or min(played) < 8

    flags = []
    for t in (home, away):
        role = "本命" if t is ft else "格下"
        ko = an.key_out_text(t)
        if ko:
            flags.append(f"主力欠場 {t['name_ja']}（{role}）：{ko}")
        dtd = [p for p in t.get("injuries", []) if not p["out"] and p.get("key")]
        if dtd:
            flags.append(f"主力が出場未定 {t['name_ja']}：" + "、".join(f"{p['name']}（{p['ppg']:g}点）" for p in dtd[:3]))
        if t.get("b2b"):
            flags.append(f"{t['name_ja']}（{role}）は連戦（B2B）")
        elif t.get("three_in_four"):
            flags.append(f"{t['name_ja']}（{role}）は4日で3試合目")
    o = m["odds"]
    if o["books"] >= 3 and o["max_line"] - o["min_line"] >= 1.5:
        flags.append(f"業者間でハンデの差が大きい（ホーム {o['min_line']:+g}〜{o['max_line']:+g}）")
    if info_low:
        flags.append("シーズン序盤などでデータが少ない（確信度を下げる）")

    ctx = {"bc": bc["count"], "info_low": info_low, "k_est": k_est,
           "p_fav_win": m["prob"][fav]}
    m["back_cond"] = bc
    m["flags"] = flags
    m["ctx"] = ctx
    m["rating"] = an.rate(m["margin"], k_est, ctx, is_actual=False, payout=PAYOUT_RATE)
    m.pop("checklist", None)
    m.pop("back_ng", None)
    return m


# ---------------------------------------------------------------- 結果確認

def settle_pending(hist, games, now):
    by_id = {g["id"]: g for g in games}
    left = []
    for rec in hs.pending(hist, now):
        g = by_id.get(rec.get("espn_id")) or find_game(games, rec.get("home_key"), rec.get("away_key"), iso(rec["kickoff"]))
        if g and g.get("void"):
            rec["status"] = "void"
        elif g and g["final"] and g["rh"] is not None:
            hs.apply_result(rec, g["rh"], g["ra"], g.get("ot"), g["hs"], g["as"])
        else:
            left.append(rec)
    return left


# ---------------------------------------------------------------- メイン

def main():
    odds_key = os.environ.get("ODDS_API_KEY", "").strip()
    webhook = os.environ.get("DISCORD_WEBHOOK_URL", "").strip()
    site_url = os.environ.get("SITE_URL", "").strip()
    results_only = os.environ.get("RESULTS_ONLY", "").strip() == "1"
    now = now_jst()
    slate, start, end = slate_window(now)
    print(f"[INFO] {now:%Y-%m-%d %H:%M} JST / 対象 {fmt_jst(start)}〜{fmt_jst(end)} / {'結果確認のみ' if results_only else '予想を更新'}")

    # 1) ESPN：前後の日程・結果（休養日数・直近の成績・結果確認）
    days = [slate + timedelta(days=i) for i in range(-14, 5)]
    boards = src.scoreboards(days)
    ok_days = sum(1 for b in boards.values() if b is not None)
    games = an.parse_games(boards.values())
    cal = an.team_games(games)
    src.status["espn"] = f"OK（{ok_days}/{len(days)}日分・{len(games)}試合）" if ok_days else "取得できず"
    print(f"[INFO] ESPN 日程: {src.status['espn']}")

    # 2) 振り返り（結果確認）
    os.makedirs(os.path.join(DATA, "archive"), exist_ok=True)
    hist_path = os.path.join(DATA, "history.json")
    hist = hs.load(hist_path)
    hs.apply_rule(hist)
    left = settle_pending(hist, games, now)
    old_days = sorted({an.us_day(iso(r["kickoff"])) for r in left} - set(days))
    if old_days:
        extra = an.parse_games(src.scoreboards(old_days[-10:]).values())
        settle_pending(hist, extra, now)
    for rec in hs.pending(hist, now, hours=96):
        rec["status"] = "unknown"

    if results_only:
        hs.save(hist_path, hist, now)
        print(f"[INFO] 結果確認のみ完了（{sum(1 for r in hist['records'] if r.get('status') == 'final')}試合確定）")
        return

    # 判定のやり方を変えたときの再判定：今の予想（オッズ・日程・欠場）をそのまま使い、★だけ付け直す（オッズは取り直さない）
    if os.environ.get("RERATE", "").strip() == "1":
        with open(os.path.join(DATA, "latest.json"), encoding="utf-8") as f:
            payload = json.load(f)
        players = an.build_players(src.players())
        if bool(payload["settings"].get("ot")) != OT_INCLUDED:  # 延長の決まりが変わったときは推定ハンデも出し直す
            for m in payload["matches"]:
                m.update(lines_of(m["mu"]))
        payload["settings"]["ot"] = OT_INCLUDED
        payload["matches"] = [evaluate(m, players) for m in payload["matches"]]
        payload["status"]["players"] = f"OK（{len(players)}人）" if players else "取得できず"
        payload["rerated_jst"] = fmt_jst(now)
        hs.upsert(hist, payload["matches"], now)
        hs.save(hist_path, hist, now)
        write_payload(payload, date.fromisoformat(payload["slate"]), now)
        print(f"[INFO] 再判定しました（{len(payload['matches'])}試合・オッズは取り直していません）")
        return

    # 保存のときにほかの更新（結果確認）とぶつかった場合の入れ直し：さっき作った予想をそのまま使う（オッズは取り直さない）
    reuse = os.environ.get("REUSE_LATEST", "").strip()
    if reuse:
        with open(reuse, encoding="utf-8") as f:
            payload = json.load(f)
        hs.upsert(hist, payload["matches"], now)
        hs.save(hist_path, hist, now)
        write_payload(payload, slate, now)
        print(f"[INFO] 予想を入れ直しました（{len(payload['matches'])}試合・オッズは取り直していません）")
        return

    if not odds_key and not src.MOCK_DIR:
        raise SystemExit("ODDS_API_KEY が未設定です（Settings → Secrets and variables → Actions）")

    # 3) 試合の有無（無料）→ 試合がある日だけハンデを取る（1クレジット）
    t_from, t_to = utc_str(max(now, start)), utc_str(end)
    evs = src.odds_events(odds_key, t_from, t_to)
    odds = src.odds_odds(odds_key, t_from, t_to, ODDS_REGIONS, ODDS_MARKETS) if evs else []
    if not evs and src.status["odds"] == "未取得":
        src.status["odds"] = "対象の試合なし（クレジット消費なし）"
    print(f"[INFO] 対象の試合: {len(evs)} / オッズ: {len(odds)}")

    stand = an.build_standings(src.standings())
    src.status["standings"] = f"OK（{len(stand)}チーム）" if stand else "取得できず"
    inj_body = src.injuries()
    inj = an.build_injuries(inj_body)
    src.status["injuries"] = f"OK（{sum(len(v) for v in inj.values())}人）" if inj_body else "取得できず"

    players = an.build_players(src.players())
    src.status["players"] = f"OK（{len(players)}人）" if players else "取得できず"
    matches = []
    for ev in odds:
        ko = iso(ev["commence_time"])
        if not (start <= ko < end) or ko <= now:
            continue
        m = analyze(ev, (stand, cal, inj, games), slate.isoformat())
        if m:
            matches.append(evaluate(m, players))
    matches.sort(key=lambda m: m["kickoff"])
    print(f"[INFO] 分析した試合: {len(matches)}")

    hs.upsert(hist, matches, now)
    hs.save(hist_path, hist, now)

    # 4) 書き出し
    nd = slate + timedelta(days=1)
    payload = {
        "generated_at": now.isoformat(timespec="minutes"), "generated_jst": fmt_jst(now),
        "slate": slate.isoformat(), "slate_label": f"{md_w(slate)} 発売（{md_w(nd)} 朝の試合）",
        "window": [start.isoformat(), end.isoformat()],
        "settings": {"strict_bump": STRICT_BUMP, "payout": PAYOUT_RATE, "ot": OT_INCLUDED},
        "status": {"odds": src.status["odds"], "odds_remaining": src.status["odds_remaining"],
                   "espn": src.status["espn"], "standings": src.status.get("standings"), "injuries": src.status["injuries"],
                   "players": src.status.get("players"),
                   "warnings": src.status["warnings"][:10]},
        "matches": matches,
    }
    write_payload(payload, slate, now)
    print(f"[INFO] 書き出し完了: {len(matches)}試合 / オッズ残り {src.status['odds_remaining']}")
    notify(webhook, payload, site_url)


def write_payload(payload, slate, now):
    day = payload.get("slate") or slate.isoformat()
    with open(os.path.join(DATA, "latest.json"), "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
    with open(os.path.join(DATA, "archive", f"{day}.json"), "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
    prune_archive(now)


def prune_archive(now):
    folder = os.path.join(DATA, "archive")
    limit = (now - timedelta(days=ARCHIVE_DAYS)).date().isoformat()
    dates = []
    for fn in sorted(os.listdir(folder)):
        if not fn.endswith(".json") or fn == "index.json":
            continue
        d = fn[:-5]
        if d < limit:
            os.remove(os.path.join(folder, fn))
        else:
            dates.append(d)
    with open(os.path.join(folder, "index.json"), "w", encoding="utf-8") as f:
        json.dump(sorted(dates, reverse=True), f)


def notify(webhook, payload, site_url):
    if not webhook:
        return
    lines = [f"🏀 NBA予想を更新しました（{payload['generated_jst']}）", f"{payload['slate_label']}：{len(payload['matches'])}試合（★は本ハンデを入れると付きます）"]
    for m in payload["matches"][:15]:
        fav = m["home"] if m["fav"] == "h" else m["away"]
        dog = m["away"] if m["fav"] == "h" else m["home"]
        lines.append(f"・{m['kickoff_jst']} {fav['name_ja']}<{m['line']['est_label']}> × {dog['name_ja']}")
    if site_url:
        lines.append(site_url)
    req = urllib.request.Request(webhook, data=json.dumps({"content": "\n".join(lines)}).encode("utf-8"),
                                 headers={"Content-Type": "application/json", "User-Agent": "nba-yosou"}, method="POST")
    try:
        urllib.request.urlopen(req, timeout=15)
    except Exception as e:  # noqa: BLE001
        print(f"[WARN] Discord 通知失敗: {e}")


if __name__ == "__main__":
    main()
