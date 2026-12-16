// ビルド結果の中身の検査（作品ページ）。1件でも外れたら止める
//  ・作品ページ（/v/）は台帳の作品と同じ数・成績の記録が無い作品ページは0
//  ・サイト内のリンク（/v/・/joyu/・/banzuke/・/weekly/）の行き先が dist にある
import { existsSync, readFileSync } from 'node:fs';
import { htmlFiles, pathOf } from './lib/walk.mjs';

const model = JSON.parse(readFileSync('.cache/model.json', 'utf8'));
const errors = [];
const files = htmlFiles('dist');
const paths = new Set(files.map((file) => pathOf(file)));
const workPages = files.filter((file) => pathOf(file).startsWith('/v/'));
const cids = Object.keys(model.works);
if (workPages.length !== cids.length) errors.push(`作品ページ ${workPages.length} ≠ 台帳の作品 ${cids.length}`);
for (const cid of cids) {
  const depts = Object.values(model.stats[cid]?.depts ?? {});
  if (!depts.some((d) => d.first || d.weeks)) errors.push(`成績の記録が無い作品：${cid}`);
}
for (const file of workPages) {
  const html = readFileSync(file, 'utf8');
  if (!html.includes('番付の成績')) errors.push(`${pathOf(file)}: 成績の箱が無い`);
  if (!html.includes('<svg class="chart chart--pc"')) errors.push(`${pathOf(file)}: 順位のグラフが無い`);
}
let links = 0;
for (const file of files) {
  const html = readFileSync(file, 'utf8');
  for (const [, href] of html.matchAll(/href="(\/(?:v|joyu|banzuke|weekly)\/[^"#?]*)"/g)) {
    links += 1;
    if (!paths.has(href)) errors.push(`${pathOf(file)}: 行き先の無い内部リンク ${href}`);
  }
}
for (const error of errors.slice(0, 30)) console.error(`check: ${error}`);
if (errors.length) { console.error(`check: ${errors.length}件の外れ`); process.exit(1); }
console.log(`check: OK（作品ページ ${workPages.length}・内部リンク ${links.toLocaleString()}本）`);
void existsSync;
