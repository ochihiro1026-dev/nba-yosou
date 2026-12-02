/* 日本式ハンデの計算と★評価（scripts/jp_handicap.py・scripts/analysis.py と同じ計算）NBA 版 */
(function (root) {
  "use strict";
  const R = 60; // 点差分布は -60..+60

  function label(k) {
    const n = Math.floor(k / 20), r = k % 20;
    if (r < 10) {
      if (n === 0) return r === 0 ? "0" : "0/" + r;
      return n + "." + r;
    }
    const y = r - 10;
    return y === 0 ? n + "半" : n + "半" + y;
  }

  function parse(text) {
    if (text == null) return null;
    let s = String(text).normalize("NFKC").trim();
    s = s.replace(/^[<>＜＞()（）\[\]【】\s]+|[<>＜＞()（）\[\]【】\s]+$/g, "");
    s = s.replace(/ハン|はん/g, "半").replace(/\s/g, "");
    if (!s) return null;
    let m = s.match(/^(\d+)半(\d)?$/);
    if (m) return 20 * +m[1] + 10 + (m[2] ? +m[2] : 0);
    m = s.match(/^(\d+)[./](\d)$/);
    if (m) return 20 * +m[1] + +m[2];
    m = s.match(/^(\d+)$/);
    if (m) return 20 * +m[1];
    return null;
  }

  function settle(k, m) {
    const n = Math.floor(k / 20), r = k % 20;
    if (r < 10) {
      if (m > n) return 1;
      if (m === n) return -r / 10;
      return -1;
    }
    const y = r - 10;
    if (m > n + 1) return 1;
    if (m === n + 1) return (10 - y) / 10;
    return -1;
  }

  function settleText(v) {
    if (v >= 0.999) return "全勝ち";
    if (v <= -0.999) return "全負け";
    if (Math.abs(v) < 1e-9) return "返金";
    const w = Math.round(Math.abs(v) * 10);
    return v > 0 ? w + "割勝ち" : w + "割負け";
  }

  function metrics(dist, k, side, payout) {
    payout = payout || 1.90;
    const o = { full_win: 0, part_win: 0, push: 0, part_lose: 0, full_lose: 0, win_equiv: 0, ev: 0, partial: {} };
    for (let i = 0; i < dist.length; i++) {
      const p = dist[i];
      if (p <= 0) continue;
      let s = settle(k, i - R);
      if (side === "back") s = -s;
      o.win_equiv += p * s;
      o.ev += p * (s > 0 ? s * (payout - 1) : s);
      if (s >= 0.999) o.full_win += p;
      else if (s > 1e-9) { o.part_win += p; const t = settleText(s); o.partial[t] = (o.partial[t] || 0) + p; }
      else if (s > -1e-9) o.push += p;
      else if (s > -0.999) { o.part_lose += p; const t = settleText(s); o.partial[t] = (o.partial[t] || 0) + p; }
      else o.full_lose += p;
    }
    o.get = o.full_win + o.part_win;
    o.no_loss = o.get + o.push;
    return o;
  }

  function round(x) { return Math.floor(x + 0.5); }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function pts(k) { return (k / 20).toFixed(2).replace(/\.?0+$/, ""); }
  function signed1(x) { return (x >= 0 ? "+" : "") + x.toFixed(1); }

  // analysis.rate() と同じ
  function rate(dist, k, ctx, isActual, payout, backHeavy) {
    backHeavy = backHeavy == null ? 30 : backHeavy;
    const d = metrics(dist, k, "dashi", payout), b = metrics(dist, k, "back", payout);
    const reasons = [];
    let s = 2.0 + clamp(d.win_equiv * 12, -1.5, 1.5);
    const c = ctx.c || 0;
    if (c >= 4) { s += 1.25; reasons.push("大差チェック" + c + "項目に該当"); }
    else if (c === 3) { s += 0.75; reasons.push("大差チェック3項目に該当"); }
    else if (c === 2) { s += 0.25; reasons.push("大差チェック2項目に該当"); }
    if (d.get >= 0.58) { s += 0.5; reasons.push("出しの貰い確率" + round(d.get * 100) + "%（一部勝ち含む）"); }
    else if (d.get >= 0.54) { s += 0.25; reasons.push("出しの貰い確率" + round(d.get * 100) + "%（一部勝ち含む）"); }
    let cap = 5;
    if (ctx.info_low) { s -= 0.5; cap = Math.min(cap, 3); reasons.push("データが少ないので確信度を下げた"); }
    if (k >= 200) { s -= 0.25; reasons.push("10点以上のハンデは終盤に点差が縮まりやすい"); }
    if (ctx.fav_b2b) { s -= 0.5; reasons.push("本命が連戦（B2B）"); }
    const dashiStars = clamp(round(s), 1, cap);

    let backStars = 0;
    const heavy = k - (ctx.k_est == null ? k : ctx.k_est);
    if (isActual && heavy >= backHeavy && (ctx.back_ng || 0) === 0) {
      let sb = 2.0 + clamp(b.win_equiv * 12, -1.0, 1.5);
      if (ctx.dog_strong) sb += 0.5;
      if (ctx.fav_b2b) sb += 0.5;
      const bcap = ctx.dog_strong && ctx.fav_b2b ? 4 : 3;
      backStars = clamp(round(sb), 1, bcap);
    }
    let side, stars;
    if (backStars >= 3 && backStars > dashiStars) {
      side = "back"; stars = backStars; reasons.unshift("本ハンデが推定より" + pts(heavy) + "点重い（逆の例外条件）");
    } else if (dashiStars >= 3) { side = "dashi"; stars = dashiStars; }
    else { side = "pass"; stars = dashiStars; }
    if (d.win_equiv > 0.03) reasons.push("このラインは出し有利（勝ち換算" + signed1(d.win_equiv * 100) + "%）");
    else if (d.win_equiv < -0.03) reasons.push("このラインは出しに厳しい（勝ち換算" + signed1(d.win_equiv * 100) + "%）");
    return { side: side, stars: stars, dashi_stars: dashiStars, back_stars: backStars, reasons: reasons, dashi: d, back: b };
  }

  function flip(dist) { return dist.slice().reverse(); }

  const api = { label, parse, settle, settleText, metrics, rate, flip, pts };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.JH = api;
})(this);
