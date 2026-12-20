"""外部データの取得（The Odds API / ESPN の公開データ）。
MOCK_DIR を指定するとネットに出ず、そのフォルダの JSON を読む（テスト用）。
"""
import json
import os
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

from config import SPORT

MOCK_DIR = os.environ.get("MOCK_DIR", "").strip()
UA = {"User-Agent": "Mozilla/5.0 (nba-yosou)"}

ODDS_BASE = "https://api.the-odds-api.com/v4"
ESPN_SITE = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba"
ESPN_V2 = "https://site.api.espn.com/apis/v2/sports/basketball/nba"

status = {"odds": "未取得", "odds_remaining": None, "odds_used": None, "espn": "未取得", "injuries": "未取得", "warnings": []}


def _warn(msg):
    print("[WARN]", msg)
    status["warnings"].append(msg)


def _mock(name):
    path = os.path.join(MOCK_DIR, name)
    if not os.path.exists(path):
        return None
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def _get(url, timeout=25):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8")), resp.headers


# ---------------- The Odds API ----------------

def odds_events(api_key, t_from, t_to):
    """試合一覧（クレジット消費なし）。"""
    if MOCK_DIR:
        return _mock("odds_events.json") or []
    q = urllib.parse.urlencode({"apiKey": api_key, "commenceTimeFrom": t_from, "commenceTimeTo": t_to, "dateFormat": "iso"})
    try:
        body, _ = _get(f"{ODDS_BASE}/sports/{SPORT}/events?{q}")
        return body
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return []
        status["odds"] = f"エラー HTTP {e.code}"
        _warn(f"events: HTTP {e.code}")
    except Exception as e:  # noqa: BLE001
        _warn(f"events: {e}")
    return []


def odds_odds(api_key, t_from, t_to, regions, markets):
    """ハンデ（スプレッド）のオッズ。1回 = 市場数×地域数 クレジット。"""
    if MOCK_DIR:
        status["odds"] = "OK(テスト)"
        return _mock("odds_spreads.json") or []
    q = urllib.parse.urlencode({
        "apiKey": api_key, "regions": regions, "markets": markets, "oddsFormat": "decimal",
        "dateFormat": "iso", "commenceTimeFrom": t_from, "commenceTimeTo": t_to,
    })
    try:
        body, headers = _get(f"{ODDS_BASE}/sports/{SPORT}/odds?{q}")
        status["odds"] = "OK"
        status["odds_remaining"] = headers.get("x-requests-remaining")
        status["odds_used"] = headers.get("x-requests-used")
        return body
    except urllib.error.HTTPError as e:
        msg = e.read().decode("utf-8", "ignore")[:200]
        status["odds"] = f"エラー HTTP {e.code}"
        _warn(f"odds: HTTP {e.code} {msg}")
    except Exception as e:  # noqa: BLE001
        status["odds"] = "エラー"
        _warn(f"odds: {e}")
    return []


# ---------------- ESPN（キー不要） ----------------

def _espn(url, label):
    for attempt in range(2):
        try:
            body, _ = _get(url, timeout=20)
            return body
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if attempt:
                print(f"[WARN] ESPN {label}: HTTP {e.code}")
        except Exception as e:  # noqa: BLE001
            if attempt:
                print(f"[WARN] ESPN {label}: {e}")
    return None


def scoreboard(day):
    """その日（米国の日付）の試合。取れなければ None。"""
    if MOCK_DIR:
        body = _mock("espn_scoreboard.json") or {"events": []}
        return {"events": [e for e in body.get("events", []) if e.get("_day") == day.isoformat()]}
    return _espn(f"{ESPN_SITE}/scoreboard?dates={day:%Y%m%d}&limit=50", f"scoreboard {day}")


def scoreboards(days):
    """{day: body or None}（並列で取得）"""
    with ThreadPoolExecutor(max_workers=8) as ex:
        return dict(zip(days, ex.map(scoreboard, days)))


def standings():
    if MOCK_DIR:
        return _mock("espn_standings.json")
    return _espn(f"{ESPN_V2}/standings", "standings")


def injuries():
    if MOCK_DIR:
        return _mock("espn_injuries.json")
    return _espn(f"{ESPN_SITE}/injuries", "injuries")


def players():
    """今季の選手成績（平均得点順）。主力の欠場の表示に使う。"""
    if MOCK_DIR:
        return _mock("espn_players.json")
    q = "region=us&lang=en&isqualified=false&page=1&limit=250&sort=offensive.avgPoints:desc"
    return _espn(f"https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/statistics/byathlete?{q}", "players")
