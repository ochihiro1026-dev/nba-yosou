"""Python と JavaScript（サイト）の計算が一致するか確認する。"""
import json, os, subprocess, sys, random
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))
import analysis as an, jp_handicap as jh
from config import BACK_HEAVY
d = json.load(open(os.path.join(os.path.dirname(__file__), "..", "docs", "data", "latest.json")))
random.seed(1)
cases = []
for m in d["matches"]:
    e = m["line"]["est"]
    for k in sorted({e, e + 15, e + 30, e + 45, max(0, e - 20), random.randint(0, 400), 200, 199}):
        for actual in (False, True):
            ctx = dict(m["ctx"]); ctx["fav_b2b"] = random.random() < 0.4; ctx["dog_strong"] = random.random() < 0.5
            ctx["back_ng"] = random.choice([0, 0, 1]); ctx["info_low"] = random.random() < 0.2; ctx["c"] = random.randint(0, 5)
            r = an.rate(m["margin"], k, ctx, actual, 1.90)
            cases.append({"dist": m["margin"], "k": k, "ctx": ctx, "actual": actual,
                          "py": {"side": r["side"], "stars": r["stars"], "ds": r["dashi_stars"], "bs": r["back_stars"], "reasons": r["reasons"],
                                 "we": round(r["dashi"]["win_equiv"], 6), "get": round(r["dashi"]["get"], 6), "label": jh.label(k)}})
js = r"""
const JH = require('./docs/js/handicap.js'); const cases = JSON.parse(require('fs').readFileSync(0,'utf8'));
const BH = +process.argv[1];
let bad = 0;
for (const c of cases) { const r = JH.rate(c.dist, c.k, c.ctx, c.actual, 1.90, BH);
  const js = {side:r.side, stars:r.stars, ds:r.dashi_stars, bs:r.back_stars, reasons:r.reasons, we:+r.dashi.win_equiv.toFixed(6), get:+r.dashi.get.toFixed(6), label: JH.label(c.k)};
  for (const key of Object.keys(js)) { if (JSON.stringify(js[key]) !== JSON.stringify(c.py[key]) && !(typeof js[key]==='number' && Math.abs(js[key]-c.py[key])<1e-4)) { bad++; if (bad<5) console.log('MISMATCH', key, JSON.stringify(js[key]), JSON.stringify(c.py[key])); } }
  if (JH.parse(JH.label(c.k)) !== c.k) bad++;
}
const sides = {}; cases.forEach((c) => { sides[c.py.side] = (sides[c.py.side] || 0) + 1; });
console.log(cases.length + ' cases ' + JSON.stringify(sides) + ', mismatches: ' + bad); process.exit(bad ? 1 : 0);
"""
p = subprocess.run(["node", "-e", js, str(BACK_HEAVY)], input=json.dumps(cases), capture_output=True, text=True, cwd=os.path.join(os.path.dirname(__file__), ".."))
print(p.stdout.strip(), p.stderr.strip())
sys.exit(p.returncode)
