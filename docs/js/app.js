/* NBA予想ブック 画面表示 */
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pct = (x, d) => (x * 100).toFixed(d || 0) + "%";
  const sgn = (x) => (x >= 0 ? "+" : "") + (x * 100).toFixed(1) + "%";
  const otRule = () => !!(DATA && DATA.settings.ot); // 判定に延長を含めるか（scripts/config.py の OT_INCLUDED）
  const starStr = (n) => "★".repeat(n) + "☆".repeat(5 - n);
  const SIDE_JA = { dashi: "出し", back: "バック", pass: "見送り" };
  let DATA = null, HIST = null, reviewDays = 30, reviewAll = false;

  // サッカー予想ブックと同じドメインで動くので、保存キーは "nb:" で始めて混ざらないようにする
  const P = "nb:";
  const LS = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 保存できない環境 */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* noop */ } },
    keys() { try { return Object.keys(localStorage); } catch (e) { return []; } },
  };
  const hhKey = (id) => P + "hh:" + id;
  const favKey = (id) => P + "fav:" + id;
  const isFav = (id) => !!LS.get(favKey(id));
  const BETS_KEY = P + "bets";
  const STAKE_KEY = P + "lastStake";
  const loadBets = () => LS.get(BETS_KEY) || {};
  const saveBets = (b) => LS.set(BETS_KEY, b);
  const openBet = new Set();
  const UNIT = 10000; // 金額は1万円単位で入力（1 = ¥10,000）
  let HIST_BY_ID = {};
  const yen = (n) => "¥" + Math.abs(Math.round(n)).toLocaleString("ja-JP");
  const sYen = (n) => (Math.round(n) > 0 ? "+" : Math.round(n) < 0 ? "-" : "±") + yen(n);
  const cls = (n) => (Math.round(n) > 0 ? "win" : Math.round(n) < 0 ? "lose" : "push");
  const HC_EX = "例: 3半, 5, 5.3, 7半5";

  function toast(msg) {
    const t = $("#toast"); t.textContent = msg; t.classList.add("on");
    setTimeout(() => t.classList.remove("on"), 1600);
  }

  // ------------------------------------------------------------ 計算まわり
  const teamOf = (m, side) => (side === "h" ? m.home : m.away);
  const other = (side) => (side === "h" ? "a" : "h");
  const distFor = (m, dashiSide) => (dashiSide === m.fav ? m.margin : JH.flip(m.margin));

  function evaluate(m, k, dashiSide, isActual) {
    let ctx = m.ctx;
    if (dashiSide !== m.fav) {
      // 推定の本命と逆のチームが出しになった試合：推定ハンデを出し側から見た向き（マイナス）に直してズレを測る
      ctx = Object.assign({}, m.ctx, { p_fav_win: m.prob[dashiSide], k_est: -m.line.est });
    }
    return JH.rate(distFor(m, dashiSide), k, ctx, isActual, DATA.settings.payout);
  }

  function current(m) {
    const saved = LS.get(hhKey(m.id));
    if (saved && saved.k != null) {
      return { k: saved.k, side: saved.side || m.fav, actual: true, r: evaluate(m, saved.k, saved.side || m.fav, true) };
    }
    return { k: m.line.est, side: m.fav, actual: false, r: evaluate(m, m.line.est, m.fav, false) };
  }

  function describe(k) {
    const n = Math.floor(k / 20), r = k % 20;
    if (r < 10) {
      if (r === 0) return n === 0 ? "勝てば全勝ち" + (otRule() ? "" : "・4Q同点は返金") : (n + 1) + "点差以上で全勝ち・" + n + "点差勝ちは返金";
      return (n + 1) + "点差以上で全勝ち・" + (n === 0 ? "同点" : n + "点差勝ち") + "で" + r + "割負け";
    }
    const y = r - 10;
    if (y === 0) return (n + 1) + "点差以上で全勝ち・" + (n === 0 ? "負けは全負け" : n + "点差勝ち以下は全負け");
    return (n + 2) + "点差以上で全勝ち・" + (n + 1) + "点差勝ちで" + (10 - y) + "割勝ち";
  }

  function metricText(mt) {
    const parts = ["全勝ち <b>" + pct(mt.full_win) + "</b>"];
    if (mt.part_win > 0.0005) parts.push("一部勝ち <b>" + pct(mt.part_win) + "</b>");
    if (mt.push > 0.0005) parts.push("返金 <b>" + pct(mt.push) + "</b>");
    if (mt.part_lose > 0.0005) parts.push("一部負け <b>" + pct(mt.part_lose) + "</b>");
    parts.push("貰い <b>" + pct(mt.get) + "</b>");
    parts.push("勝ち換算 <b>" + sgn(mt.win_equiv) + "</b>");
    return parts.map((p) => "<span>" + p + "</span>").join("");
  }

  const fmtLine = (x) => (x > 0 ? "+" : "") + (Math.abs(x) < 1e-9 ? "0" : String(x));
  const pct3 = (x) => (x == null ? "-" : x.toFixed(3).replace(/^0/, ""));
  const recStr = (t) => (t.w != null ? t.w + "勝" + t.l + "敗" : "");
  const restStr = (t) => (t.rest == null ? "不明" : t.rest === 1 ? "連戦(B2B)" : "中" + (t.rest - 1) + "日");
  function streakStr(s) {
    const mm = String(s || "").match(/^([WL])(\d+)$/);
    return mm ? mm[2] + (mm[1] === "W" ? "連勝" : "連敗") : (s || "-");
  }

  // ------------------------------------------------------------ 予想カード
  function teamLabel(t) {
    const bits = [];
    if (t.seed) bits.push(t.conf + t.seed + "位");
    if (t.w != null) bits.push(recStr(t));
    return esc(t.name_ja) + (bits.length ? '<span class="rk">(' + bits.join("・") + ")</span>" : "");
  }

  function formHTML(f) {
    if (!f || !f.length) return '<span class="muted">-</span>';
    return '<span class="form">' + f.map((x) => '<span class="' + x.r + '" title="' + esc(x.date + " " + x.opp + " " + x.score) + '">' + (x.r === "W" ? "勝" : "負") + "</span>").join("") + "</span>";
  }

  function injHTML(list) {
    if (!list || !list.length) return '<span class="muted">なし</span>';
    return list.slice(0, 8).map((p) => '<span class="' + (p.out ? "inj-out" : "inj-dtd") + '">' + (p.key ? "<b>主力</b> " : "") + esc(p.name) + (p.pos ? "(" + esc(p.pos) + ")" : "") + " " + esc(p.status) + (p.type ? "・" + esc(p.type) : "") + (p.ppg != null ? "・平均" + p.ppg + "点" : "") + "</span>").join("<br>") +
      (list.length > 8 ? '<br><span class="muted">ほか' + (list.length - 8) + "人</span>" : "");
  }

  function teamDetail(t) {
    const rows = [];
    if (t.seed) rows.push(["順位", t.conf + "カンファレンス " + t.seed + "位" + (t.n_conf ? "（" + t.n_conf + "チーム中）" : "")]);
    if (t.w != null) rows.push(["成績", recStr(t) + "（勝率" + pct3(t.pct) + "）"]);
    if (t.home) rows.push(["ホーム", t.home.text]);
    if (t.road) rows.push(["アウェイ", t.road.text]);
    if (t.ppg != null) rows.push(["平均得点/失点", t.ppg.toFixed(1) + " / " + t.oppg.toFixed(1) + "（" + (t.diff >= 0 ? "+" : "") + t.diff.toFixed(1) + "）"]);
    if (t.l10) rows.push(["直近10試合", t.l10.text]);
    if (t.streak) rows.push(["連勝/連敗", streakStr(t.streak)]);
    rows.push(["直近5試合", formHTML(t.form_detail)]);
    const pm = t.prev_match;
    rows.push(["休養", restStr(t) + (pm ? "（" + esc(pm.date) + " " + esc(pm.opp) + "戦" + (pm.score ? " " + (pm.r === "W" ? "○" : "●") + esc(pm.score) : "") + "）" : "")]);
    if (t.three_in_four) rows.push(["日程", "4日で3試合目"]);
    if (t.next_gap != null) rows.push(["次の試合", t.next_gap + "日後" + (t.next_match ? "（" + esc(t.next_match.date) + " " + esc(t.next_match.opp) + "戦）" : "")]);
    rows.push(["欠場・出場未定", injHTML(t.injuries)]);
    if (t.w == null) rows.push(["データ", '<span class="muted">順位表を取得できず</span>']);
    return "<div><h5>" + esc(t.name_ja) + '<span class="muted" style="font-weight:600">（' + (t.venue === "home" ? "ホーム" : "アウェイ") + "）</span></h5>" +
      rows.map((r) => '<div class="kv"><span>' + r[0] + "</span><span>" + r[1] + "</span></div>").join("") + "</div>";
  }

  // 本ハンデを入れる前に「いくつなら★3になるか」を出す
  function targetHTML(m) {
    const t = JH.targets(m.margin, m.line.est, DATA.settings.payout);
    const fav = esc(teamOf(m, m.fav).name_ja), dog = esc(teamOf(m, other(m.fav)).name_ja);
    const hc = (name, k, w) => name + '<span class="hc act">&lt;' + JH.label(k) + "&gt;</span>" + w;
    const rows = [];
    if (t.back != null) rows.push("逆 " + dog + "：" + hc(fav, t.back, " 以上に重い"));
    if (t.dashi != null) rows.push("出し " + fav + "：" + (t.dashi >= 0 ? hc(fav, t.dashi, " 以下に軽い") : hc(dog, -t.dashi, " 以上（" + dog + "が出し）")));
    return rows.length ? '<div class="desc"><b>★3になる本ハンデ</b><br>' + rows.join("<br>") + "</div>" : "";
  }

  function hhOut(m, cur) {
    if (!cur.actual) return "";
    const r = cur.r, dt = teamOf(m, cur.side), bt = teamOf(m, other(cur.side));
    const recD = r.side === "dashi" ? " pick" : "", recB = r.side === "back" ? " pick b" : "";
    return '<div class="hh-out"><div>判定：<b>' + (r.side === "pass" ? "見送り" : SIDE_JA[r.side] + " " + starStr(r.stars)) + "</b>　" + esc(describe(cur.k)) + "</div>" +
      '<div class="sides"><div class="side' + recD + '"><h4>出し ' + esc(dt.name_ja) + " " + starStr(r.dashi_stars) + "</h4>" +
      "全勝ち " + pct(r.dashi.full_win) + " / 貰い " + pct(r.dashi.get) + "<br>勝ち換算 " + sgn(r.dashi.win_equiv) + " / 期待値 " + sgn(r.dashi.ev) + "</div>" +
      '<div class="side' + recB + '"><h4>バック ' + esc(bt.name_ja) + " " + (r.back_stars ? starStr(r.back_stars) : "—") + "</h4>" +
      "全勝ち " + pct(r.back.full_win) + " / 貰い " + pct(r.back.get) + "<br>勝ち換算 " + sgn(r.back.win_equiv) + " / 期待値 " + sgn(r.back.ev) + "</div></div></div>";
  }

  function oddsLine(m) {
    const o = m.odds, h = esc(m.home.name_ja);
    const pin = o.pinnacle ? "Pinnacle " + h + " " + fmtLine(o.pinnacle.line) + "（" + o.pinnacle.ph.toFixed(2) + " / " + o.pinnacle.pa.toFixed(2) + "）　" : "";
    return pin + "平均 " + fmtLine(o.avg_line) + "（" + o.books + "社" + (o.updated ? "・" + esc(o.updated) + "時点" : "") + "）";
  }

  function cardHTML(m) {
    const cur = current(m), r = cur.r;
    const dashiT = teamOf(m, cur.side);
    const hc = (side) => (cur.side === side ? '<span class="hc' + (cur.actual ? " act" : "") + '">&lt;' + JH.label(cur.k) + "&gt;</span>" : "");
    const lean = r.stars === 2 && r.lean ? (r.lean === "back" ? "・逆寄り" : "・出し寄り") : "";
    const pill = r.wait ? '<span class="pill pass">本ハンデ待ち</span>' : r.side === "pass" ? '<span class="pill pass">見送り' + lean + ' <span class="st">' + starStr(r.stars) + "</span></span>"
      : '<span class="pill ' + r.side + '">' + SIDE_JA[r.side] + ' <span class="st">' + starStr(r.stars) + "</span></span>";
    const p = m.prob, est = m.line, favT = teamOf(m, m.fav), sc = m.score;
    const tags = (m.flags || []).map((f) => '<span class="tag' + (/^主力/.test(f) ? " ng" : "") + '">' + esc(f) + "</span>").join("");
    const bc = m.back_cond || { items: [], count: 0, total: 4 };
    const chkHTML = '<ul class="chk">' + bc.items.map((i) => "<li>" + (i.ok ? '<span class="ok">✓</span> ' : '<span class="no">✗</span> ') + esc(i.label) + "</li>").join("") + "</ul>" +
      '<div class="desc">過去15シーズン・17,540試合では、0個でも2個以上でも逆の回収率は95〜96%でほぼ同じだったため、★には使っていません（参考表示）。</div>';
    return '<article class="card" data-id="' + esc(m.id) + '">' +
      '<div class="c-top"><span><span class="lg">NBA</span>' + esc(m.kickoff_jst) + '</span><span class="ctr">' +
      '<button class="fav' + (isFav(m.id) ? " on" : "") + '" data-act="fav" aria-label="お気に入り">' + (isFav(m.id) ? "♥" : "♡") + "</button>" + pill + "</span></div>" +
      '<div class="matchline">' + teamLabel(m.home) + hc("h") + '<span class="x">×</span>' + teamLabel(m.away) + hc("a") + "</div>" +
      '<div class="bar"><div style="width:' + pct(p.h, 1) + ';background:var(--h)">' + esc(m.home.name_ja) + " " + pct(p.h) + '</div><div style="width:' + pct(p.a, 1) + ';background:var(--a)">' + pct(p.a) + "</div></div>" +
      '<div class="odds">' + oddsLine(m) + "</div>" +
      '<div class="grid2"><div class="box"><div class="t">推定ハンデ' + (est.est !== est.fair ? "（+" + (est.est - est.fair) + "分）" : "") + '</div><div class="v">' + esc(favT.name_ja) + '<wbr><span class="nw">&lt;' + esc(est.est_label) + "&gt;</span>" +
      (est.est !== est.fair ? " <small>オッズ上 " + esc(est.fair_label) + "</small>" : "") + '</div><div class="t">平均点差 ' + Math.abs(m.mu).toFixed(1) + "点</div></div>" +
      '<div class="box"><div class="t">予想スコア <small>ホーム-アウェイ</small></div><div class="v">' + sc.h + "-" + sc.a + ' <small>合計' + Math.round(sc.total) + "</small></div></div></div>" +
      '<div class="desc">' + (cur.actual ? "本ハンデ" : "推定ハンデ") + "で出し（" + esc(dashiT.name_ja) + "）：" + esc(describe(cur.k)) + "</div>" +
      '<div class="metrics">' + metricText(r.dashi) + "</div>" +
      '<div class="hh"><div class="hh-row"><input inputmode="text" autocomplete="off" placeholder="本ハンデ" value="' + (cur.actual ? esc(JH.label(cur.k)) : "") + '" data-act="hh">' +
      '<select data-act="side"><option value="h"' + (cur.side === "h" ? " selected" : "") + ">出し " + esc(m.home.name_ja) + '</option><option value="a"' + (cur.side === "a" ? " selected" : "") + ">出し " + esc(m.away.name_ja) + "</option></select>" +
      '<button class="btn small" data-act="calc">計算</button>' + (cur.actual ? '<button class="btn small" data-act="clear">消す</button>' : "") + "</div>" + hhOut(m, cur) + "</div>" + targetHTML(m) + betBlock(m, cur) +
      (r.reasons.length ? '<ul class="reasons">' + r.reasons.slice(0, 5).map((x) => "<li>" + esc(x) + "</li>").join("") + "</ul>" : "") +
      (tags ? '<div class="tags">' + tags + "</div>" : "") +
      "<details><summary>データ・参考条件</summary><div class=\"dbody\">" +
      '<div class="teams2">' + teamDetail(m.home) + teamDetail(m.away) + "</div>" +
      '<div class="sec-t">参考：逆条件（本命 ' + esc(favT.name_ja) + " 側）：" + bc.count + "/" + bc.total + "</div>" + chkHTML +
      '<div class="sec-t">試合データ</div>' +
      '<div class="kv"><span>市場の平均点差</span><span>' + esc(favT.name_ja) + " " + Math.abs(m.mu).toFixed(1) + "点勝ち</span></div>" +
      '<div class="kv"><span>勝率</span><span>' + esc(m.home.name_ja) + " " + pct(p.h) + " / " + esc(m.away.name_ja) + " " + pct(p.a) + "</span></div>" +
      '<div class="kv"><span>想定トータル</span><span>' + sc.total + "点（" + esc(sc.basis) + "）</span></div>" +
      '<div class="kv"><span>確率の基準</span><span>' + esc(m.odds.basis) + "</span></div>" +
      '<div class="kv"><span>ハンデの幅（ホーム）</span><span>' + fmtLine(m.odds.min_line) + " 〜 " + fmtLine(m.odds.max_line) + "（" + m.odds.books + "社）</span></div>" +
      "</div></details>" +
      '<div class="actions"><button class="btn small" data-act="copy">この試合をコピー（Claudeに深掘り依頼用）</button></div>' +
      "</article>";
  }

  // ------------------------------------------------------------ 買った試合の記録
  function betPickText(b, home, away) {
    const dashiName = b.dashi === "h" ? home : away, otherName = b.dashi === "h" ? away : home;
    return b.pick === "dashi" ? "出し " + dashiName + "<" + JH.label(b.k) + ">" : "バック " + otherName + "（" + dashiName + "<" + JH.label(b.k) + ">）";
  }

  function betBlock(m, cur) {
    const b = loadBets()[m.id];
    let html = "";
    if (b) {
      html = '<div class="betbox on"><span>🧾 購入済み：' + esc(betPickText(b, m.home.name_ja, m.away.name_ja)) + " <b>" + yen(b.stake) + "</b></span>" +
        '<button class="btn small" data-act="bet-open">変更</button><button class="btn small" data-act="bet-del">取消</button></div>';
    } else if (!openBet.has(m.id)) {
      html = '<div class="betbox"><button class="btn small" data-act="bet-open">🧾 買った（金額を記録）</button></div>';
    }
    if (openBet.has(m.id)) {
      const k = b ? b.k : cur.k, dashi = b ? b.dashi : cur.side;
      const pick = b ? b.pick : (cur.r.side === "back" ? "back" : "dashi");
      const units = (b ? b.stake : (LS.get(STAKE_KEY) || UNIT)) / UNIT;
      html += '<div class="betform">' +
        (!b && !cur.actual ? '<div class="hint">本ハンデが入っていないので推定ハンデを入れています。実際のハンデに直してください。</div>' : "") +
        '<div class="row"><label>ハンデ</label><input data-f="k" value="' + esc(JH.label(k)) + '" autocomplete="off">' +
        '<select data-f="dashi"><option value="h"' + (dashi === "h" ? " selected" : "") + ">出し " + esc(m.home.name_ja) + '</option><option value="a"' + (dashi === "a" ? " selected" : "") + ">出し " + esc(m.away.name_ja) + "</option></select></div>" +
        '<div class="row"><label>買い目</label><select data-f="pick"><option value="dashi"' + (pick === "dashi" ? " selected" : "") + '>出し側を買った</option><option value="back"' + (pick === "back" ? " selected" : "") + ">バック側を買った</option></select></div>" +
        '<div class="row"><label>金額</label><input data-f="stake" type="number" inputmode="decimal" min="0.1" step="any" value="' + esc(units) + '"> 万円' +
        [1, 2, 3, 5].map((n) => '<button class="btn small" data-act="bet-unit" data-n="' + n + '">' + n + "</button>").join("") + "</div>" +
        '<div class="actions"><button class="btn primary small" data-act="bet-save">保存</button><button class="btn small" data-act="bet-cancel">やめる</button></div></div>';
    }
    return html;
  }

  function saveBetFromCard(card, m) {
    const k = JH.parse(card.querySelector('[data-f="k"]').value);
    const dashi = card.querySelector('[data-f="dashi"]').value;
    const pick = card.querySelector('[data-f="pick"]').value;
    const stake = Math.round(+String(card.querySelector('[data-f="stake"]').value).normalize("NFKC") * UNIT);
    if (k == null) { toast("ハンデが読めません（" + HC_EX + "）"); return false; }
    if (!(stake > 0)) { toast("金額を入れてください"); return false; }
    const bets = loadBets();
    bets[m.id] = {
      id: m.id, slate: m.slate, kickoff: m.kickoff, kickoff_jst: m.kickoff_jst, league_ja: "NBA",
      home: m.home.name_ja, away: m.away.name_ja, dashi: dashi, k: k, pick: pick, stake: stake,
      payout: (DATA && DATA.settings.payout) || 1.9, created: (bets[m.id] && bets[m.id].created) || Date.now(), manual: (bets[m.id] || {}).manual || null,
    };
    saveBets(bets);
    LS.set(STAKE_KEY, stake);
    saveHH(m, k, dashi);
    toast("記録しました");
    return true;
  }

  function betResult(b) {
    const r = HIST_BY_ID[b.id];
    const res = b.manual || (r && r.status === "final" ? r.result : null);
    if (res) {
      const mg = b.dashi === "h" ? res.h - res.a : res.a - res.h;
      let s = JH.settle(b.k, mg);
      if (b.pick === "back") s = -s;
      const pnl = s > 0 ? b.stake * s * ((b.payout || 1.9) - 1) : b.stake * s;
      return { status: "final", s: s, pnl: Math.round(pnl), res: res, manual: !!b.manual, ot: !b.manual && r && r.ot };
    }
    if (r && r.status === "void") return { status: "void", s: 0, pnl: 0 };
    return { status: "pending", pnl: 0 };
  }

  // ------------------------------------------------------------ 収支タブ
  // 1週間 = 日曜の夜〜翌週日曜の朝（日曜〜土曜の発売分7回。試合は月曜朝〜日曜朝）
  function weekStart(d) {
    const dt = new Date(d + "T00:00:00Z");
    dt.setUTCDate(dt.getUTCDate() - dt.getUTCDay());
    return dt.toISOString().slice(0, 10);
  }
  const weekLabel = (w) => md(w) + "(日)夜〜" + md(addDays(w, 7)) + "(日)朝";
  const inWeek = (b, w) => b.slate >= w && b.slate <= addDays(w, 6);
  function md(d) { const x = new Date(d + "T00:00:00Z"); return (x.getUTCMonth() + 1) + "/" + x.getUTCDate(); }
  function mdw(d) { const x = new Date(d + "T00:00:00Z"); return md(d) + "(" + "日月火水木金土"[x.getUTCDay()] + ")"; }
  function addDays(d, n) { const x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }
  function todaySlate() {
    const now = new Date(Date.now() + 9 * 3600e3);
    if (now.getUTCHours() < 15) now.setUTCDate(now.getUTCDate() - 1); // 15時までは「昨日発売・今朝の試合」を今日として扱う
    return now.toISOString().slice(0, 10);
  }
  function aggBets(list) {
    const o = { n: 0, stake: 0, pnl: 0, win: 0, lose: 0, push: 0, pend: 0, pendStake: 0 };
    list.forEach((b) => {
      if (b.R.status === "pending") { o.pend++; o.pendStake += b.stake; return; }
      o.n++; o.stake += b.stake; o.pnl += b.R.pnl;
      if (b.R.pnl > 0) o.win++; else if (b.R.pnl < 0) o.lose++; else o.push++;
    });
    return o;
  }
  function sumBox(title, a) {
    return '<div class="box"><div class="t">' + title + '</div><div class="v ' + cls(a.pnl) + '">' + (a.n ? sYen(a.pnl) : "—") + "</div>" +
      '<div class="s">' + (a.n ? a.n + "件 投資" + yen(a.stake) + "・回収率" + pct((a.stake + a.pnl) / a.stake) : "記録なし") + (a.pend ? "<br>結果待ち " + a.pend + "件 " + yen(a.pendStake) : "") + "</div></div>";
  }
  function chartSVG(bets) {
    const days = {};
    bets.filter((b) => b.R.status !== "pending").forEach((b) => { days[b.slate] = (days[b.slate] || 0) + b.R.pnl; });
    const ks = Object.keys(days).sort();
    if (ks.length < 2) return "";
    let cum = 0;
    const pts = ks.map((k) => (cum += days[k]));
    const lo = Math.min(0, ...pts), hi = Math.max(0, ...pts), span = hi - lo || 1;
    const W = 320, H = 120, PD = 6;
    const x = (i) => PD + (i * (W - 2 * PD)) / (pts.length - 1), y = (v) => PD + ((hi - v) * (H - 2 * PD)) / span;
    const line = pts.map((v, i) => (i ? "L" : "M") + x(i).toFixed(1) + " " + y(v).toFixed(1)).join(" ");
    const last = pts[pts.length - 1];
    return '<div class="chart"><div class="t muted" style="font-size:11px">累計収支の推移（' + md(ks[0]) + "〜" + md(ks[ks.length - 1]) + "）</div>" +
      '<svg viewBox="0 0 ' + W + " " + H + '" preserveAspectRatio="none"><line x1="0" x2="' + W + '" y1="' + y(0).toFixed(1) + '" y2="' + y(0).toFixed(1) + '" stroke="#cfd5d0" stroke-dasharray="3 3"/>' +
      '<path d="' + line + '" fill="none" stroke="' + (last >= 0 ? "#067647" : "#b42318") + '" stroke-width="2.2" vector-effect="non-scaling-stroke"/></svg></div>';
  }
  function installHint() {
    const standalone = window.navigator.standalone || (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);
    return standalone ? "" : '<div class="notice">📱 ホーム画面に追加するとアプリとして使えます（Safariの共有ボタン →「ホーム画面に追加」）。記録はアプリ側に保存されるので、追加したらアイコンから開いて記録してください。</div>';
  }

  function renderMoney() {
    const bets = Object.values(loadBets()).map((b) => Object.assign({}, b, { R: betResult(b) }));
    const wk = weekStart(todaySlate()), w1 = addDays(wk, -7), w2 = addDays(wk, -14);
    let html = installHint();
    html += '<div class="msum">' + sumBox("今週<br>" + weekLabel(wk), aggBets(bets.filter((b) => inWeek(b, wk)))) +
      sumBox("前週<br>" + weekLabel(w1), aggBets(bets.filter((b) => inWeek(b, w1)))) +
      sumBox("前々週<br>" + weekLabel(w2), aggBets(bets.filter((b) => inWeek(b, w2)))) + sumBox("累計<br>全期間", aggBets(bets)) + "</div>";
    if (!bets.length) {
      html += '<div class="empty">まだ記録がありません。<br>予想タブの各試合の「🧾 買った」から金額を記録すると、結果が出たあとに自動で収支を計算します（勝ちは10%控除）。</div>';
    } else {
      html += chartSVG(bets);
      const weeks = {};
      bets.forEach((b) => { (weeks[weekStart(b.slate)] = weeks[weekStart(b.slate)] || []).push(b); });
      html += '<div class="sec-t">週ごとの収支（日曜夜〜翌週日曜朝）</div><table class="tb"><tr><th>週</th><th>件数</th><th>投資</th><th>収支</th><th>回収率</th></tr>' +
        Object.keys(weeks).sort().reverse().map((w) => {
          const a = aggBets(weeks[w]);
          return "<tr><td>" + md(w) + "夜〜" + md(addDays(w, 7)) + "朝</td><td>" + a.n + (a.pend ? '<span class="muted">+' + a.pend + "</span>" : "") + "</td><td>" + yen(a.stake) +
            '</td><td class="' + cls(a.pnl) + '">' + (a.n ? sYen(a.pnl) : "—") + "</td><td>" + (a.n ? pct((a.stake + a.pnl) / a.stake) : "—") + "</td></tr>";
        }).join("") + "</table>";
      const days = {};
      bets.forEach((b) => { (days[b.slate] = days[b.slate] || []).push(b); });
      html += '<div class="sec-t">日ごとの記録</div>' + Object.keys(days).sort().reverse().map((d) => {
        const a = aggBets(days[d]);
        return '<div class="dayh"><span>' + mdw(d) + ' <span class="muted" style="font-weight:600">発売（翌朝の試合）</span></span><span class="' + cls(a.pnl) + '">' + (a.n ? sYen(a.pnl) : "結果待ち") + "</span></div>" +
          days[d].sort((x, y) => x.kickoff.localeCompare(y.kickoff)).map(moneyRow).join("");
      }).join("");
    }
    html += '<div class="backup"><b>バックアップ</b><div class="desc">記録はこの端末（このアプリ）の中だけに保存されています。週1回くらいファイルに保存しておくと安心です（iCloud Drive などに保存できます）。サッカー予想ブックの記録とは別です。</div>' +
      '<div class="actions"><button class="btn small" data-act="bk-share">ファイルに保存</button><button class="btn small" data-act="bk-copy">テキストでコピー</button>' +
      '<button class="btn small" data-act="bk-file">ファイルから復元</button><input type="file" id="bkFile" accept=".json,application/json,text/plain" style="display:none"></div>' +
      '<textarea id="bkText" placeholder="コピーしたバックアップを貼り付けて「貼り付けから復元」"></textarea><div class="actions"><button class="btn small" data-act="bk-paste">貼り付けから復元</button></div></div>';
    $("#moneyBody").innerHTML = html;
  }

  function moneyRow(b) {
    const R = b.R;
    let right = '<span class="muted">結果待ち</span>';
    if (R.status === "final") right = R.res.h + "-" + R.res.a + (R.ot ? (otRule() ? "（延長込み）" : "（4Q終了時・延長は判定外）") : "") + (R.manual ? "（手入力）" : "") + ' <span class="' + cls(R.pnl) + '">' + JH.settleText(R.s) + " " + sYen(R.pnl) + "</span>";
    else if (R.status === "void") right = '<span class="push">中止/延期 返金</span>';
    return '<div class="mrow" data-id="' + esc(b.id) + '"><div class="top"><span>' + esc(b.home) + " × " + esc(b.away) + ' <span class="muted">' + esc((b.kickoff_jst || "").replace(/^\S+\s/, "")) + "</span></span><b>" + yen(b.stake) + "</b></div>" +
      "<div>" + esc(betPickText(b, b.home, b.away)) + "</div><div>" + right + "</div>" +
      '<div class="acts"><button class="btn small" data-act="m-stake">金額を変更</button><button class="btn small" data-act="m-manual">' + (R.status === "pending" || R.manual ? "結果を手入力" : "結果を直す") + '</button><button class="btn small" data-act="m-del">削除</button></div></div>';
  }

  function exportData() {
    const hh = {};
    LS.keys().filter((k) => k.indexOf(P + "hh:") === 0).forEach((k) => { hh[k] = LS.get(k); });
    return JSON.stringify({ app: "nba-yosou", version: 1, exported: new Date().toISOString(), bets: loadBets(), hh: hh, lastStake: LS.get(STAKE_KEY) });
  }
  function importData(text) {
    let d;
    try { d = JSON.parse(text); } catch (e) { toast("バックアップを読めませんでした"); return; }
    if (!d || d.app !== "nba-yosou" || typeof d.bets !== "object") { toast("NBA予想ブックのバックアップではありません"); return; }
    if (d.fix) { // 本ハンデの直し用ファイル：入っている試合だけ上書きし、del の試合は消す。購入の記録には触らない
      const ks = Object.keys(d.hh || {}).filter((k) => k.indexOf(P + "hh:") === 0), dl = (d.del || []).filter((k) => k.indexOf(P + "hh:") === 0 && LS.get(k));
      ks.forEach((k) => LS.set(k, d.hh[k])); dl.forEach((k) => LS.del(k));
      toast("本ハンデを直しました（" + ks.length + "件" + (dl.length ? "・削除" + dl.length + "件" : "") + "）");
      if (DATA) renderList();
      return;
    }
    const bets = loadBets(); let n = 0;
    Object.keys(d.bets).forEach((id) => { bets[id] = d.bets[id]; n++; });
    saveBets(bets);
    Object.keys(d.hh || {}).forEach((k) => { if (k.indexOf(P + "hh:") === 0 && !LS.get(k)) LS.set(k, d.hh[k]); });
    if (d.lastStake && !LS.get(STAKE_KEY)) LS.set(STAKE_KEY, d.lastStake);
    toast(n + "件の記録を復元しました");
    renderMoney();
    if (DATA) renderList();
  }
  function shareBackup() {
    const text = exportData(), name = "nba-yosou-backup-" + todaySlate() + ".json";
    let file = null;
    try { file = new File([text], name, { type: "application/json" }); } catch (e) { file = null; }
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: "NBA予想ブック バックアップ" }).catch(() => {});
      return;
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "application/json" })); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
  }

  function bindMoney() {
    const body = $("#moneyBody");
    body.addEventListener("click", (e) => {
      const b = e.target.closest("[data-act]"); if (!b) return;
      const act = b.dataset.act;
      if (act === "bk-share") return shareBackup();
      if (act === "bk-copy") return copy(exportData());
      if (act === "bk-file") return $("#bkFile").click();
      if (act === "bk-paste") return importData($("#bkText").value);
      const row = b.closest(".mrow"); if (!row) return;
      const bets = loadBets(), bt = bets[row.dataset.id]; if (!bt) return;
      if (act === "m-stake") {
        const v = prompt("金額（万円。1 = ¥10,000、3 = ¥30,000）", bt.stake / UNIT);
        if (v == null) return;
        const n = Math.round(+String(v).normalize("NFKC") * UNIT); if (!(n > 0)) { toast("金額が読めません"); return; }
        bt.stake = n;
      } else if (act === "m-manual") {
        const v = prompt((otRule() ? "最終スコア（延長込み）" : "4Q終了時点のスコア（延長は含めない）") + "を「ホーム-アウェイ」で入力（例 112-105）。空欄で自動に戻す", bt.manual ? bt.manual.h + "-" + bt.manual.a : "");
        if (v == null) return;
        const mm = v.normalize("NFKC").match(/^\s*(\d+)\s*[-ー−–:]\s*(\d+)\s*$/);
        if (v.trim() === "") bt.manual = null;
        else if (mm) bt.manual = { h: +mm[1], a: +mm[2] };
        else { toast("例のように 112-105 の形で入れてください"); return; }
      } else if (act === "m-del") {
        if (!confirm(bt.home + "×" + bt.away + " の記録を削除しますか？")) return;
        delete bets[row.dataset.id];
      }
      saveBets(bets); renderMoney(); if (DATA) renderList();
    });
    body.addEventListener("change", (e) => {
      if (e.target.id !== "bkFile" || !e.target.files[0]) return;
      const r = new FileReader(); r.onload = () => importData(r.result); r.readAsText(e.target.files[0]);
    });
  }

  // ------------------------------------------------------------ まとめ（note 用のコピペ文）
  const pickKey = (id) => P + "pick:" + id;
  const NOTE_KEY = P + "note:settings";
  const urlKey = () => P + "note:url:" + DATA.slate;
  const NOTE_DEFAULT = {
    intro: "", outro: "※データは記事作成時点のオッズ・成績をもとにしています。", paywall: "intro", hc: "est", mode: "full",
    items: { prob: true, score: true, venue: true, form: true, rest: true, inj: true },
  };
  const noteSettings = () => Object.assign({}, NOTE_DEFAULT, LS.get(NOTE_KEY) || {}, { items: Object.assign({}, NOTE_DEFAULT.items, (LS.get(NOTE_KEY) || {}).items || {}) });

  function noteLine(m, st) {
    const saved = LS.get(hhKey(m.id));
    const useHon = st.hc === "hon" && saved && saved.k != null;
    const k = useHon ? saved.k : m.line.est, side = useHon ? saved.side : m.fav;
    return { k: k, side: side, label: useHon ? "ハンデ" : "推定ハンデ" };
  }

  function gameDayLabel() { return mdw(addDays(DATA.slate, 1)); }

  function noteText() {
    const st = noteSettings();
    const picked = DATA.matches.map((m) => ({ m: m, p: LS.get(pickKey(m.id)) })).filter((x) => x.p && x.p.p)
      .sort((a, b) => a.m.kickoff.localeCompare(b.m.kickoff));
    const dl = gameDayLabel();
    const SEP = "━━━━━━━━━━━━━━";
    const out = ["【" + dl + "朝】NBA 注目試合", ""];
    if (st.intro.trim()) out.push(st.intro.trim(), "");
    const cnt = { dashi: 0, back: 0, pass: 0 };
    picked.forEach((x) => cnt[x.p.p]++);
    out.push("掲載：" + picked.length + "試合" + (st.mode === "full" ? "（出し" + cnt.dashi + "・バック" + cnt.back + "・見送り" + cnt.pass + "）" : ""), "");
    const PAY = "▼▼▼ ここから有料 ▼▼▼";
    if (st.paywall === "intro" && picked.length) out.push(PAY, "");
    let n = 0;
    picked.forEach((x) => {
      const m = x.m, h = m.home, a = m.away, ln = noteLine(m, st);
      const tl = (t) => t.name_ja + (t.w != null ? "(" + (t.seed ? t.conf + t.seed + "位・" : "") + recStr(t) + ")" : "");
      out.push(SEP, "▶ " + m.kickoff_jst.replace(/^\S+\s/, "") + "　" + tl(h) + " vs " + tl(a), SEP);
      if (st.mode === "full") out.push("・" + ln.label + "：" + teamOf(m, ln.side).name_ja + "<" + JH.label(ln.k) + ">");
      if (st.items.prob) out.push("・勝率：" + h.name_ja + pct(m.prob.h) + "／" + a.name_ja + pct(m.prob.a));
      if (st.items.score) out.push("・予想スコア：" + h.name_ja + " " + m.score.h + "-" + m.score.a + " " + a.name_ja);
      if (st.items.venue) {
        const parts = [h.home ? h.name_ja + "（ホーム）" + h.home.text : null, a.road ? a.name_ja + "（アウェイ）" + a.road.text : null].filter(Boolean);
        if (parts.length) out.push("・ホーム/アウェイ成績：" + parts.join("／"));
      }
      if (st.items.form) {
        const f = (t) => (t.l10 ? t.name_ja + " 直近10試合" + t.l10.text + (t.streak ? "（" + streakStr(t.streak) + "中）" : "") : null);
        const parts = [f(h), f(a)].filter(Boolean);
        if (parts.length) out.push("・調子：" + parts.join("／"));
      }
      if (st.items.rest) {
        const parts = [h, a].filter((t) => t.rest != null).map((t) => t.name_ja + " " + restStr(t) + (t.three_in_four ? "・4日で3試合目" : ""));
        if (parts.length) out.push("・日程：" + parts.join("／"));
      }
      if (st.items.inj) {
        const f = (t) => { const o = (t.injuries || []).filter((p) => p.out).map((p) => p.name); return o.length ? t.name_ja + " " + o.slice(0, 4).join("、") + (o.length > 4 ? " ほか" : "") : null; };
        const parts = [f(h), f(a)].filter(Boolean);
        if (parts.length) out.push("・欠場：" + parts.join("／"));
      }
      if (x.p.c && x.p.c.trim()) out.push("💬 " + x.p.c.trim());
      if (st.mode === "full") {
        const pk = x.p.p === "dashi" ? "出し（" + teamOf(m, ln.side).name_ja + "）" : x.p.p === "back" ? "バック（" + teamOf(m, other(ln.side)).name_ja + "）" : "見送り";
        out.push("✅ 判定：" + pk);
      }
      out.push("");
      n++;
      if (st.paywall === "1" && n === 1 && picked.length > 1) out.push(PAY, "");
      if (st.paywall === "2" && n === 2 && picked.length > 2) out.push(PAY, "");
    });
    if (st.outro.trim()) out.push(SEP, st.outro.trim());
    return { text: out.join("\n").replace(/\n{3,}/g, "\n\n").trim(), count: picked.length, label: dl };
  }

  function tweetText(url) {
    const nt = noteText();
    return "【" + nt.label + "朝】NBA 注目" + nt.count + "試合のデータまとめを公開しました🏀" + (url ? "\n" + url : "") + "\n#NBA #NBA予想";
  }

  function renderNote() {
    if (!DATA) { $("#noteBody").innerHTML = '<div class="empty">データがまだありません</div>'; return; }
    const st = noteSettings();
    let html = '<div class="desc" style="margin-bottom:8px">掲載したい試合で「出し・バック・見送り」をタップ（もう一度タップで外す）。チェックした試合だけが下のまとめ文に入ります。</div>';
    html += DATA.matches.map((m) => {
      const p = LS.get(pickKey(m.id)) || {}, ln = noteLine(m, st), cur = current(m);
      const seg = ["dashi", "back", "pass"].map((v) => '<button class="' + v + (p.p === v ? " on" : "") + '" data-pick="' + v + '">' + SIDE_JA[v] + "</button>").join("");
      return '<div class="pk' + (p.p ? " sel" : "") + '" data-id="' + esc(m.id) + '"><div class="muted">' + esc(m.kickoff_jst) +
        (cur.r.side !== "pass" ? "　サイト評価 " + SIDE_JA[cur.r.side] + "★" + cur.r.stars : "") + '</div><div class="mt">' + esc(m.home.name_ja) + " vs " + esc(m.away.name_ja) + "</div>" +
        "<div>" + esc(ln.label) + '：<span class="hc">' + esc(teamOf(m, ln.side).name_ja) + "&lt;" + esc(JH.label(ln.k)) + "&gt;</span></div>" +
        '<div class="seg">' + seg + "</div>" + (p.p ? '<input class="cm" data-cm="1" placeholder="ひとこと（任意。まとめ文に入ります）" value="' + esc(p.c || "") + '">' : "") + "</div>";
    }).join("") || '<div class="empty">この日の対象試合はありません</div>';
    const ck = (k, label) => '<label><input type="checkbox" data-item="' + k + '"' + (st.items[k] ? " checked" : "") + ">" + label + "</label>";
    const opt = (key, v, label) => '<option value="' + v + '"' + (st[key] === v ? " selected" : "") + ">" + label + "</option>";
    html += '<details class="nset"><summary>まとめ文の設定</summary><div class="dbody">' +
      '<label>前書き（毎回使い回し）</label><textarea data-set="intro" placeholder="例：明日朝のNBAの注目カードをデータでまとめました。">' + esc(st.intro) + "</textarea>" +
      '<label>後書き</label><textarea data-set="outro">' + esc(st.outro) + "</textarea>" +
      '<label>有料ラインの目印</label><select data-set="paywall">' + opt("paywall", "none", "入れない") + opt("paywall", "intro", "前書きの後（全試合を有料）") + opt("paywall", "1", "1試合目の後（1試合は無料で見せる）") + opt("paywall", "2", "2試合目の後") + "</select>" +
      '<label>ハンデの表記</label><select data-set="hc">' + opt("hc", "est", "推定ハンデ") + opt("hc", "hon", "本ハンデを入れた試合は本ハンデ") + "</select>" +
      '<label>形式</label><select data-set="mode">' + opt("mode", "full", "ハンデ・判定あり") + opt("mode", "data", "データのみ（ハンデ・判定を外す）") + "</select>" +
      '<label>載せる項目</label><div class="cks">' + ck("prob", "勝率") + ck("score", "予想スコア") + ck("venue", "ホーム/アウェイ成績") + ck("form", "調子") + ck("rest", "日程（連戦）") + ck("inj", "欠場") + "</div>" +
      "</div></details>";
    const nt = noteText();
    html += '<div class="out"><b>まとめ文（' + nt.count + '試合）</b><pre id="noteText">' + esc(nt.text) + "</pre>" +
      '<div class="actions"><button class="btn primary" data-act="note-copy">まとめてコピー</button><button class="btn" data-act="note-share">共有</button></div>' +
      '<div class="desc">noteの編集画面に貼り付け → 「▼▼▼ ここから有料 ▼▼▼」の位置に有料エリアの線を引いて、この行は消してください。</div></div>';
    html += '<div class="out nset"><b>Xで告知</b><label>公開したnoteのURL</label><input type="url" data-set="url" placeholder="https://note.com/..." value="' + esc(LS.get(urlKey()) || "") + '">' +
      '<pre id="tweetText">' + esc(tweetText(LS.get(urlKey()) || "")) + "</pre>" +
      '<div class="actions"><button class="btn" data-act="tw-open">Xの投稿画面を開く</button><button class="btn" data-act="tw-copy">告知文をコピー</button></div></div>';
    $("#noteBody").innerHTML = html;
  }

  function refreshNoteOutput() {
    const nt = noteText();
    const pre = $("#noteText"); if (pre) pre.textContent = nt.text;
    const b = pre && pre.parentNode.querySelector("b"); if (b) b.textContent = "まとめ文（" + nt.count + "試合）";
    const tw = $("#tweetText"); if (tw) tw.textContent = tweetText(LS.get(urlKey()) || "");
  }

  function bindNote() {
    const body = $("#noteBody");
    body.addEventListener("click", (e) => {
      const pb = e.target.closest("[data-pick]");
      if (pb) {
        const id = pb.closest(".pk").dataset.id, cur = LS.get(pickKey(id)) || {};
        if (cur.p === pb.dataset.pick) LS.del(pickKey(id)); else LS.set(pickKey(id), { p: pb.dataset.pick, c: cur.c || "" });
        const y = window.scrollY; renderNote(); window.scrollTo(0, y);
        return;
      }
      const b = e.target.closest("[data-act]"); if (!b) return;
      const act = b.dataset.act;
      if (act === "note-copy") copy(noteText().text);
      else if (act === "note-share") {
        const t = noteText().text;
        if (navigator.share) navigator.share({ text: t }).catch(() => {}); else copy(t);
      } else if (act === "tw-copy") copy(tweetText(LS.get(urlKey()) || ""));
      else if (act === "tw-open") window.open("https://x.com/intent/post?text=" + encodeURIComponent(tweetText(LS.get(urlKey()) || "")), "_blank");
    });
    const onEdit = (e) => {
      const t = e.target;
      if (t.dataset.cm) {
        const id = t.closest(".pk").dataset.id, cur = LS.get(pickKey(id)) || {};
        LS.set(pickKey(id), { p: cur.p, c: t.value }); refreshNoteOutput(); return;
      }
      if (t.dataset.set === "url") { LS.set(urlKey(), t.value.trim()); refreshNoteOutput(); return; }
      if (t.dataset.set || t.dataset.item) {
        const st = noteSettings();
        if (t.dataset.item) st.items[t.dataset.item] = t.checked; else st[t.dataset.set] = t.value;
        LS.set(NOTE_KEY, st);
        if (t.dataset.set === "hc") { const y = window.scrollY; renderNote(); window.scrollTo(0, y); } else refreshNoteOutput();
      }
    };
    body.addEventListener("input", onEdit);
    body.addEventListener("change", onEdit);
  }

  // ------------------------------------------------------------ Claude に深掘りを頼むためのコピー
  function copyText(m) {
    const cur = current(m), r = cur.r, favT = teamOf(m, m.fav), o = m.odds;
    const t = (x) => x.name_ja + (x.w != null ? "(" + (x.seed ? x.conf + x.seed + "位・" : "") + recStr(x) + ")" : "");
    const fmt = (x) => {
      if (x.w == null) return x.name_ja + "：データなし";
      const bits = [x.name_ja + "：" + recStr(x)];
      if (x.home && x.road) bits.push("ホーム" + x.home.text + "・アウェイ" + x.road.text);
      if (x.ppg != null) bits.push("平均" + x.ppg + "得点 " + x.oppg + "失点（" + (x.diff >= 0 ? "+" : "") + x.diff + "）");
      if (x.l10) bits.push("直近10試合" + x.l10.text + (x.streak ? "・" + streakStr(x.streak) + "中" : ""));
      if (x.form_detail && x.form_detail.length) bits.push("直近" + x.form_detail.map((f) => (f.r === "W" ? "○" : "●") + f.opp + f.score).join(" "));
      bits.push(restStr(x) + (x.three_in_four ? "・4日で3試合目" : "") + (x.prev_match ? "(前の試合 " + x.prev_match.date + " " + x.prev_match.opp + ")" : ""));
      const inj = (x.injuries || []).map((p) => (p.key ? "【主力】" : "") + p.name + " " + p.status + (p.ppg != null ? "（平均" + p.ppg + "点）" : ""));
      if (inj.length) bits.push("欠場/未定：" + inj.slice(0, 6).join("、"));
      return bits.join("／");
    };
    const lines = [
      "【NBA " + m.kickoff_jst + "】" + t(m.home) + " vs " + t(m.away) + "（左がホーム）",
      "・ハンデ" + (o.pinnacle ? "(Pinnacle) " + m.home.name_ja + " " + fmtLine(o.pinnacle.line) + "（" + o.pinnacle.ph + " / " + o.pinnacle.pa + "）" : "(平均) " + m.home.name_ja + " " + fmtLine(o.avg_line)) +
        "（" + o.books + "社" + (o.updated ? "・" + o.updated + "時点" : "") + "）",
      "・市場の勝率 " + m.home.name_ja + pct(m.prob.h) + " / " + m.away.name_ja + pct(m.prob.a) + "・平均点差 " + favT.name_ja + " " + Math.abs(m.mu).toFixed(1) + "点",
      "・推定ハンデ " + favT.name_ja + "<" + m.line.est_label + ">" + (m.line.est !== m.line.fair ? "（オッズ上 " + m.line.fair_label + "）" : "（オッズから算出）"),
    ];
    if (cur.actual) lines.push("・本ハンデ " + teamOf(m, cur.side).name_ja + "<" + JH.label(cur.k) + ">");
    lines.push("・判定 " + (r.wait ? "本ハンデ待ち" : r.side === "pass" ? "見送り" : SIDE_JA[r.side] + "★" + r.stars) + "（出し 全勝ち" + pct(r.dashi.full_win) + "・貰い" + pct(r.dashi.get) + "・勝ち換算" + sgn(r.dashi.win_equiv) + "）");
    lines.push("・予想スコア " + m.home.name_ja + " " + m.score.h + "-" + m.score.a + " " + m.away.name_ja);
    lines.push("・" + fmt(m.home), "・" + fmt(m.away));
    const bcc = m.back_cond || { items: [], count: 0 };
    lines.push("・参考条件 " + bcc.count + "/4：" + (bcc.items.filter((i) => i.ok).map((i) => i.label.split("（")[0]).join("、") || "なし"));
    if (m.flags.length) lines.push("・注意：" + m.flags.join("、"));
    lines.push("", "この試合について、欠場・出場制限・連戦の影響などを最新情報で調べて、上のハンデで出しとバックどちらが有利か深掘りしてください。本ハンデと推定ハンデのズレと、推定のあとに出た欠場情報も踏まえてください。");
    return lines.join("\n");
  }

  function copy(text) {
    const done = () => toast("コピーしました");
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, () => fallback(text, done));
    } else fallback(text, done);
  }
  function fallback(text, done) {
    const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); done(); } catch (e) { toast("コピーできませんでした"); }
    ta.remove();
  }

  // ------------------------------------------------------------ 一覧
  function filtered() {
    const withCur = DATA.matches.map((m) => ({ m: m, cur: current(m) }));
    const out = $("#onlyRec").checked ? withCur.filter((x) => x.cur.r.side !== "pass") : withCur;
    if ($("#sort").value === "star") {
      out.sort((a, b) => (b.cur.r.side !== "pass") - (a.cur.r.side !== "pass") || b.cur.r.stars - a.cur.r.stars || a.m.kickoff.localeCompare(b.m.kickoff));
    }
    return out.map((x) => x.m);
  }

  function renderList() {
    const ms = filtered();
    $("#list").innerHTML = ms.length ? ms.map(cardHTML).join("") :
      '<div class="empty">' + (DATA.matches.length ? "条件に合う試合はありません" : "この日の対象試合はありません（試合のない日・オールスター休みなど）。<br>毎日18時ごろに自動更新されます。") + "</div>";
  }

  function renderFav() {
    if (!DATA) { $("#favList").innerHTML = '<div class="empty">データがまだありません</div>'; $("#favHead").innerHTML = ""; return; }
    const ms = DATA.matches.filter((m) => isFav(m.id)).sort((a, b) => a.kickoff.localeCompare(b.kickoff));
    $("#favHead").innerHTML = ms.length ? '<div class="toolbar"><b>お気に入り ' + ms.length + "試合</b>" +
      '<button class="btn small" data-act="fav-clear" style="margin-left:auto">すべて外す</button></div>' : "";
    $("#favList").innerHTML = ms.length ? ms.map(cardHTML).join("") :
      '<div class="empty">お気に入りはまだありません。<br>予想タブの各試合の右上にある「♡」を押すと、ここに集まります。</div>';
  }

  function rerenderCard(id) {
    const m = DATA.matches.find((x) => x.id === id);
    if (!m) return;
    document.querySelectorAll('.card[data-id="' + CSS.escape(id) + '"]').forEach((el) => { el.outerHTML = cardHTML(m); });
  }

  function saveHH(m, k, side) {
    const r = evaluate(m, k, side, true);
    LS.set(hhKey(m.id), { k: k, side: side, rec: { side: r.side, stars: r.stars, v: 2 }, ts: Date.now(), slate: m.slate });
  }

  // ★の決まりを変えた日に、変える前に入れてあった本ハンデを新しい決まりで付け直す（試合開始前だけ）
  function upgradeRecs() {
    DATA.matches.forEach((m) => {
      const e = LS.get(hhKey(m.id));
      if (e && e.k != null && !(e.rec && e.rec.v === 2) && new Date(m.kickoff).getTime() > Date.now()) saveHH(m, e.k, e.side || m.fav);
    });
  }

  // ------------------------------------------------------------ ハンデ表の貼り付け
  function normJa(s) {
    s = String(s || "").normalize("NFKC").toLowerCase();
    s = s.replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
    s = s.replace(/ヴァ/g, "バ").replace(/ヴィ/g, "ビ").replace(/ヴェ/g, "ベ").replace(/ヴォ/g, "ボ").replace(/ヴ/g, "ブ");
    return s.replace(/[\s・･.\-‐ー_'’"「」]/g, "").replace(/ズ/g, "ス");
  }
  function nameScore(input, t) {
    const x = normJa(input);
    if (x.length < 1) return 0;
    let best = 0;
    [t.name_ja].concat(t.aliases || [], [t.name_en, t.key]).forEach((n0) => {
      const n = normJa(n0);
      if (!n) return;
      if (n === x) best = Math.max(best, 3);
      else if (Math.min(n.length, x.length) >= 2 && (n.startsWith(x) || x.startsWith(n))) best = Math.max(best, 2);
      else if (Math.min(n.length, x.length) >= 3 && (n.includes(x) || x.includes(n))) best = Math.max(best, 1);
    });
    return best;
  }
  // NBA は1日1チーム1試合なので「チーム名<ハンデ>」だけで試合が決まる（相手の名前はなくてもよい）
  function findTeam(name) {
    let best = null, bestS = 0, tie = false;
    DATA.matches.forEach((m) => {
      ["h", "a"].forEach((side) => {
        const s = nameScore(name, teamOf(m, side));
        if (s > bestS) { bestS = s; best = { m: m, side: side }; tie = false; }
        else if (s === bestS && s > 0 && best && best.m !== m) tie = true;
      });
    });
    return bestS >= 2 && !tie ? best : null;
  }
  const NAME_SPLIT = /\s*(?:×|✕|✖|ｘ|\bvs\.?\b|＠|@|\s[xX]\s|\s+|[:：、,，/／|｜()（）\[\]【】])\s*/;
  const NBA_NAMES = ["ホークス","セルティックス","ネッツ","ホーネッツ","ブルズ","キャバリアーズ","マーベリックス","ナゲッツ","ピストンズ","ウォリアーズ","ロケッツ","ペイサーズ","クリッパーズ","レイカーズ","グリズリーズ","ヒート","バックス","ウルブズ","ティンバーウルブズ","ペリカンズ","ニックス","サンダー","マジック","シクサーズ","76ers","サンズ","ブレイザーズ","キングス","スパーズ","ラプターズ","ジャズ","ウィザーズ"];
  const started = (m) => new Date(m.kickoff).getTime() <= Date.now();
  // 表の中で相手として書かれているチームが、サイトの対戦相手と違えば別の日の表。相手が書かれていない・読めないときは確かめない
  function wrongOpponent(block, hit) {
    if ((block.match(/[<＜]/g) || []).length !== 1) return "";
    const me = teamOf(hit.m, hit.side), opp = teamOf(hit.m, other(hit.side));
    const names = block.replace(/[<＜][^<>＜＞]*[>＞]/g, "\n").split(/\n/).reduce((a, l) => a.concat(l.split(NAME_SPLIT)), []).filter(Boolean);
    if (names.some((x) => nameScore(x, opp) >= 2)) return "";
    return names.find((x) => nameScore(x, me) < 2 && NBA_NAMES.some((n) => normJa(n) === normJa(x))) || "";
  }
  function applyPaste() {
    const text = $("#pasteText").value.normalize("NFKC");
    const ng = [], wrong = []; let hits = [];
    text.split(/\n[ \t"]*\n/).forEach((block) => block.split(/\n+/).forEach((line) => {
      const re = /[<＜]\s*([^<>＜＞]+?)\s*[>＞]/g;
      let mm, last = 0, any = false;
      while ((mm = re.exec(line))) {
        any = true;
        const before = line.slice(last, mm.index).replace(/\d{1,2}[:：]\d{2}/g, " ");
        const after = line.slice(re.lastIndex);
        last = re.lastIndex;
        const k = JH.parse(mm[1].replace(/\.{2,}/g, "."));
        let name = before.split(NAME_SPLIT).filter((x) => x && !/^\d+$/.test(x)).pop() || "";
        if (!name) name = (after.split(NAME_SPLIT).filter(Boolean)[0]) || "";
        const hit = name ? findTeam(name) : null;
        if (k == null || !hit) { ng.push(line.trim()); continue; }
        const w = wrongOpponent(block, hit);
        if (w) { wrong.push(teamOf(hit.m, hit.side).name_ja + "×" + w + "（サイトの相手は" + teamOf(hit.m, other(hit.side)).name_ja + "）"); continue; }
        hits.push({ m: hit.m, side: hit.side, k: k });
      }
      if (!any && line.trim() && /[<＜]/.test(line)) ng.push(line.trim());
    }));
    const old = hits.filter((h) => started(h.m));
    let skipped = 0;
    if (old.length && !confirm("この表のうち" + old.length + "試合はもう始まっています。\nサイトは「" + DATA.slate_label + "」のままなので、別の日のハンデ表かもしれません。\n\nそれでも入れますか？")) {
      skipped = old.length; hits = hits.filter((h) => !started(h.m));
    }
    const done = {}, far = [];
    hits.forEach((h) => { saveHH(h.m, h.k, h.side); done[h.m.id] = h; });
    const label = (h) => teamOf(h.m, h.side).name_ja + "<" + JH.label(h.k) + ">", list = Object.keys(done).map((id) => done[id]);
    list.forEach((h) => { if (Math.abs(h.k - (h.side === h.m.fav ? 1 : -1) * h.m.line.est) >= 60) far.push(label(h) + "（推定 " + teamOf(h.m, h.m.fav).name_ja + "<" + h.m.line.est_label + ">）"); });
    $("#pasteRes").textContent = list.length + "試合に反映しました" + (list.length ? "：" + list.map(label).join("、") : "") +
      (skipped ? "\n⚠️ もう始まっている" + skipped + "試合には入れていません。サイトが今日の分に更新されてから貼ってください" : "") +
      (wrong.length ? "\n⚠️ 相手が違うので入れていません（別の日の表かもしれません）：\n" + wrong.join("\n") : "") +
      (far.length ? "\n⚠️ 推定と3点以上違います。確認してください：\n" + far.join("\n") : "") +
      (ng.length ? "\n読めなかった行：\n" + ng.join("\n") : "");
    renderList();
  }

  // ------------------------------------------------------------ 振り返り
  function localEntry(rec) { return LS.get(hhKey(rec.id)); }

  function settleLocal(rec, e) {
    if (!rec.result || !e || !e.rec || e.rec.side === "pass") return null;
    const m = e.side === "h" ? rec.result.h - rec.result.a : rec.result.a - rec.result.h;
    const s = JH.settle(e.k, m);
    return e.rec.side === "back" ? -s : s;
  }

  function aggregate(rows) {
    const o = { n: 0, win: 0, lose: 0, push: 0, sum: 0 };
    rows.forEach((s) => { o.n++; o.sum += s; if (s > 1e-9) o.win++; else if (s < -1e-9) o.lose++; else o.push++; });
    return o;
  }
  function aggRow(name, a) {
    return "<tr><td>" + name + "</td><td>" + a.n + "</td><td>" + a.win + "</td><td>" + a.lose + "</td><td>" + a.push + "</td><td>" +
      (a.n ? pct(a.win / a.n) : "-") + '</td><td class="' + (a.sum >= 0 ? "win" : "lose") + '">' + (a.sum >= 0 ? "+" : "") + a.sum.toFixed(1) + "</td></tr>";
  }
  const TH = "<tr><th></th><th>件数</th><th>勝ち</th><th>負け</th><th>返金</th><th>貰い率</th><th>勝ち換算</th></tr>";

  function renderReview() {
    if (!HIST) { $("#reviewBody").innerHTML = '<div class="empty">記録がまだありません</div>'; return; }
    const lim = reviewDays ? new Date(Date.now() - reviewDays * 864e5).toISOString().slice(0, 10) : "0000";
    const recs = HIST.records.filter((r) => r.slate >= lim);
    const fin = recs.filter((r) => r.status === "final");
    const picks = fin.filter((r) => r.side !== "pass");
    const all = aggregate(picks.map((r) => r.settle));
    const byStar = [5, 4, 3].map((s) => aggRow("★" + s, aggregate(picks.filter((r) => r.stars === s).map((r) => r.settle)))).join("");
    const bySide = ["dashi", "back"].filter((s) => picks.some((r) => r.side === s)).map((s) => aggRow(SIDE_JA[s], aggregate(picks.filter((r) => r.side === s).map((r) => r.settle)))).join("");
    // 推奨に関係なく、推定ハンデで本命を出した場合（全試合）
    const allFav = aggregate(fin.map((r) => r.settle_dashi));
    // 新しい★（本ハンデのズレ。rec.v=2）と、12/25より前の★（逆条件・大差チェック）を分ける
    const locOf = (v2) => fin.map((r) => ({ r: r, e: localEntry(r) })).filter((x) => x.e && x.e.rec && (x.e.rec.v === 2) === v2)
      .map((x) => ({ s: settleLocal(x.r, x.e), rec: x.e.rec })).filter((x) => x.s != null);
    const now2 = locOf(true), old2 = locOf(false), na = aggregate(now2.map((x) => x.s)), la = aggregate(old2.map((x) => x.s));
    const pay2 = (DATA && DATA.settings.payout) || 1.9;
    const roi2 = na.n ? 1 + now2.reduce((t, x) => t + (x.s > 0 ? x.s * (pay2 - 1) : x.s), 0) / na.n : null;
    const nStar = [4, 3].map((s) => aggRow("★" + s, aggregate(now2.filter((x) => x.rec.stars === s).map((x) => x.s)))).join("") +
      ["dashi", "back"].map((d) => aggRow(SIDE_JA[d], aggregate(now2.filter((x) => x.rec.side === d).map((x) => x.s)))).join("");
    const byDay = {};
    recs.filter((r) => reviewAll || r.side !== "pass" || localEntry(r)).forEach((r) => { (byDay[r.slate] = byDay[r.slate] || []).push(r); });
    const dayHTML = Object.keys(byDay).sort().reverse().map((d) => '<div class="day">' + mdw(d) + ' 発売 <span class="muted" style="font-weight:600">（' + md(addDays(d, 1)) + "朝の試合）</span></div>" +
      byDay[d].sort((a, b) => a.kickoff.localeCompare(b.kickoff)).map(recHTML).join("")).join("");
    $("#reviewBody").innerHTML =
      '<div class="chips">' + [[7, "直近7日"], [30, "直近30日"], [0, "全期間"]].map((x) => '<button class="chip' + (reviewDays === x[0] ? " on" : "") + '" data-days="' + x[0] + '">' + x[1] + "</button>").join("") + "</div>" +
      '<div class="sum"><div class="box"><div class="t">推奨（★3以上）</div><div class="v">' + na.n + '<small>件</small></div></div>' +
      '<div class="box"><div class="t">貰い率</div><div class="v">' + (na.n ? pct(na.win / na.n) : "-") + '</div></div>' +
      '<div class="box"><div class="t">回収率</div><div class="v ' + (roi2 == null ? "" : roi2 >= 1 ? "win" : "lose") + '">' + (roi2 == null ? "-" : pct(roi2)) + "</div></div></div>" +
      '<div class="desc">12/25発売分からの★（本ハンデと推定のズレで判定）どおりに、本ハンデで買った場合の成績。回収率は勝ち10%控除で計算。' + (otRule() ? "延長込みの最終スコアで判定。" : "延長を含めない4Q終了時点のスコアで判定。") + '本ハンデを入れた試合だけが対象です。下の試合一覧は、本ハンデを入れた試合は本ハンデで判定した結果を出します。</div>' +
      (na.n ? '<table class="tb">' + TH + nStar + "</table>" : "") + honWeekly() +
      '<div class="sec-t">参考：12/24発売分までの★（前の決まり）</div><div class="desc">逆条件の数などで付けていた★の、推定ハンデでの成績。過去15シーズンで確かめたところ条件に効果がなかったので、今は使っていません。勝ち換算は全勝ち=+1、4割勝ち=+0.4…の合計（手数料なし）。</div>' +
      (picks.length ? '<table class="tb">' + TH + byStar + "</table>" + (bySide ? '<table class="tb">' + TH + bySide + "</table>" : "") : "") +
      (fin.length ? '<table class="tb">' + TH + aggRow("全試合 本命出し", allFav) + "</table>" : "") +
      (la.n ? '<table class="tb">' + TH + aggRow("前の★・本ハンデ", la) + "</table>" : "") +
      '<div class="toolbar"><label><input type="checkbox" id="reviewAll"' + (reviewAll ? " checked" : "") + '> 見送りの試合も表示</label></div>' +
      (dayHTML || '<div class="empty">まだ記録はありません</div>');
  }

  // 本ハンデを入れた全試合の「出し側」「バック側」の勝敗（推奨に関係なく）。週＝日曜夜〜翌週日曜朝
  function honWeekly() {
    const rows = HIST.records.filter((r) => r.status === "final" && r.result).map((r) => ({ r: r, e: localEntry(r) }))
      .filter((x) => x.e && x.e.k != null).map((x) => {
        const mg = x.e.side === "h" ? x.r.result.h - x.r.result.a : x.r.result.a - x.r.result.h;
        return { slate: x.r.slate, s: JH.settle(x.e.k, mg) };
      });
    if (!rows.length) return "";
    const pay = (DATA && DATA.settings.payout) || 1.9;
    const pnl = (s) => (s > 0 ? s * (pay - 1) : s);
    const agg = (xs) => {
      const o = { n: xs.length, dw: 0, dl: 0, p: 0, dp: 0, bp: 0 };
      xs.forEach((x) => { if (x.s > 1e-9) o.dw++; else if (x.s < -1e-9) o.dl++; else o.p++; o.dp += pnl(x.s); o.bp += pnl(-x.s); });
      return o;
    };
    const rec = (w, l, p) => w + "勝" + l + "敗" + (p ? p + "分" : "");
    const roi = (sum, n) => { const v = (n + sum) / n; return '<span class="' + (v >= 1 ? "win" : "lose") + '">' + pct(v) + "</span>"; };
    const line = (name, a) => "<tr><td>" + name + "</td><td>" + a.n + "</td><td>" + rec(a.dw, a.dl, a.p) + "</td><td>" + roi(a.dp, a.n) + "</td><td>" + rec(a.dl, a.dw, a.p) + "</td><td>" + roi(a.bp, a.n) + "</td></tr>";
    const weeks = {};
    rows.forEach((x) => { (weeks[weekStart(x.slate)] = weeks[weekStart(x.slate)] || []).push(x); });
    return '<div class="sec-t">本ハンデの出し・バック 週ごと（入力した全試合）</div>' +
      '<div class="desc">推奨に関係なく、本ハンデを入れた試合を全部「出し」で買った場合と全部「バック」で買った場合。一部勝ち・一部負けは勝ち・負けに数え、回収率は勝ち10%控除で計算。週は日曜夜〜翌週日曜朝。</div>' +
      '<table class="tb"><tr><th>週</th><th>件数</th><th>出し</th><th>回収率</th><th>バック</th><th>回収率</th></tr>' +
      Object.keys(weeks).sort().reverse().map((w) => line(md(w) + "夜〜" + md(addDays(w, 7)) + "朝", agg(weeks[w]))).join("") +
      line("<b>合計</b>", agg(rows)) + "</table>";
  }

  // 1試合の行。本ハンデを入れた試合は、ハンデ・判定・結果をすべて本ハンデで表示する（推定ハンデは参考に小さく出すだけ）
  function recHTML(r) {
    const e = localEntry(r), hon = !!(e && e.k != null);
    const k = hon ? e.k : r.k_est, side = hon ? (e.side || r.fav) : r.fav;
    const rec = hon && e.rec ? e.rec : { side: r.side, stars: r.stars };
    const hc = '<span class="hc">&lt;' + JH.label(k) + "&gt;</span>";
    const line = esc(r.home) + (side === "h" ? hc : "") + '<span class="muted"> × </span>' + esc(r.away) + (side === "a" ? hc : "");
    const tag = rec.side === "pass" ? '<span class="muted">見送り</span>' : SIDE_JA[rec.side] + " " + "★" + rec.stars;
    let right = '<span class="muted">' + (r.status === "pending" ? "結果待ち" : r.status === "void" ? "中止/延期" : r.status === "unknown" ? "結果不明" : "") + "</span>";
    if (r.status === "final" && r.result) {
      const mg = side === "h" ? r.result.h - r.result.a : r.result.a - r.result.h;
      const d = JH.settle(k, mg), s = rec.side === "back" ? -d : d;
      const c = rec.side === "pass" ? "muted" : s > 1e-9 ? "win" : s < -1e-9 ? "lose" : "push";
      right = r.result.h + "-" + r.result.a + (r.ot ? '<span class="muted">' + (r.reg ? "(4Q終了時)" : "(延長込み)") + "</span>" : "") + '<br><span class="' + c + '">' + (rec.side === "pass" ? "出しなら" : "") + JH.settleText(s) + "</span>";
    }
    const note = hon ? "本ハンデで判定（推定は " + esc(r.fav === "h" ? r.home : r.away) + "&lt;" + JH.label(r.k_est) + "&gt;）" : "推定ハンデで判定（本ハンデの入力なし）";
    return '<div class="rrow"><div class="l">' + line + "<br>" + tag + '<br><span class="muted">' + note + '</span></div><div class="r">' + right + "</div></div>";
  }

  // ------------------------------------------------------------ 使い方
  function renderGuide() {
    const st = DATA ? DATA.settings : { strict_bump: 0, payout: 1.9 };
    const s = DATA ? DATA.status : {};
    $("#guideBody").innerHTML =
      "<h3>更新のタイミング</h3><p>毎日 <b>18時ごろ</b> に自動更新（締切20時50分の前）。その日の15時〜翌日15時に始まる試合（日本時間の翌朝に行われるNBAの試合）が対象です。結果の確認は15時半ごろと18時の2回で、オッズのクレジットは18時の1回分（1日1クレジット）しか使いません。</p>" +
      "<h3>推定ハンデ</h3><p>ブックメーカーのハンデ（スプレッド）と両側のオッズ（Pinnacle優先）から点差の確率を出し、出しとバックがちょうど五分になる日本式のラインを推定ハンデとしています" + (st.strict_bump ? "（そこに <b>" + st.strict_bump + "分</b> 上乗せ）" : "（上乗せなし）") + "。表記はサッカーと同じで、3半＝4点差以上で勝ち、5.3＝5点差勝ちで3割負け、5半5＝6点差勝ちで5割勝ちです。</p>" +
      "<h3>★評価（12/25〜 本ハンデと推定のズレで判定）</h3><p>本ハンデを入れると、推定ハンデとのズレから出し・逆の期待値（勝ちは10%控除）を計算し、プラスになった側に★を付けます。本ハンデを入れるまでは「本ハンデ待ち」です。各カードの「★3になる本ハンデ」が、★が付きはじめるラインです。</p><ul>" +
        "<li><b>★3</b>：期待値がプラス（逆はだいたい0.8点以上重い、出しは0.8点以上軽い）</li><li><b>★4</b>：期待値+4%以上（ズレ1.5点前後から）</li><li><b>★2</b>：あと少しで五分（見送り）</li><li><b>★1</b>：ズレが小さい（見送り）</li>" +
        "<li>ズレが2点以上は★3まで、<b>3点以上は見送り</b>。別の日のハンデを入れてしまったか、18時のあとに欠場が決まった可能性が高いためです。大きくズレたときは、日付と欠場情報を確かめてください</li></ul>" +
        "<p>★の付く試合は多くありません（12/2〜12/23の本ハンデ135試合のうち、★3以上は6試合で4勝2敗）。付かない日は見送りが基本です。</p>" +
      "<h3>逆条件をやめた理由</h3><p>12/20〜12/24は、本命側の4つの条件（10点以上・本命が好調・格下が不調・本命の連戦）の数で★を付けていました。2011〜26年の15シーズン17,540試合に当てはめると、2個以上でも逆は3024勝2981敗（回収率96%）、0個でも95%と差がなく、12月の好成績は偶然の偏りと考えられます。同じ試合でハンデだけをずらすと、逆は0.8点重いと回収率101%、1点重いと102%、出しは0.8点軽いと100%、1点軽いと102%になりました（どちらも延長込み）。4つの条件はカードの「データ・参考条件」に参考として残しています。</p>" +
      "<h3>結果の判定</h3><p>" + (otRule() ? "延長を含めた最終スコアで判定します（ESPNの公開データ）。点差の見積もりも延長込みで計算しています。" :
        "延長は含めず、4Q終了時点のスコアで判定します（ESPNの公開データのクォーターごとの得点から計算）。4Q終了時に同点なら点差0として精算します（例：本命&lt;10.0&gt;なら出しは全負け、&lt;0&gt;なら返金）。点差の見積もりも、4Q終了時の同点（試合の5〜6%）を入れて計算しています。") + "中止・延期は返金扱い。</p>" +
      "<h3>アプリとして使う（iPhone）</h3><p>Safariでこのページを開き、共有ボタン →「ホーム画面に追加」。以後はアイコンから全画面で開けます。収支の記録はアプリの中に保存されるので、記録は必ずアイコンから開いて行ってください。アイコンを削除すると記録も消えるので、収支タブの「ファイルに保存」でときどきバックアップを取ってください。サッカー予想ブックとは記録が別々です。</p>" +
      "<h3>収支の記録</h3><p>予想タブの各試合の「🧾 買った」から、ハンデ・出しの側・買い目（出し側/バック側）・金額を記録（金額は万円単位：1なら¥10,000、3なら¥30,000）。結果が出ると自動で精算します（勝ちは10%控除、一部勝ち・一部負け込み）。今週・前週・前々週（1週間＝日曜の夜〜翌週日曜の朝）と累計の収支・回収率、週ごとの表、日ごとの記録、累計の推移グラフを表示します。</p>" +
      "<h3>本ハンデの入れ方</h3><p>各カードの入力欄に「3半」「5」「5.3」「7半5」のように入れて「計算」。ハンデ表をまとめて貼る場合は「ハンデ表を貼り付け」へ。もう始まっている試合や、相手が違う試合（別の日の表）は警告が出ます。NBAは1日1チーム1試合なので「レイカーズ&lt;3半&gt;」のようにハンデを付けたチーム名だけでも反映できます（相手の名前はあってもなくてもOK）。</p>" +
      "<h3>まとめ（note用）</h3><p>まとめタブで、載せたい試合に「出し・バック・見送り」をタップ。チェックした試合だけが試合開始順の文章になります。「まとめてコピー」でnoteに貼り付け、「▼▼▼ ここから有料 ▼▼▼」の位置に有料ラインを引いてください。</p>" +
      "<h3>お気に入り</h3><p>各試合の右上の「♡」で、お気に入りタブにその試合だけが集まります。</p>" +
      "<h3>期待値について</h3><p>カード内の「期待値」は、勝ち分から10%控除（払戻 <b>" + st.payout + "倍</b>）として計算しています（★はこの期待値で付けています）。</p>" +
      "<h3>データの取得状況（今回の更新）</h3><p>オッズ：" + esc(s.odds || "-") + (s.odds_remaining ? "（今月の残り " + esc(s.odds_remaining) + " クレジット。サッカー予想ブックと共通）" : "") +
      "<br>日程・結果：" + esc(s.espn || "-") + "<br>順位表：" + esc(s.standings || "-") + "<br>欠場者：" + esc(s.injuries || "-") + "<br>選手成績（主力の判定）：" + esc(s.players || "-") + "</p>" +
      "<h3>注意</h3><p>直前の欠場発表（試合開始30分前ごろ）や主力の休養はオッズが動いてから反映されます。気になる試合はカードの「コピー」からClaudeに深掘りを頼むと確実です。</p>";
  }

  // ------------------------------------------------------------ 起動
  function renderMeta() {
    $("#slate").textContent = DATA.slate_label;
    $("#meta").textContent = "更新 " + DATA.generated_jst + "・次回 18時ごろ";
    const s = DATA.status, warn = [];
    if (s.odds && s.odds.indexOf("エラー") >= 0) warn.push("オッズの取得でエラーが出ています（" + s.odds + "）");
    if (s.espn && s.espn.indexOf("取得できず") >= 0) warn.push("日程・結果データ（ESPN）を取得できませんでした。休養日数・直近の成績が出ていません");
    if (s.standings && s.standings.indexOf("取得できず") >= 0) warn.push("順位表を取得できませんでした。参考条件（本命の好調）が一部出ていません");
    if (!DATA.matches.length && s.warnings && s.warnings.length) warn.push("取得エラー：" + s.warnings.slice(0, 3).join(" / "));
    $("#notice").innerHTML = warn.map((w) => '<div class="notice">' + esc(w) + "</div>").join("");
  }

  function bind() {
    document.querySelectorAll("nav.tabs button").forEach((b) => b.addEventListener("click", () => {
      document.querySelectorAll("nav.tabs button").forEach((x) => x.classList.toggle("on", x === b));
      document.querySelectorAll(".panel").forEach((p) => p.classList.toggle("on", p.id === b.dataset.tab));
      if (b.dataset.tab === "review") renderReview();
      if (b.dataset.tab === "money") renderMoney();
      if (b.dataset.tab === "fav") renderFav();
      if (b.dataset.tab === "note") renderNote();
      window.scrollTo(0, 0);
    }));
    $("#onlyRec").addEventListener("change", renderList);
    $("#sort").addEventListener("change", renderList);
    $("#pasteBtn").addEventListener("click", () => $("#paste").classList.toggle("on"));
    $("#pasteApply").addEventListener("click", applyPaste);
    $("#pasteClear").addEventListener("click", () => {
      DATA.matches.forEach((m) => LS.del(hhKey(m.id)));
      $("#pasteRes").textContent = "本ハンデを消しました"; renderList();
    });
    $("#reviewBody").addEventListener("click", (e) => { const c = e.target.closest(".chip"); if (!c) return; reviewDays = +c.dataset.days; renderReview(); });
    $("#reviewBody").addEventListener("change", (e) => { if (e.target.id === "reviewAll") { reviewAll = e.target.checked; renderReview(); } });
    const doCalc = (card) => {
      const m = DATA.matches.find((x) => x.id === card.dataset.id);
      const inp = card.querySelector('[data-act="hh"]'), sel = card.querySelector('[data-act="side"]');
      const k = JH.parse(inp.value);
      if (k == null) { if (inp.value.trim()) toast("ハンデが読めません（" + HC_EX + "）"); return; }
      if (started(m) && !confirm("この試合はもう始まっています（" + m.kickoff_jst + "）。別の日のハンデではありませんか？\n\nそれでも入れますか？")) { rerenderCard(m.id); return; }
      saveHH(m, k, sel.value); rerenderCard(m.id);
    };
    const onClick = (e) => {
      const b = e.target.closest("[data-act]"); if (!b) return;
      if (b.dataset.act === "fav-clear") {
        if (!confirm("お気に入りをすべて外しますか？")) return;
        DATA.matches.forEach((x) => LS.del(favKey(x.id))); renderFav(); renderList(); return;
      }
      const card = b.closest(".card"); if (!card) return;
      const m = DATA.matches.find((x) => x.id === card.dataset.id);
      const act = b.dataset.act;
      if (act === "fav") {
        if (isFav(m.id)) LS.del(favKey(m.id)); else LS.set(favKey(m.id), 1);
        rerenderCard(m.id);
        if ($("#fav").classList.contains("on")) renderFav();
        toast(isFav(m.id) ? "お気に入りに追加しました" : "お気に入りから外しました");
      }
      else if (act === "calc") doCalc(card);
      else if (act === "clear") { LS.del(hhKey(m.id)); rerenderCard(m.id); }
      else if (act === "copy") copy(copyText(m));
      else if (act === "bet-open") { openBet.add(m.id); rerenderCard(m.id); }
      else if (act === "bet-cancel") { openBet.delete(m.id); rerenderCard(m.id); }
      else if (act === "bet-unit") { card.querySelector('[data-f="stake"]').value = b.dataset.n; }
      else if (act === "bet-save") { if (saveBetFromCard(card, m)) { openBet.delete(m.id); rerenderCard(m.id); } }
      else if (act === "bet-del") {
        if (!confirm("この試合の購入記録を取り消しますか？")) return;
        const bets = loadBets(); delete bets[m.id]; saveBets(bets); openBet.delete(m.id); rerenderCard(m.id);
      }
    };
    const onKey = (e) => { if (e.key === "Enter" && e.target.dataset.act === "hh") { e.preventDefault(); doCalc(e.target.closest(".card")); } };
    const onChange = (e) => {
      if (e.target.dataset.act === "side") { const card = e.target.closest(".card"); if (card.querySelector('[data-act="hh"]').value.trim()) doCalc(card); }
    };
    ["#list", "#fav"].forEach((sel) => {
      const el = $(sel);
      el.addEventListener("click", onClick); el.addEventListener("keydown", onKey); el.addEventListener("change", onChange);
    });
  }

  function load() {
    const t = "?t=" + Date.now();
    Promise.all([
      fetch("data/latest.json" + t).then((r) => r.json()),
      fetch("data/history.json" + t).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([d, h]) => {
      DATA = d; HIST = h;
      HIST_BY_ID = {};
      ((h && h.records) || []).forEach((r) => { HIST_BY_ID[r.id] = r; });
      upgradeRecs(); renderMeta(); renderList(); renderGuide();
    }).catch(() => {
      $("#meta").textContent = "データがまだありません（初回の自動更新を待つか、Actions から手動で実行してください）";
      fetch("data/history.json" + t).then((r) => (r.ok ? r.json() : null)).then((h) => {
        HIST = h; HIST_BY_ID = {};
        ((h && h.records) || []).forEach((r) => { HIST_BY_ID[r.id] = r; });
      }).catch(() => {});
      renderGuide();
    });
  }
  bind();
  bindMoney();
  bindNote();
  load();
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }
})();
