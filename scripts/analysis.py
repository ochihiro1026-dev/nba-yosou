"""ESPN データの整理・逆条件・主力の欠場・★評価。
★評価のロジックは docs/js/handicap.js の rate() と同じ（サイトで本ハンデを入れたときに同じ計算をする）。
"""
import math
import re
from datetime import datetime, timedelta, timezone

import jp_handicap as jh
import teams as tm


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
                ls = [l.get("value") for l in c.get("linescores") or []]
                try:
                    reg = int(sum(float(v or 0) for v in ls[:4])) if len(ls) >= 4 else score
                except (TypeError, ValueError):
                    reg = score
                sides[c.get("homeAway")] = (key, score, reg, len(ls))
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
                # 判定用：延長を含めない4Q終了時点のスコア
                "rh": sides["home"][2] if done else None, "ra": sides["away"][2] if done else None,
                "ot": done and (sides["home"][3] > 4 or "OT" in (st.get("shortDetail") or st.get("detail") or "")), "void": void,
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


# ---------------------------------------------------------------- 逆条件（12/20〜）
# 12/3〜12/20朝の104試合の振り返りから。「見た目に差がある試合ほど本命が買われすぎる」ので、
# 本命側に当てはまる数を数えて、2個以上なら逆を推奨する（結果を見てから作った条件なので週ごとに検証し続ける）。

def rest_label(t):
    r = t.get("rest")
    if r is None:
        return "不明"
    if r == 1:
        return "連戦(B2B)"
    return f"中{r - 1}日"


def streak_of(t):
    m = re.match(r"([WL])(\d+)$", str(t.get("streak") or ""))
    return (m.group(1), int(m.group(2))) if m else (None, 0)


def last5_margin(t):
    ms = []
    for f in t.get("form_detail") or []:
        m = re.match(r"(\d+)-(\d+)", f.get("score") or "")
        if m:
            ms.append(int(m.group(1)) - int(m.group(2)))
    return round(sum(ms) / len(ms), 1) if ms else None


def back_conditions(fav, dog, k_est):
    items = []

    def add(key, label, ok):
        items.append({"key": key, "label": label, "ok": bool(ok)})

    add("big_line", f"ハンデ10点以上（推定 {k_est / 20:g}点）", k_est >= 200)
    l10 = fav.get("l10") or {}
    fs, fn = streak_of(fav)
    hot = (l10.get("w") or 0) >= 7 or (fs == "W" and fn >= 3)
    bits = []
    if l10:
        bits.append(f"直近10試合{l10['w']}勝{l10['l']}敗")
    if fs:
        bits.append(f"{fn}{'連勝' if fs == 'W' else '連敗'}中")
    add("fav_hot", "本命が好調（" + "・".join(bits or ["データなし"]) + " / 基準：10試合7勝以上か3連勝以上）", hot)
    ds, dn = streak_of(dog)
    l5 = last5_margin(dog)
    cold = (ds == "L" and dn >= 3) or (l5 is not None and l5 <= -8)
    bits = []
    if ds:
        bits.append(f"{dn}{'連勝' if ds == 'W' else '連敗'}中")
    if l5 is not None:
        bits.append(f"直近5試合 平均{l5:+.1f}点")
    add("dog_cold", "格下が不調（" + "・".join(bits or ["データなし"]) + " / 基準：3連敗以上か5試合平均-8点以下）", cold)
    tired = bool(fav.get("b2b") or fav.get("three_in_four"))
    add("fav_tired", f"本命が連戦（{rest_label(fav)}" + ("・4日で3試合目" if fav.get("three_in_four") else "") + " / 基準：連戦か4日で3試合目）", tired)
    return {"items": items, "count": sum(1 for i in items if i["ok"]), "total": len(items)}


# ---------------------------------------------------------------- 主力の欠場（表示だけ。判定には使わない）
KEY_PPG = 15.0  # 今季平均15点以上（5試合以上出場）を主力とする
ACE_PPG = 22.0


def _plain_name(s):
    import unicodedata
    return re.sub(r"[^a-z]", "", unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode().lower())


def build_players(body):
    """ESPN byathlete → {名前: 平均得点}（5試合以上出場）"""
    out = {}
    if not body:
        return out
    cats = {c.get("name"): c.get("names") or [] for c in body.get("categories") or []}
    try:
        i_pts = cats["offensive"].index("avgPoints")
        i_gp = cats["general"].index("gamesPlayed")
    except (KeyError, ValueError):
        return out
    for a in body.get("athletes") or []:
        vals = {c.get("name"): c.get("values") or [] for c in a.get("categories") or []}
        try:
            ppg = float(vals["offensive"][i_pts])
            gp = float(vals["general"][i_gp])
        except (KeyError, IndexError, TypeError, ValueError):
            continue
        if gp >= 5:
            out[_plain_name((a.get("athlete") or {}).get("displayName"))] = round(ppg, 1)
    return out


def mark_injuries(team, players):
    """欠場者に今季の平均得点と主力フラグを付ける。"""
    for p in team.get("injuries") or []:
        ppg = players.get(_plain_name(p.get("name")))
        p["ppg"] = ppg
        p["key"] = bool(ppg is not None and ppg >= KEY_PPG)


def key_out_text(team):
    ks = [p for p in team.get("injuries") or [] if p.get("key") and p.get("out")]
    if not ks:
        return None
    return "、".join(f"{p['name']}（{p['ppg']:g}点）" for p in sorted(ks, key=lambda p: -(p["ppg"] or 0))[:3])


# ---------------------------------------------------------------- ★評価（handicap.js と同じ）


def _round(x):
    return int(math.floor(x + 0.5))


def _sgn(x):
    return f"{x * 100:+.1f}%"


# ★は「本ハンデと推定ハンデのズレ」で付ける（2026-12-25〜）。
# 過去15シーズン17,540試合で、逆条件の数は勝敗に関係がなく（0個でも2個以上でも回収率95〜96%）、
# 差が出たのはハンデのズレだけだった（逆は約0.8点以上重い、出しは約0.8点以上軽いと損益が五分を超える）。
STAR4_EV = 0.04   # 期待値（控除10%込み）+4%以上 → ★4（ズレ1.5点前後）
NEAR_EV = -0.02   # -2%以上 → あと少し（★2の見送り）
CARE_GAP = 40     # ズレ2点以上 → ★3まで（推定が古い可能性）
STALE_GAP = 60    # ズレ3点以上 → 見送り（欠場などで推定が古い可能性が高い）


def _pts(k):
    return f"{k / 20:.2f}".rstrip("0").rstrip(".")


def rate(dist, k, ctx, is_actual=False, payout=1.90):
    """本ハンデ k での期待値（控除10%込み）がプラスの側に★3（+4%以上で★4）。推定ハンデのままなら判定しない。
    ctx["k_est"] は k と同じ向き（出し側から見た）推定ハンデ。出し側が推定と逆ならマイナス。"""
    d = jh.metrics(dist, k, "dashi", payout)
    b = jh.metrics(dist, k, "back", payout)
    ev_text = f"期待値（控除10%込み）：逆{_sgn(b['ev'])}・出し{_sgn(d['ev'])}"
    if not is_actual:
        return {"side": "pass", "stars": 1, "dashi_stars": 1, "back_stars": 1, "wait": True, "lean": None,
                "reasons": ["本ハンデを入れると、推定とのズレで判定します"], "dashi": _slim(d), "back": _slim(b)}
    diff = k - ctx.get("k_est", k)
    gap = abs(diff)

    def stars_of(ev):
        if ev >= 0:
            if gap >= STALE_GAP:
                return 2
            return 4 if ev >= STAR4_EV and gap < CARE_GAP and not ctx.get("info_low") else 3
        return 2 if ev >= NEAR_EV else 1

    ds, bs = stars_of(d["ev"]), stars_of(b["ev"])
    lean = "back" if b["ev"] > d["ev"] else "dashi"
    best = bs if lean == "back" else ds
    ja = "逆" if lean == "back" else "出し"
    reasons = ["本ハンデは推定どおり" if gap == 0 else f"本ハンデは推定より{_pts(gap)}点{'重い' if diff > 0 else '軽い'}"]
    if best >= 3:
        side, stars = lean, best
        reasons[0] += f"（{ja}が有利）"
        if gap >= CARE_GAP:
            reasons.append("ズレが2点以上：別の日のハンデや、推定のあとの欠場でないか確認（★3まで）")
        if ctx.get("info_low"):
            reasons.append("シーズン序盤でデータが少ないので★3まで")
    else:
        side, stars = "pass", max(ds, bs)
        if gap >= STALE_GAP:
            reasons.append("ズレが3点以上：別の日のハンデか、推定のあとに欠場が出た可能性が高いので見送り")
        elif stars == 2:
            reasons.append(f"{ja}があと少しで五分（見送り）")
        else:
            reasons.append("ズレが小さく、控除10%を超えないので見送り")
    reasons.append(ev_text)
    return {"side": side, "stars": stars, "dashi_stars": ds, "back_stars": bs, "wait": False, "lean": lean,
            "reasons": reasons, "dashi": _slim(d), "back": _slim(b)}


def _slim(m):
    return {k: (round(v, 4) if isinstance(v, float) else {kk: round(vv, 4) for kk, vv in v.items()})
            for k, v in m.items()}
