"""予想の記録と結果確認（振り返り用）。docs/data/history.json に保存。"""
import json
import os
from datetime import datetime, timedelta

import jp_handicap as jh
from config import HISTORY_DAYS


def load(path):
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    return {"records": []}


def save(path, hist, now):
    cutoff = (now - timedelta(days=HISTORY_DAYS)).isoformat()
    hist["records"] = [r for r in hist["records"] if r["kickoff"] >= cutoff]
    hist["records"].sort(key=lambda r: r["kickoff"])
    hist["updated"] = now.isoformat(timespec="minutes")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(hist, f, ensure_ascii=False, separators=(",", ":"))


def upsert(hist, matches, now):
    """試合開始前の試合は最新の予想で上書き（締切前の18時の予想が最終版になる）。"""
    by_id = {r["id"]: r for r in hist["records"]}
    for m in matches:
        if datetime.fromisoformat(m["kickoff"]) <= now:
            continue
        rec = by_id.get(m["id"]) or {"id": m["id"], "status": "pending"}
        rec.update({
            "espn_id": m.get("espn_id"), "kickoff": m["kickoff"], "slate": m["slate"],
            "home": m["home"]["name_ja"], "away": m["away"]["name_ja"],
            "home_key": m["home"]["key"], "away_key": m["away"]["key"],
            "fav": m["fav"], "k_est": m["line"]["est"], "k_fair": m["line"]["fair"],
            "side": m["rating"]["side"], "stars": m["rating"]["stars"],
            "p_fav": round(m["prob"][m["fav"]], 3), "predicted_at": now.isoformat(timespec="minutes"),
        })
        if m["id"] not in by_id:
            hist["records"].append(rec)
            by_id[m["id"]] = rec


def apply_result(rec, hs, as_, ot=False, final_h=None, final_a=None):
    """hs/as_ は延長を含めない4Q終了時点のスコア（判定用）。final_* は延長込みの最終スコア（記録用）。"""
    rec["result"] = {"h": hs, "a": as_}
    rec["reg"] = True
    if ot:
        rec["ot"] = True
        if final_h is not None:
            rec["final_score"] = {"h": final_h, "a": final_a}
    else:
        rec.pop("ot", None)
        rec.pop("final_score", None)
    rec["status"] = "final"
    margin = (hs - as_) if rec["fav"] == "h" else (as_ - hs)
    rec["margin"] = margin
    s = jh.settle(rec["k_est"], margin)
    rec["settle_dashi"] = s
    rec["settle"] = -s if rec["side"] == "back" else s


def pending(hist, now, hours=2.0):
    lim = now - timedelta(hours=hours)
    return [r for r in hist["records"] if r.get("status") == "pending" and datetime.fromisoformat(r["kickoff"]) < lim]
