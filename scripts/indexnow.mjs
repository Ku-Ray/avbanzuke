// IndexNow：前日からの変更（サイトマップの lastmod）と入口のページを Bing などに知らせる。公開の後に流す
// 鍵は公開してよいもの（public/鍵.txt に同じ値）
import { readFileSync, readdirSync } from 'node:fs';

const KEY = '88d2971e819d173fd14f46f03d469f8f';
const HOST = 'avbanzuke.com';
const DIST = process.argv[2] ?? 'dist';
const all = process.argv.includes('--all');
const since = new Date(Date.now() + 9 * 3_600_000 - 2 * 86_400_000).toISOString().slice(0, 10);
const urls = new Set(['/', '/banzuke/sogo', '/banzuke/yoyaku', '/banzuke/shinsaku', '/banzuke/kikaku', '/banzuke/vr', '/weekly'].map((path) => `https://${HOST}${path}`));
for (const file of readdirSync(DIST).filter((name) => /^sitemap-.+\.xml$/.test(name) && name !== 'sitemap-index.xml')) {
  for (const [, loc, lastmod] of readFileSync(`${DIST}/${file}`, 'utf8').matchAll(/<loc>([^<]+)<\/loc>(?:<lastmod>([^<]+)<\/lastmod>)?/g)) {
    if (all || (lastmod && lastmod.slice(0, 10) >= since)) urls.add(loc);
  }
}
const list = [...urls].slice(0, 10_000);
const res = await fetch('https://api.indexnow.org/indexnow', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ host: HOST, key: KEY, keyLocation: `https://${HOST}/${KEY}.txt`, urlList: list }),
});
console.log(`IndexNow: ${list.length.toLocaleString()}件 → ${res.status}`);
if (res.status >= 400) process.exitCode = 1;
