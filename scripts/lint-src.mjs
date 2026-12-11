// ビルド前の検査：自分で書く文（テンプレート）に、未成年を連想させる語を使わない
// 作品名・ジャンル名は FANZA の表記のまま出す（データなのでここでは見ない）
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { MINOR_NG } from './lib/minor.mjs';

export { MINOR_NG };
// 「18歳未満」のお断りは必要な文なので数えない
const ALLOW = ['18歳未満'];
const files = (dir) => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? files(path) : /\.(astro|ts|mjs|json)$/.test(name) ? [path] : [];
});
let bad = 0;
for (const file of files('src')) {
  let text = readFileSync(file, 'utf8');
  for (const word of ALLOW) text = text.replaceAll(word, '');
  // コメントは除く
  text = text.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const word of MINOR_NG) if (text.includes(word)) { console.error(`${file}: 使わない語「${word}」`); bad++; }
}
if (bad) process.exit(1);
console.log('lint-src: OK');
