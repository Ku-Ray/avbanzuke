// 独自性の検査（12-12 部門会議）：作品ページの「自前の事実」の数と、ページどうしの近さ
//  ・自前の事実＝「番付の成績」の節（成績の箱・部門ごとの表・毎日の順位・比べた記録・グラフの注）と「価格の記録」の節に出る数字の種類
//  ・近さ＝API の文字（作品名・女優名など）を除いた本文の 4文字の重なり（Jaccard）。抜き取り 3,000組
//  下限（MIN_FACTS）未満のページ・近すぎる組（MAX_SIM 超）が1つでもあれば止める
import { readFileSync, writeFileSync } from 'node:fs';
import { htmlFiles, pathOf } from './lib/walk.mjs';

const MIN_FACTS = Number(process.env.MIN_FACTS ?? 20);
const MAX_SIM = Number(process.env.MAX_SIM ?? 0.85);
const model = JSON.parse(readFileSync('.cache/model.json', 'utf8'));
const api = new Set();
for (const w of Object.values(model.works)) {
  api.add(w.title);
  for (const k of ['actresses', 'genres', 'directors']) for (const r of w[k] ?? []) api.add(r.name);
  for (const k of ['maker', 'label', 'series']) if (w[k]?.name) api.add(w[k].name);
}
const apiList = [...api].filter((t) => t && t.length >= 2).sort((a, b) => b.length - a.length);
const strip = (html) => html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/g, ' ').replace(/\s+/g, ' ');
const pages = [];
for (const file of htmlFiles('dist').filter((f) => pathOf(f).startsWith('/v/'))) {
  const html = readFileSync(file, 'utf8');
  const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
  const from = main.indexOf('番付の成績');
  const to = main.indexOf('<section', main.indexOf('価格の記録') > 0 ? main.indexOf('価格の記録') + 10 : from + 10);
  const own = strip(main.slice(from, to > from ? to : undefined));
  const facts = new Set(own.match(/\d[\d,]*\s*(?:位|日|作品|円|%|週)?/g) ?? []);
  let body = strip(main);
  for (const t of apiList) if (body.includes(t)) body = body.split(t).join(' ');
  const grams = new Set();
  for (let i = 0; i + 4 <= body.length; i += 1) grams.add(body.slice(i, i + 4));
  pages.push({ path: pathOf(file), facts: facts.size, grams });
}
// 12-17 Ray OK：自前の数字が INDEX_FACTS 種類未満の作品は検索に出さない（noindex に替える。sitemap.mjs はこの後に動く）。index_keep.json の作品は外さない
const INDEX_FACTS = Number(process.env.INDEX_FACTS ?? 40);
const keep = new Set(JSON.parse(readFileSync('src/index_keep.json', 'utf8')));
const demoted = [];
for (const file of htmlFiles('dist').filter((f) => pathOf(f).startsWith('/v/'))) {
  const path = pathOf(file);
  if (keep.has(path.slice(3)) || pages.find((p) => p.path === path).facts >= INDEX_FACTS) continue;
  const html = readFileSync(file, 'utf8');
  if (/<meta name="robots" content="noindex/.test(html)) continue;
  const next = html.replace(/<link rel="canonical" href="[^"]*"\s*\/?>/, '<meta name="robots" content="noindex, follow">');
  if (next === html) { console.error(`originality: noindex に替えられない ${path}`); process.exit(1); }
  writeFileSync(file, next);
  demoted.push(path);
}
console.log(`originality: 自前の数字が${INDEX_FACTS}未満で検索に出さない作品 ${demoted.length}`);
const sorted = pages.map((p) => p.facts).sort((a, b) => a - b);
const q = (r) => sorted[Math.floor((sorted.length - 1) * r)];
let maxSim = 0, maxPair = '';
let seed = 1;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const sims = [];
for (let i = 0; i < 3000 && pages.length > 1; i += 1) {
  const a = pages[Math.floor(rand() * pages.length)], b = pages[Math.floor(rand() * pages.length)];
  if (a === b) continue;
  let inter = 0;
  for (const g of a.grams) if (b.grams.has(g)) inter += 1;
  const sim = inter / (a.grams.size + b.grams.size - inter);
  sims.push(sim);
  if (sim > maxSim) { maxSim = sim; maxPair = `${a.path} × ${b.path}`; }
}
sims.sort((a, b) => a - b);
const thin = pages.filter((p) => p.facts < MIN_FACTS);
console.log(`originality: 作品 ${pages.length}・自前の事実 最少${sorted[0]}／下位10% ${q(0.1)}／中央 ${q(0.5)}・近さ 中央 ${sims[Math.floor(sims.length / 2)]?.toFixed(2)}／最大 ${maxSim.toFixed(2)}（${maxPair}）`);
if (thin.length) console.error(`originality: 自前の事実が${MIN_FACTS}未満 ${thin.length}ページ（例 ${thin.slice(0, 5).map((p) => `${p.path}=${p.facts}`).join('・')}）`);
if (maxSim > MAX_SIM) console.error(`originality: 近すぎる組 ${maxSim.toFixed(2)} > ${MAX_SIM}`);
// 女優ページ：「まとめ」から最後の注までの自前の数字の種類
const MIN_JOYU = Number(process.env.MIN_JOYU ?? 18);
const joyu = htmlFiles('dist').filter((f) => pathOf(f).startsWith('/joyu/')).map((file) => {
  const html = readFileSync(file, 'utf8');
  const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
  const own = strip(main.replace(/<td class="rt-work"[\s\S]*?<\/td>/g, ' '));
  return { path: pathOf(file), facts: new Set(own.match(/\d[\d,]*\s*(?:位|日|作品|人|%)/g) ?? []).size };
});
const jf = joyu.map((p) => p.facts).sort((a, b) => a - b);
const thinJ = joyu.filter((p) => p.facts < MIN_JOYU);
console.log(`originality: 女優 ${joyu.length}・自前の事実 最少${jf[0]}／中央 ${jf[Math.floor(jf.length / 2)]}`);
if (thinJ.length) console.error(`originality: 女優ページの自前の事実が${MIN_JOYU}未満 ${thinJ.length}ページ（例 ${thinJ.slice(0, 5).map((p) => `${p.path}=${p.facts}`).join('・')}）`);
// 12-15 部門会議（独自性）：順位表のページ（/banzuke/・/weekly/・/monthly/）どうしの「並びの近さ」
//  ＝A の上位30作品のうち、B でも順位が±2以内にある割合。index のページどうしで MAX_ORDER を超えたら止める（記録の浅い月間番付が毎日の番付の写しにならないように）
const MAX_ORDER = Number(process.env.MAX_ORDER ?? 0.35);
const lists = htmlFiles('dist').filter((f) => /^\/(banzuke|weekly|monthly)\//.test(pathOf(f))).map((file) => {
  const html = readFileSync(file, 'utf8');
  const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
  const seen = [];
  for (const m of main.matchAll(/href="\/v\/([^"]+)"/g)) if (!seen.includes(m[1])) seen.push(m[1]);
  return { path: pathOf(file), file, noindex: /<meta name="robots" content="noindex/.test(html), top: seen.slice(0, 30) };
}).filter((p) => p.top.length >= 20);
let maxOrder = 0, orderPair = '';
const tooClose = [];
for (let i = 0; i < lists.length; i += 1) for (let j = i + 1; j < lists.length; j += 1) {
  const a = lists[i], b = lists[j];
  const near = a.top.filter((x, r) => { const s2 = b.top.indexOf(x); return s2 >= 0 && Math.abs(s2 - r) <= 2; }).length / a.top.length;
  if (a.noindex || b.noindex) continue;
  if (near > maxOrder) { maxOrder = near; orderPair = `${a.path} × ${b.path}`; }
  if (near <= MAX_ORDER) continue;
  // 12-30：月間番付が週間・毎日の番付と近すぎる日は、その月間番付だけ検索に出さない（毎日の更新は止めない）。月間どうし・月間以外どうしは今まで通り止める
  const monthly = [a, b].filter((p) => p.path.startsWith('/monthly/'));
  if (monthly.length === 1) {
    const page = monthly[0];
    const html = readFileSync(page.file, 'utf8');
    const next = html.replace(/<link rel="canonical" href="[^"]*"\s*\/?>/, '<meta name="robots" content="noindex, follow">');
    if (next === html) { console.error(`originality: noindex に替えられない ${page.path}`); process.exit(1); }
    writeFileSync(page.file, next);
    page.noindex = true;
    console.log(`originality: 並びが近いので検索に出さない ${page.path}（${a.path} × ${b.path}=${near.toFixed(2)}）`);
    continue;
  }
  tooClose.push(`${a.path} × ${b.path}=${near.toFixed(2)}`);
}
console.log(`originality: 順位表 ${lists.length}（index ${lists.filter((p) => !p.noindex).length}）・並びの近さ 最大 ${maxOrder.toFixed(2)}（${orderPair}）`);
if (tooClose.length) console.error(`originality: 並びが近すぎる順位表（index どうし）${tooClose.length}組（例 ${tooClose.slice(0, 5).join('・')}）`);
if (thin.length || maxSim > MAX_SIM || thinJ.length || tooClose.length) process.exit(1);
