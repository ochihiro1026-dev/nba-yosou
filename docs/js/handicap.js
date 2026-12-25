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

  // analysis.rate() と同じ（2026-12-25〜 本ハンデと推定ハンデのズレで判定）
  const STAR4_EV = 0.04, NEAR_EV = -0.02, CARE_GAP = 40, STALE_GAP = 60;
  function rate(dist, k, ctx, isActual, payout) {
    const d = metrics(dist, k, "dashi", payout), b = metrics(dist, k, "back", payout);
    const evText = "期待値（控除10%込み）：逆" + sgn(b.ev) + "・出し" + sgn(d.ev);
    if (!isActual) {
      return { side: "pass", stars: 1, dashi_stars: 1, back_stars: 1, wait: true, lean: null, reasons: ["本ハンデを入れると、推定とのズレで判定します"], dashi: d, back: b };
    }
    const diff = k - (ctx.k_est == null ? k : ctx.k_est), gap = Math.abs(diff);
    const starsOf = (ev) => {
      if (ev >= 0) return gap >= STALE_GAP ? 2 : ev >= STAR4_EV && gap < CARE_GAP && !ctx.info_low ? 4 : 3;
      return ev >= NEAR_EV ? 2 : 1;
    };
    const ds = starsOf(d.ev), bs = starsOf(b.ev), lean = b.ev > d.ev ? "back" : "dashi";
    const best = lean === "back" ? bs : ds, ja = lean === "back" ? "逆" : "出し";
    const reasons = [gap === 0 ? "本ハンデは推定どおり" : "本ハンデは推定より" + pts(gap) + "点" + (diff > 0 ? "重い" : "軽い")];
    let side, stars;
    if (best >= 3) {
      side = lean; stars = best; reasons[0] += "（" + ja + "が有利）";
      if (gap >= CARE_GAP) reasons.push("ズレが2点以上：別の日のハンデや、推定のあとの欠場でないか確認（★3まで）");
      if (ctx.info_low) reasons.push("シーズン序盤でデータが少ないので★3まで");
    } else {
      side = "pass"; stars = Math.max(ds, bs);
      if (gap >= STALE_GAP) reasons.push("ズレが3点以上：別の日のハンデか、推定のあとに欠場が出た可能性が高いので見送り");
      else if (stars === 2) reasons.push(ja + "があと少しで五分（見送り）");
      else reasons.push("ズレが小さく、控除10%を超えないので見送り");
    }
    reasons.push(evText);
    return { side: side, stars: stars, dashi_stars: ds, back_stars: bs, wait: false, lean: lean, reasons: reasons, dashi: d, back: b };
  }

  // ★3になる本ハンデ。dist と kEst は推定の本命から見た向き。戻り値がマイナスなら「相手側が出しで、その分以上」
  function targets(dist, kEst, payout) {
    const rev = flip(dist);
    const ev = (q, side) => (q >= 0 ? metrics(dist, q, side, payout).ev : metrics(rev, -q, side === "back" ? "dashi" : "back", payout).ev);
    let back = null, dashi = null;
    for (let q = kEst; q < kEst + STALE_GAP; q++) if (ev(q, "back") >= 0) { back = q; break; }
    for (let q = kEst; q > kEst - STALE_GAP; q--) if (ev(q, "dashi") >= 0) { dashi = q; break; }
    return { back: back, dashi: dashi };
  }

  function flip(dist) { return dist.slice().reverse(); }

  const api = { label, parse, settle, settleText, metrics, rate, targets, flip, pts };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.JH = api;
})(this);
