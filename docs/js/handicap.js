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
  function pts(k) { return (k / 20).toFixed(2).replace(/\.?0+$/, ""); }
  function sgn(x) { const v = x * 100; return (v >= 0 ? "+" : "") + v.toFixed(1) + "%"; }

  // analysis.rate() と同じ（12/20〜 逆条件の数で判定）
  function rate(dist, k, ctx, isActual, payout) {
    const d = metrics(dist, k, "dashi", payout), b = metrics(dist, k, "back", payout);
    const bc = ctx.bc || 0, reasons = [];
    let backStars;
    if (bc >= 2) { backStars = (bc >= 3 || b.ev > 0) ? 4 : 3; reasons.push("逆条件" + bc + "個に該当（2個以上で逆）"); }
    else if (bc === 1) { backStars = 2; reasons.push("逆条件1個（単独では弱いので見送り・逆寄り）"); }
    else { backStars = 1; reasons.push("逆条件なし（出し寄りだが決め手が弱いので見送り）"); }
    const dashiStars = bc === 0 ? 2 : 1;
    if (ctx.info_low && backStars > 3) { backStars = 3; reasons.push("データが少ないので確信度を下げた"); }
    let side, stars;
    if (backStars >= 3) { side = "back"; stars = backStars; }
    else { side = "pass"; stars = Math.max(backStars, dashiStars); }
    reasons.push("期待値（控除10%込み）：逆" + sgn(b.ev) + "・出し" + sgn(d.ev));
    return { side: side, stars: stars, dashi_stars: dashiStars, back_stars: backStars, reasons: reasons, dashi: d, back: b };
  }

  function flip(dist) { return dist.slice().reverse(); }

  const api = { label, parse, settle, settleText, metrics, rate, flip, pts };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.JH = api;
})(this);
