"""ESPN データの整理・大差チェック・逆NG条件・注意タグ・★評価。
★評価のロジックは docs/js/handicap.js の rate() と同じ（サイトで本ハンデを入れたときに同じ計算をする）。
"""
import math
from datetime import datetime, timedelta, timezone

import jp_handicap as jh
import teams as tm
from config import BACK_HEAVY


def _iso(s):
    s = s.replace("Z", "+00:00")
    if len(s) == 22 and s[16] == "+":  # "2026-12-03T00:00+00:00"（秒なし）
        s = s[:16] + ":00" + s[16:]
    return datetime.fromisoformat(s)


def us_day(dt):
    """米国（東部）の日付。連戦（B2B）の判定に使う。"""
    return (dt.astimezone(timezone.utc) - timedelta(hours=6)).date()


def _rec(summary):
    try:
        w, l = (int(x) for x in str(summary).split("-")[:2])
        return {"w": w, "l": l, "text": f"{w}勝{l}敗", "pct": (w / (w + l)) if w + l else None}
    except (ValueError, TypeError):
        return None


# ---------------------------------------------------------------- 順位表

def build_standings(body):
    """{key: {conf, seed, w, l, pct, ppg, oppg, diff, streak, home, road, l10}}"""
    out = {}
    for child in (body or {}).get("children", []) or []:
        cname = child.get("name") or child.get("abbreviation") or ""
        conf = "東" if "east" in cname.lower() else "西" if "west" in cname.lower() else ""
        entries = ((child.get("standings") or {}).get("entries")) or []
        for e in entries:
            t = e.get("team") or {}
            key = tm.key_of(t.get("displayName"), t.get("name"), t.get("abbreviation"))
            if not key:
                continue
            st = {}
            recs = {}
            for s in e.get("stats", []) or []:
                if s.get("summary") is not None and s.get("type") in ("total", "home", "road", "lasttengames"):
                    recs[s["type"]] = s["summary"]
                elif s.get("name"):
                    st[s["name"]] = s
            val = lambda n: (st.get(n) or {}).get("value")  # noqa: E731
            w, l = val("wins"), val("losses")
            out[key] = {
                "conf": conf or tm.conf(key), "n_conf": len(entries), "seed": int(val("playoffSeed")) if val("playoffSeed") else None,
                "w": int(w) if w is not None else None, "l": int(l) if l is not None else None,
                "pct": val("winPercent"), "ppg": _r1(val("avgPointsFor")), "oppg": _r1(val("avgPointsAgainst")),
                "diff": _r1(val("differential")), "streak": (st.get("streak") or {}).get("displayValue"),
                "home": _rec(recs.get("home")), "road": _rec(recs.get("road")), "l10": _rec(recs.get("lasttengames")),
            }
    return out


def _r1(x):
    return round(float(x), 1) if x is not None else None


# ---------------------------------------------------------------- 試合日程・結果

def parse_games(boards):
    """ESPN scoreboard（複数日）→ 試合のリスト。"""
    games = {}
    for body in boards:
        for ev in (body or {}).get("events", []) or []:
            comp = (ev.get("competitions") or [{}])[0]
            st = ((comp.get("status") or ev.get("status") or {}).get("type")) or {}
            name = st.get("name") or ""
            void = "POSTPONED" in name or "CANCEL" in name
            sides = {}
            for c in comp.get("competitors", []) or []:
                t = c.get("team") or {}
                key = tm.key_of(t.get("displayName"), t.get("name"), t.get("abbreviation"))
                score = c.get("score")
                if isinstance(score, dict):
                    score = score.get("value", score.get("displayValue"))
                try:
                    score = int(float(score)) if score not in (None, "") else None
                except (TypeError, ValueError):
                    score = None
                sides[c.get("homeAway")] = (key, score)
            if "home" not in sides or "away" not in sides or not sides["home"][0] or not sides["away"][0]:
                continue
            try:
                when = _iso(ev.get("date") or comp.get("date"))
            except Exception:  # noqa: BLE001
                continue
            done = bool(st.get("completed"))
            games[ev.get("id")] = {
                "id": ev.get("id"), "when": when, "day": us_day(when), "h": sides["home"][0], "a": sides["away"][0],
                "hs": sides["home"][1] if done else None, "as": sides["away"][1] if done else None, "final": done,
                "ot": done and ("OT" in (st.get("shortDetail") or st.get("detail") or "")), "void": void,
            }
    return sorted(games.values(), key=lambda g: g["when"])


def team_games(games):
    cal = {}
    for g in games:
        if g.get("void"):
            continue
        cal.setdefault(g["h"], []).append(g)
        cal.setdefault(g["a"], []).append(g)
    return cal


def _md(d):
    return f"{d.month}/{d.day}"


def schedule_info(cal, key, tip):
    """休養・連戦・直近5試合・次の試合。"""
    gs = cal.get(key) or []
    day = us_day(tip)
    prev = [g for g in gs if g["day"] < day]
    nxt = [g for g in gs if g["day"] > day]
    out = {"rest": None, "b2b": False, "three_in_four": False, "prev_match": None, "next_gap": None, "next_match": None,
           "form": [], "form_detail": [], "road_trip": 0}
    if prev:
        p = prev[-1]
        out["rest"] = (day - p["day"]).days
        out["b2b"] = out["rest"] == 1
        out["three_in_four"] = sum(1 for g in prev if (day - g["day"]).days <= 3) >= 2
        out["prev_match"] = _game_info(p, key)
    if nxt:
        out["next_gap"] = (nxt[0]["day"] - day).days
        out["next_match"] = _game_info(nxt[0], key)
    fin = [g for g in prev if g["final"] and g["hs"] is not None]
    for g in fin[-5:]:
        info = _game_info(g, key)
        out["form"].append(info["r"])
        out["form_detail"].append(info)
    return out


def _game_info(g, key):
    home = g["h"] == key
    opp = g["a"] if home else g["h"]
    info = {"date": _md(g["day"]), "opp": tm.ja(opp), "ha": "ホーム" if home else "アウェイ", "r": None, "score": None}
    if g["final"] and g["hs"] is not None:
        mine, theirs = (g["hs"], g["as"]) if home else (g["as"], g["hs"])
        info["r"] = "W" if mine > theirs else "L"
        info["score"] = f"{mine}-{theirs}" + ("(OT)" if g.get("ot") else "")
    return info


# ---------------------------------------------------------------- 欠場者

STATUS_JA = {"Out": "欠場", "Day-To-Day": "出場未定", "Questionable": "出場微妙", "Doubtful": "欠場濃厚", "Probable": "出場濃厚",
             "Suspension": "出場停止", "Out For Season": "今季絶望"}


def build_injuries(body):
    out = {}
    for t in (body or {}).get("injuries", []) or []:
        key = tm.key_of(t.get("displayName"))
        if not key:
            continue
        lst = []
        for inj in t.get("injuries", []) or []:
            a = inj.get("athlete") or {}
            st = inj.get("status") or ""
            det = inj.get("details") or {}
            lst.append({
                "name": a.get("displayName") or a.get("shortName") or "?",
                "pos": ((a.get("position") or {}).get("abbreviation")) or "",
                "status": STATUS_JA.get(st, st), "out": st in ("Out", "Out For Season", "Suspension", "Doubtful"),
                "type": det.get("type") or "", "ret": det.get("returnDate") or "",
                "date": (inj.get("date") or "")[:10],
            })
        lst.sort(key=lambda x: (not x["out"], x["name"]))
        out[key] = lst
    return out


# ---------------------------------------------------------------- 大差チェック・逆NG・注意タグ

def rest_label(t):
    r = t.get("rest")
    if r is None:
        return "不明"
    if r == 1:
        return "連戦(B2B)"
    return f"中{r - 1}日"


def checklist(fav, dog, fav_is_home):
    items = []

    def add(key, label, ok):
        items.append({"key": key, "label": label, "ok": bool(ok)})

    if fav.get("diff") is not None:
        add("fav_diff", f"本命の得失点差（1試合平均{fav['diff']:+.1f} / 基準+5.0以上）", fav["diff"] >= 5.0)
    if dog.get("diff") is not None:
        add("dog_diff", f"格下の得失点差（1試合平均{dog['diff']:+.1f} / 基準-4.0以下）", dog["diff"] <= -4.0)
    l10 = fav.get("l10")
    if l10:
        add("fav_form", f"本命の好調（直近10試合{l10['w']}勝{l10['l']}敗 / 基準7勝以上）", l10["w"] >= 7)
    if fav.get("rest") is not None and dog.get("rest") is not None:
        ok = (dog["b2b"] and fav["rest"] >= 2) or (dog["three_in_four"] and not fav["three_in_four"] and fav["rest"] >= 2)
        add("rest_gap", f"休養差（本命 {rest_label(fav)}・格下 {rest_label(dog)} / 基準：格下だけ連戦）", ok)
    if fav_is_home and fav.get("home") and (fav["home"]["w"] + fav["home"]["l"]) >= 4:
        add("venue", f"本命のホーム成績（{fav['home']['text']} / 基準 勝率.650以上）", fav["home"]["pct"] >= 0.65)
    elif not fav_is_home and dog.get("home") and (dog["home"]["w"] + dog["home"]["l"]) >= 4:
        add("venue", f"格下のホーム成績（{dog['home']['text']} / 基準 勝率.350以下）", dog["home"]["pct"] <= 0.35)
    count = sum(1 for i in items if i["ok"])
    ok = {i["key"] for i in items if i["ok"]}
    combo = {"fav_diff", "dog_diff", "fav_form"} <= ok
    if combo:
        count = max(count, 4)
    return {"items": items, "count": count, "combo": combo, "total": len(items)}


def back_ng(fav, dog, fav_is_home):
    out = []
    if dog.get("diff") is not None and dog["diff"] <= -7.0:
        out.append(f"格下の得失点差が大きくマイナス（1試合平均{dog['diff']:+.1f}）")
    if fav_is_home and dog.get("b2b"):
        out.append("本命がホーム×格下がアウェイの連戦（B2B）")
    form = fav.get("form") or []
    if fav_is_home and (fav.get("pct") or 0) >= 0.6 and form and form[-1] == "L":
        out.append("強い本命が直前の敗戦後のホーム戦（反発しやすい）")
    return out


def dog_strong(dog):
    return bool((dog.get("pct") is not None and dog["pct"] >= 0.5) or (dog.get("diff") is not None and dog["diff"] >= 0))


# ---------------------------------------------------------------- ★評価（handicap.js と同じ）


def _round(x):
    return int(math.floor(x + 0.5))


def _pts(k):
    return ("%.2f" % (k / 20.0)).rstrip("0").rstrip(".")


def rate(dist, k, ctx, is_actual=False, payout=1.90):
    d = jh.metrics(dist, k, "dashi", payout)
    b = jh.metrics(dist, k, "back", payout)
    reasons = []

    s = 2.0 + max(-1.5, min(1.5, d["win_equiv"] * 12))
    c = ctx.get("c", 0)
    if c >= 4:
        s += 1.25
        reasons.append(f"大差チェック{c}項目に該当")
    elif c == 3:
        s += 0.75
        reasons.append("大差チェック3項目に該当")
    elif c == 2:
        s += 0.25
        reasons.append("大差チェック2項目に該当")
    if d["get"] >= 0.58:
        s += 0.5
        reasons.append(f"出しの貰い確率{_round(d['get'] * 100)}%（一部勝ち含む）")
    elif d["get"] >= 0.54:
        s += 0.25
        reasons.append(f"出しの貰い確率{_round(d['get'] * 100)}%（一部勝ち含む）")
    cap = 5
    if ctx.get("info_low"):
        s -= 0.5
        cap = min(cap, 3)
        reasons.append("データが少ないので確信度を下げた")
    if k >= 200:
        s -= 0.25
        reasons.append("10点以上のハンデは終盤に点差が縮まりやすい")
    if ctx.get("fav_b2b"):
        s -= 0.5
        reasons.append("本命が連戦（B2B）")
    dashi_stars = max(1, min(cap, _round(s)))

    back_stars = 0
    heavy = k - ctx.get("k_est", k)
    if is_actual and heavy >= BACK_HEAVY and ctx.get("back_ng", 0) == 0:
        sb = 2.0 + max(-1.0, min(1.5, b["win_equiv"] * 12))
        if ctx.get("dog_strong"):
            sb += 0.5
        if ctx.get("fav_b2b"):
            sb += 0.5
        bcap = 4 if (ctx.get("dog_strong") and ctx.get("fav_b2b")) else 3
        back_stars = max(1, min(bcap, _round(sb)))

    if back_stars >= 3 and back_stars > dashi_stars:
        side, stars = "back", back_stars
        reasons.insert(0, f"本ハンデが推定より{_pts(heavy)}点重い（逆の例外条件）")
    elif dashi_stars >= 3:
        side, stars = "dashi", dashi_stars
    else:
        side, stars = "pass", dashi_stars
    if d["win_equiv"] > 0.03:
        reasons.append(f"このラインは出し有利（勝ち換算{d['win_equiv'] * 100:+.1f}%）")
    elif d["win_equiv"] < -0.03:
        reasons.append(f"このラインは出しに厳しい（勝ち換算{d['win_equiv'] * 100:+.1f}%）")
    return {"side": side, "stars": stars, "dashi_stars": dashi_stars, "back_stars": back_stars,
            "reasons": reasons, "dashi": _slim(d), "back": _slim(b)}


def _slim(m):
    return {k: (round(v, 4) if isinstance(v, float) else {kk: round(vv, 4) for kk, vv in v.items()})
            for k, v in m.items()}
