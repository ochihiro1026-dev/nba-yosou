"""ネットに出ずに動作確認するためのテスト用データを作る。
使い方: python3 tests/make_mock.py /tmp/mock
        MOCK_DIR=/tmp/mock NOW_JST=2026-12-02T18:00 python3 scripts/update.py
"""
import json
import os
import random
import sys
from datetime import date, datetime, timedelta, timezone

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))
import teams as tm  # noqa: E402

FULL = {
    "ATL": "Atlanta Hawks", "BOS": "Boston Celtics", "BKN": "Brooklyn Nets", "CHA": "Charlotte Hornets", "CHI": "Chicago Bulls",
    "CLE": "Cleveland Cavaliers", "DAL": "Dallas Mavericks", "DEN": "Denver Nuggets", "DET": "Detroit Pistons",
    "GSW": "Golden State Warriors", "HOU": "Houston Rockets", "IND": "Indiana Pacers", "LAC": "Los Angeles Clippers",
    "LAL": "Los Angeles Lakers", "MEM": "Memphis Grizzlies", "MIA": "Miami Heat", "MIL": "Milwaukee Bucks",
    "MIN": "Minnesota Timberwolves", "NOP": "New Orleans Pelicans", "NYK": "New York Knicks", "OKC": "Oklahoma City Thunder",
    "ORL": "Orlando Magic", "PHI": "Philadelphia 76ers", "PHX": "Phoenix Suns", "POR": "Portland Trail Blazers",
    "SAC": "Sacramento Kings", "SAS": "San Antonio Spurs", "TOR": "Toronto Raptors", "UTA": "Utah Jazz", "WAS": "Washington Wizards",
}
ESPN_NAME = dict(FULL, LAC="LA Clippers")
ESPN_ABBR = dict({k: k for k in FULL}, GSW="GS", NYK="NY", SAS="SA", UTA="UTAH", WAS="WSH", NOP="NO")


def main(out):
    os.makedirs(out, exist_ok=True)
    random.seed(7)
    keys = list(FULL)
    strength = {k: random.gauss(0, 6) for k in keys}
    strength["OKC"], strength["WAS"], strength["CLE"], strength["UTA"] = 11, -10, 8, -8
    slate = date(2026, 12, 2)

    # ESPN 日程（11/18〜12/6）
    events, eid = [], 401800000
    stats = {k: {"w": 0, "l": 0, "pf": 0, "pa": 0, "hw": 0, "hl": 0, "rw": 0, "rl": 0, "res": []} for k in keys}
    slate_games = [("OKC", "WAS"), ("BOS", "CHA"), ("LAL", "UTA"), ("MIL", "CLE"), ("DEN", "PHX"), ("NYK", "BKN"), ("SAC", "LAC"), ("POR", "GSW")]
    for i in range(-14, 5):
        d = slate + timedelta(days=i)
        ks = keys[:]
        random.shuffle(ks)
        pairs = slate_games if i == 0 else [(ks[j], ks[j + 1]) for j in range(0, random.choice([8, 10, 12]), 2)]
        if i == -1:  # WAS と LAL は前日も試合（B2B）、OKC・UTA は休み
            rest = [k for k in ks if k not in ("WAS", "LAL", "MIA", "SAC", "OKC", "UTA")]
            pairs = [("MIA", "WAS"), ("LAL", "SAC")] + [(rest[j], rest[j + 1]) for j in range(0, 8, 2)]
        elif i in (-2, -3):
            pairs = [p for p in pairs if not {"OKC", "UTA"} & set(p)]
        for h, a in pairs:
            eid += 1
            tip = datetime(d.year, d.month, d.day, 0, 30, tzinfo=timezone.utc) + timedelta(days=1, minutes=30 * random.randint(0, 5))
            final = i < 0
            comp = {"date": tip.strftime("%Y-%m-%dT%H:%MZ"), "competitors": [],
                    "status": {"type": {"name": "STATUS_FINAL" if final else "STATUS_SCHEDULED", "completed": final,
                                        "shortDetail": "Final" if final else "7:00 PM ET"}}}
            hs = as_ = None
            if final:
                mu = strength[h] - strength[a] + 2.5
                mg = round(random.gauss(mu, 12)) or 1
                tot = random.randint(212, 240)
                hs, as_ = (tot + mg) // 2, (tot - mg) // 2
                if hs == as_:
                    hs += 1
                for k, me, op, home in ((h, hs, as_, True), (a, as_, hs, False)):
                    s = stats[k]
                    s["pf"] += me
                    s["pa"] += op
                    win = me > op
                    s["w" if win else "l"] += 1
                    s[("h" if home else "r") + ("w" if win else "l")] += 1
                    s["res"].append("W" if win else "L")
            for k, sc, ha in ((h, hs, "home"), (a, as_, "away")):
                comp["competitors"].append({"homeAway": ha, "score": str(sc) if sc is not None else "0",
                                            "team": {"displayName": ESPN_NAME[k], "abbreviation": ESPN_ABBR[k], "name": FULL[k].split()[-1]}})
            events.append({"id": str(eid), "date": comp["date"], "_day": d.isoformat(), "competitions": [comp]})
    json.dump({"events": events}, open(os.path.join(out, "espn_scoreboard.json"), "w"))

    # 順位表（シーズン通算は日程の数字に上乗せ）
    children = []
    for cname, cf in (("Eastern Conference", "東"), ("Western Conference", "西")):
        entries = []
        for k in [k for k in keys if tm.conf(k) == cf]:
            s = stats[k]
            base_w = max(0, min(14, round(7 + strength[k] * 0.6)))
            w, l = s["w"] + base_w, s["l"] + (14 - base_w)
            n = w + l
            pf = s["pf"] + 14 * 114 + strength[k] * 7
            pa = s["pa"] + 14 * 114 - strength[k] * 7
            res = s["res"][-10:]
            entries.append({"team": {"displayName": ESPN_NAME[k], "abbreviation": ESPN_ABBR[k], "name": FULL[k].split()[-1]}, "stats": [
                {"name": "wins", "type": "wins", "value": float(w), "displayValue": str(w)},
                {"name": "losses", "type": "losses", "value": float(l), "displayValue": str(l)},
                {"name": "winPercent", "type": "winpercent", "value": w / n},
                {"name": "avgPointsFor", "type": "avgpointsfor", "value": pf / n},
                {"name": "avgPointsAgainst", "type": "avgpointsagainst", "value": pa / n},
                {"name": "differential", "type": "differential", "value": (pf - pa) / n},
                {"name": "streak", "type": "streak", "value": 1.0, "displayValue": ("W" if res and res[-1] == "W" else "L") + "1"},
                {"name": "overall", "type": "total", "summary": f"{w}-{l}"},
                {"name": "Home", "type": "home", "summary": f"{s['hw'] + base_w // 2}-{s['hl'] + (14 - base_w) // 2}"},
                {"name": "Road", "type": "road", "summary": f"{s['rw'] + base_w - base_w // 2}-{s['rl'] + (14 - base_w) - (14 - base_w) // 2}"},
                {"name": "Last Ten Games", "type": "lasttengames", "summary": f"{res.count('W')}-{res.count('L')}"},
            ]})
        entries.sort(key=lambda e: -e["stats"][2]["value"])
        for i, e in enumerate(entries, 1):
            e["stats"].append({"name": "playoffSeed", "type": "playoffseed", "value": float(i)})
        children.append({"name": cname, "standings": {"entries": entries}})
    json.dump({"children": children}, open(os.path.join(out, "espn_standings.json"), "w"))

    # 欠場者
    json.dump({"injuries": [
        {"displayName": "Washington Wizards", "injuries": [
            {"status": "Out", "date": "2026-11-30T22:13Z", "athlete": {"displayName": "Player A", "position": {"abbreviation": "G"}}, "details": {"type": "Knee", "returnDate": "2026-12-10"}},
            {"status": "Day-To-Day", "date": "2026-12-01T18:09Z", "athlete": {"displayName": "Player B", "position": {"abbreviation": "F"}}, "details": {"type": "Illness"}}]},
        {"displayName": "Los Angeles Lakers", "injuries": [
            {"status": "Day-To-Day", "date": "2026-12-01T18:09Z", "athlete": {"displayName": "Player C", "position": {"abbreviation": "F"}}, "details": {"type": "Ankle"}}]},
    ]}, open(os.path.join(out, "espn_injuries.json"), "w"))

    # 選手成績（ESPN byathlete と同じ形）
    json.dump({"categories": [{"name": "general", "names": ["gamesPlayed"]}, {"name": "offensive", "names": ["avgPoints"]}],
               "athletes": [{"athlete": {"displayName": n}, "categories": [{"name": "general", "values": [gp]}, {"name": "offensive", "values": [pp]}]}
                            for n, gp, pp in (("Player A", 20, 24.5), ("Player C", 18, 16.2), ("Player B", 3, 30.0))]},
              open(os.path.join(out, "espn_players.json"), "w"))

    # The Odds API（日本の朝 9:30〜12:00 に始まる試合）
    evs, odds = [], []
    for n, (h, a) in enumerate(slate_games):
        tip = datetime(2026, 12, 3, 0, 30, tzinfo=timezone.utc) + timedelta(minutes=30 * (n % 5))
        oid = f"mock{n:02d}"
        base = {"id": oid, "sport_key": "basketball_nba", "commence_time": tip.strftime("%Y-%m-%dT%H:%M:%SZ"),
                "home_team": FULL[h], "away_team": FULL[a]}
        evs.append(base)
        mu = strength[h] - strength[a] + 2.5
        line = -round(mu * 2) / 2
        books = []
        for bk, shift, title in (("pinnacle", 0, "Pinnacle"), ("betfair_ex_eu", 0.5, "Betfair"), ("onexbet", -0.5, "1xBet"), ("williamhill", 0, "William Hill")):
            pr = random.choice([(1.91, 1.99), (1.95, 1.95), (1.99, 1.91), (1.87, 2.03)])
            books.append({"key": bk, "title": title, "last_update": "2026-12-02T08:55:00Z", "markets": [
                {"key": "spreads", "last_update": "2026-12-02T08:55:00Z", "outcomes": [
                    {"name": FULL[h], "price": pr[0], "point": line + shift},
                    {"name": FULL[a], "price": pr[1], "point": -(line + shift)}]}]})
        odds.append(dict(base, bookmakers=books))
    json.dump(evs, open(os.path.join(out, "odds_events.json"), "w"))
    json.dump(odds, open(os.path.join(out, "odds_spreads.json"), "w"))
    print("mock written to", out)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "/tmp/mock")
