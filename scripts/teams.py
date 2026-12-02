"""NBA 30チームの日本語表記と名前の照合。

The Odds API（"Los Angeles Clippers"）と ESPN（"LA Clippers"）で表記が違っても、
愛称（Clippers）で同じチームにまとめる。ハンデ表の日本語名は aliases で照合する。
"""
import re
import unicodedata

# (キー, 英語の愛称, 日本語表記, 地区, ハンデ表で使われそうな別名)
TEAMS = [
    ("ATL", "Hawks", "ホークス", "東", ["アトランタ"]),
    ("BOS", "Celtics", "セルティックス", "東", ["セルティクス", "ボストン"]),
    ("BKN", "Nets", "ネッツ", "東", ["ブルックリン"]),
    ("CHA", "Hornets", "ホーネッツ", "東", ["シャーロット"]),
    ("CHI", "Bulls", "ブルズ", "東", ["ブルス", "シカゴ"]),
    ("CLE", "Cavaliers", "キャバリアーズ", "東", ["キャブス", "キャバリアース", "クリーブランド"]),
    ("DAL", "Mavericks", "マーベリックス", "西", ["マブス", "マーベリクス", "ダラス"]),
    ("DEN", "Nuggets", "ナゲッツ", "西", ["デンバー"]),
    ("DET", "Pistons", "ピストンズ", "東", ["ピストンス", "デトロイト"]),
    ("GSW", "Warriors", "ウォリアーズ", "西", ["ウォーリアーズ", "ウォリアース", "ゴールデンステート"]),
    ("HOU", "Rockets", "ロケッツ", "西", ["ヒューストン"]),
    ("IND", "Pacers", "ペイサーズ", "東", ["ペーサーズ", "ペイサース", "インディアナ"]),
    ("LAC", "Clippers", "クリッパーズ", "西", ["クリッパース"]),
    ("LAL", "Lakers", "レイカーズ", "西", ["レーカーズ", "レイカース"]),
    ("MEM", "Grizzlies", "グリズリーズ", "西", ["グリズリース", "メンフィス"]),
    ("MIA", "Heat", "ヒート", "東", ["マイアミ"]),
    ("MIL", "Bucks", "バックス", "東", ["ミルウォーキー"]),
    ("MIN", "Timberwolves", "ティンバーウルブズ", "西", ["ウルブズ", "Tウルブズ", "ティンバーウルブス", "ミネソタ"]),
    ("NOP", "Pelicans", "ペリカンズ", "西", ["ペリカンス", "ニューオーリンズ"]),
    ("NYK", "Knicks", "ニックス", "東", ["ニューヨーク"]),
    ("OKC", "Thunder", "サンダー", "西", ["オクラホマシティ", "オクラホマ"]),
    ("ORL", "Magic", "マジック", "東", ["オーランド"]),
    ("PHI", "76ers", "76ers", "東", ["シクサーズ", "セブンティシクサーズ", "フィラデルフィア", "76ナーズ"]),
    ("PHX", "Suns", "サンズ", "西", ["フェニックス"]),
    ("POR", "Trail Blazers", "ブレイザーズ", "西", ["トレイルブレイザーズ", "Tブレイザーズ", "ブレーザーズ", "ポートランド"]),
    ("SAC", "Kings", "キングス", "西", ["サクラメント"]),
    ("SAS", "Spurs", "スパーズ", "西", ["スパース", "サンアントニオ"]),
    ("TOR", "Raptors", "ラプターズ", "東", ["ラプタース", "トロント"]),
    ("UTA", "Jazz", "ジャズ", "西", ["ユタ"]),
    ("WAS", "Wizards", "ウィザーズ", "東", ["ウィザース", "ワシントン"]),
]

BY_KEY = {t[0]: t for t in TEAMS}


def _plain(s):
    s = unicodedata.normalize("NFKC", str(s or "")).lower()
    return re.sub(r"[^a-z0-9]", "", s)


_NICK = sorted(((_plain(t[1]), t[0]) for t in TEAMS), key=lambda x: -len(x[0]))


def key_of(*names):
    """英語のチーム名（フル・短縮・愛称・略称のどれでも）→ キー。分からなければ None。"""
    for n in names:
        p = _plain(n)
        if not p:
            continue
        for nick, key in _NICK:
            if p.endswith(nick) or p == nick:
                return key
    for n in names:  # 略称（ESPN は GS / NY / SA / UTAH / WSH / NO なども使う）
        a = _plain(n).upper()
        alias = {"GS": "GSW", "NY": "NYK", "SA": "SAS", "UTAH": "UTA", "WSH": "WAS", "NO": "NOP", "PHO": "PHX", "BRK": "BKN"}
        if a in BY_KEY:
            return a
        if a in alias:
            return alias[a]
    return None


def ja(key):
    t = BY_KEY.get(key)
    return t[2] if t else key


def conf(key):
    t = BY_KEY.get(key)
    return t[3] if t else ""


def aliases(key):
    t = BY_KEY.get(key)
    if not t:
        return []
    return [t[2]] + list(t[4]) + [t[1]]
