"""設定値。GitHub の Settings → Secrets and variables → Actions → Variables で上書きできるものは env から読む。"""
import os
from datetime import timedelta, timezone

JST = timezone(timedelta(hours=9))


def _env_int(name, default):
    v = os.environ.get(name, "").strip()
    try:
        return int(v) if v else default
    except ValueError:
        return default


def _env_float(name, default):
    v = os.environ.get(name, "").strip()
    try:
        return float(v) if v else default
    except ValueError:
        return default


SPORT = "basketball_nba"

# 推定ハンデへの上乗せ（単位: 分。1分 = 0.05点、20分 = 1点）。0 = その時のオッズから出したラインをそのまま使う
STRICT_BUMP = _env_int("STRICT_BUMP", 0)

# 勝ったときの払戻倍率（勝ち分から10%控除 → 1.90）。★はこの倍率での期待値で付ける
PAYOUT_RATE = _env_float("PAYOUT_RATE", 1.90)

# オッズ取得設定（クレジット消費 = 市場数 × 地域数。既定はハンデ1市場×1地域 = 1回1クレジット）
ODDS_REGIONS = os.environ.get("ODDS_REGIONS", "").strip() or "eu"
ODDS_MARKETS = os.environ.get("ODDS_MARKETS", "").strip() or "spreads"

# 点差のばらつき（標準偏差）。NBA は試合前のハンデに対して実際の点差が12〜13点ほどぶれる
MARGIN_SD = _env_float("MARGIN_SD", 12.0)
MARGIN_SD_SLOPE = 0.08  # ハンデが大きいほど少しぶれが大きい

# 1日の区切り（JST）。この時刻から24時間に始まる試合を「その日の発売分」とする
# 例: 12/2 15:00〜12/3 15:00 に始まる試合 = 12/2(水) 発売分（日本の朝に行われる試合）
SLATE_HOUR = 15

# 結果の判定に延長を含めるか。0 = 延長を含めない4Q終了時点のスコア / 1 = 延長込みの最終スコア。
# ここを変えて「★を付け直す」（.github/run-rerate）を動かすと、推定ハンデも過去の結果の精算もすべて新しい決まりになる
# 2026-12-25: 延長込みに変更（配信元のNBAハンデは「延長有」。ユーザーが確認）
OT_INCLUDED = _env_int("OT_INCLUDED", 1) == 1

# 4Q終了時に同点になる確率は、正規分布の0点差の分の約1.8倍（NBAは5〜6%の試合が延長になる）
TIE_BOOST = _env_float("TIE_BOOST", 1.8)

LEAGUE_AVG_TOTAL = 230.0  # 平均得点が取れないときの想定トータル

HISTORY_DAYS = 150
ARCHIVE_DAYS = 45
