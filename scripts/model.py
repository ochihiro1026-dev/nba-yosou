"""ブックメーカーのハンデ（スプレッド）→ 点差の確率分布。

各社の「ハンデと両側のオッズ」から、控除を除いた「ハンデを超える確率」を出し、
点差 ~ 正規分布（平均 μ・標準偏差 σ）として μ を逆算する。
NBA は引分けがない（延長）ので、0点差の分は延長戦の決着（1〜10点差）に振り分ける。
"""
import math
from statistics import NormalDist, median

import jp_handicap as jh
from config import MARGIN_SD, MARGIN_SD_SLOPE

N01 = NormalDist()


def sd_for(mu):
    return MARGIN_SD + MARGIN_SD_SLOPE * abs(mu)


def implied_mu(line_home, price_home, price_away):
    """line_home: ホーム側のハンデ（-5.5 = ホームが5.5点出し）。戻り値: ホームから見た平均点差。"""
    ih, ia = 1.0 / price_home, 1.0 / price_away
    p = ih / (ih + ia)  # ホームがハンデを超える確率（控除を除く）
    p = min(0.97, max(0.03, p))
    threshold = -line_home  # 点差 > threshold でホームの勝ち
    mu = threshold
    for _ in range(4):  # σ が μ に依存するので数回まわす
        mu = threshold + sd_for(mu) * N01.inv_cdf(p)
    return mu


def consensus(books):
    """books: [{key, title, line, ph, pa}]（line はホーム側）。Pinnacle があれば優先、なければ中央値。"""
    mus = [(b["key"], implied_mu(b["line"], b["ph"], b["pa"])) for b in books]
    pin = next((m for k, m in mus if k == "pinnacle"), None)
    if pin is not None:
        return pin, "Pinnacle"
    return median(m for _, m in mus), f"{len(mus)}社の中央値"


def margin_dist_home(mu):
    """ホームから見た点差（-60..+60）の確率。0点差は延長戦の決着に振り分ける。"""
    sd = sd_for(mu)
    R = jh.MARGIN_RANGE
    cdf = lambda x: N01.cdf((x - mu) / sd)  # noqa: E731
    dist = [0.0] * (2 * R + 1)
    for m in range(-R, R + 1):
        lo = -math.inf if m == -R else m - 0.5
        hi = math.inf if m == R else m + 0.5
        dist[m + R] = (1.0 if hi == math.inf else cdf(hi)) - (0.0 if lo == -math.inf else cdf(lo))
    p0 = dist[R]
    dist[R] = 0.0
    # 延長戦: 1〜10点差、強い方がやや勝ちやすい
    w = [math.exp(-(k * k) / (2 * 4.0 ** 2)) for k in range(1, 11)]
    sw = sum(w)
    ph = 0.5 + max(-0.1, min(0.1, mu * 0.01))
    for i, wk in enumerate(w, start=1):
        dist[R + i] += p0 * ph * wk / sw
        dist[R - i] += p0 * (1 - ph) * wk / sw
    s = sum(dist)
    return [p / s for p in dist]


def win_prob_home(dist_home):
    R = jh.MARGIN_RANGE
    return sum(dist_home[R + 1:])


def predicted_score(mu, home, away):
    """想定トータル（両チームの平均得点・失点から）と市場の点差で予想スコアを出す。"""
    def avg(t, k):
        return (t or {}).get(k)
    hp, hpa, ap, apa = avg(home, "ppg"), avg(home, "oppg"), avg(away, "ppg"), avg(away, "oppg")
    if None in (hp, hpa, ap, apa):
        from config import LEAGUE_AVG_TOTAL
        total, basis = LEAGUE_AVG_TOTAL, "リーグ平均"
    else:
        total, basis = (hp + apa) / 2 + (ap + hpa) / 2, "両チームの平均得点・失点"
    h = (total + mu) / 2
    a = (total - mu) / 2
    hs, as_ = int(round(h)), int(round(a))
    if hs == as_:
        if mu >= 0:
            hs += 1
        else:
            as_ += 1
    return {"h": hs, "a": as_, "total": round(total, 1), "basis": basis}
