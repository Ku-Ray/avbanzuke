// サイトマップ：dist の全ページ（noindex・404 を除く）。全ページで「canonical が自分自身」を確かめ、1件でも違えば止める
// 作品の lastmod＝順位が最後に変わった日（最新の記録の日に番付の中にいれば その日）。週間番付は発表日。入口は最新の記録の日
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { htmlFiles, pathOf } from './lib/walk.mjs';

const HOST = 'https://avbanzuke.com';
const model = JSON.parse(readFileSync('.cache/model.json', 'utf8'));
const lastmodOfWork = new Map();
for (const [cid, slug] of Object.entries(model.slugs)) {
  const series = model.stats[cid].series;
  // 総合順位が最後に動いた日（記録の中で）
  let last = model.pages[cid];
  for (let i = 1; i < series.length; i += 1) if (series[i].pos !== series[i - 1].pos) last = series[i].day > last ? series[i].day : last;
  lastmodOfWork.set(`/v/${slug}`, last);
}
const groups = { top: [], works: [], joyu: [], weekly: [] };
const errors = [];
for (const file of htmlFiles('dist')) {
  const path = pathOf(file);
  if (path === '/404') continue;
  const html = readFileSync(file, 'utf8');
  if (/<meta name="robots" content="noindex/.test(html)) continue;
  const canonical = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
  const expect = `${HOST}${path}`;
  if (canonical !== expect) { errors.push(`${path} canonical=${canonical}`); continue; }
  if (path.startsWith('/v/')) groups.works.push({ loc: expect, lastmod: lastmodOfWork.get(path) });
  else if (path.startsWith('/joyu/')) groups.joyu.push({ loc: expect, lastmod: model.latestDay });
  else if (path.startsWith('/weekly/')) groups.weekly.push({ loc: expect, lastmod: model.weekly[path.split('/')[2]]?.published });
  else groups.top.push({ loc: expect, lastmod: /^\/(about|privacy|contact|method)$/.test(path) ? undefined : model.latestDay });
}
for (const old of readdirSync('dist').filter((name) => /^sitemap.*\.xml$/.test(name))) rmSync(`dist/${old}`);
const files = [];
for (const [name, urls] of Object.entries(groups)) {
  if (!urls.length) continue;
  urls.sort((a, b) => (b.lastmod ?? '').localeCompare(a.lastmod ?? '') || a.loc.localeCompare(b.loc));
  const file = `sitemap-${name}.xml`;
  writeFileSync(`dist/${file}`, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((url) => `<url><loc>${url.loc}</loc>${url.lastmod ? `<lastmod>${url.lastmod}</lastmod>` : ''}</url>`).join('\n')}\n</urlset>\n`);
  files.push(file);
}
writeFileSync('dist/sitemap-index.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${files.map((file) => `<sitemap><loc>${HOST}/${file}</loc></sitemap>`).join('\n')}\n</sitemapindex>\n`);
writeFileSync('dist/robots.txt', `User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${HOST}/sitemap-index.xml\n`);
for (const error of errors.slice(0, 20)) console.error(`sitemap: ${error}`);
if (errors.length) { console.error(`sitemap: canonical の外れ ${errors.length}件`); process.exit(1); }
// 12-12〜 作品の一部は noindex（記録が浅い作品）。サイトマップの作品＋noindex の作品＝台帳の作品数
const noindexWorks = htmlFiles('dist').filter((f) => pathOf(f).startsWith('/v/') && /<meta name="robots" content="noindex/.test(readFileSync(f, 'utf8'))).length;
if (groups.works.length + noindexWorks !== Object.keys(model.works).length || groups.works.length === 0) { console.error(`sitemap: 作品 ${groups.works.length}＋noindex ${noindexWorks} ≠ 台帳 ${Object.keys(model.works).length}`); process.exit(1); }
console.log(`sitemap: ${Object.entries(groups).map(([name, urls]) => `${name} ${urls.length}`).join('・')}`);
