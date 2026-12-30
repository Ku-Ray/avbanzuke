// ビルド結果の検査（全ページ）。1件でも外れたら止める
//  ・フッター：PR表記・18歳未満のお断り・FANZA Webサービスのクレジット・非公式の一文
//  ・画像は DMM の画像サーバー（pics.dmm.co.jp・awsimgsrc.dmm.co.jp/pics_dig/）だけ＋自分のロゴ /logo.png（12-12 Ray が作った画像）
//  ・外へのリンクは FANZA（サイト用 ID があれば al.fanza.co.jp だけ・無ければ FANZA の作品ページ）と DMM のクレジットだけ
//  ・af_id は「無し」か「src/site.json の ID」だけ（AV大全の ID・API 用の ID は止める）
//  ・サンプル動画の埋め込み先は DMM・iframe を最初から入れない
//  ・自分で書く文に未成年を連想させる語を使わない（作品名・ジャンル名は FANZA の表記なので除いて見る）
import { readFileSync } from 'node:fs';
import { htmlFiles } from './lib/walk.mjs';
import { MINOR_NG } from './lib/minor.mjs';
import { codeOf } from './lib/code.mjs';

const DIST = process.argv[2] ?? 'dist';
const { affiliateId } = JSON.parse(readFileSync(new URL('../src/site.json', import.meta.url), 'utf8'));
const model = JSON.parse(readFileSync('.cache/model.json', 'utf8'));
// API のデータ（作品名・ジャンル・メーカー・レーベル・女優名）は FANZA の表記なので、自分の文の検査からは外す
const apiTexts = new Set();
for (const work of [...Object.values(model.works), ...Object.values(model.latestWorks)]) {
  apiTexts.add(work.title);
  apiTexts.add(codeOf(work.cid));
  apiTexts.add(model.slugs[work.cid] ?? '');
  for (const key of ['genres', 'actresses', 'directors']) for (const ref of work[key] ?? []) apiTexts.add(ref.name);
  for (const key of ['maker', 'label', 'series']) if (work[key]?.name) apiTexts.add(work[key].name);
}
const apiList = [...apiTexts].filter((text) => text && text.length >= 2).sort((a, b) => b.length - a.length);
const PLAIN_HOSTS = new Set(['video.dmm.co.jp', 'www.dmm.co.jp']);
// go.septaent.com＝ライブ配信の広告枠（提携先）。作品・女優の情報は渡さない
const ALLOWED_LINK_HOSTS = new Set(['al.fanza.co.jp', 'affiliate.dmm.com', 'go.septaent.com', ...(affiliateId ? [] : PLAIN_HOSTS)]);
let failed = 0;
let checked = 0;
for (const file of htmlFiles(DIST)) {
  const html = readFileSync(file, 'utf8');
  const errors = [];
  checked += 1;
  if (!html.includes('PR｜当サイトはアフィリエイト広告を利用しています')) errors.push('PR表記がない');
  if (!html.includes('18歳未満のかたはご利用いただけません')) errors.push('18歳未満のお断りの一文がない');
  if (!html.includes('Powered by FANZA Webサービス')) errors.push('FANZA Webサービスのクレジットがない');
  if (!html.includes('FANZA（DMM）とは関係ありません')) errors.push('非公式の一文がない');
  // ページの中のアフィリエイト ID は site.json の ID だけ（ほかのサイトの ID・API 用の ID を止める）
  for (const [, id] of html.replace(/&amp;/g, '&').matchAll(/(?:af_id|affi_id)=([A-Za-z0-9_-]+)/g)) if (id !== affiliateId) errors.push(`site.json に無い ID がページに出ている：${id}`);
  for (const [, src] of html.matchAll(/<img[^>]+src="([^"]+)"/g)) {
    if (src !== '/logo.png' && !src.startsWith('https://pics.dmm.co.jp/') && !src.startsWith('https://awsimgsrc.dmm.co.jp/pics_dig/')) errors.push(`許可外の画像：${src.slice(0, 80)}`);
  }
  for (const [, content] of html.matchAll(/<meta property="og:image" content="([^"]+)"/g)) if (!content.startsWith('https://pics.dmm.co.jp/')) errors.push(`許可外の og:image：${content.slice(0, 80)}`);
  for (const [tag, href] of html.matchAll(/<a\b[^>]*?\bhref="(https?:\/\/[^"]+)"[^>]*>/g)) {
    let url;
    try { url = new URL(href.replace(/&amp;/g, '&')); } catch { errors.push(`壊れたリンク：${href.slice(0, 60)}`); continue; }
    if (!ALLOWED_LINK_HOSTS.has(url.hostname)) errors.push(`許可外の外部リンク：${href.slice(0, 80)}`);
    const id = url.searchParams.get('af_id');
    if (url.hostname === 'al.fanza.co.jp' && id !== affiliateId) errors.push(`広告リンクの ID が site.json と違う：${id}`);
    if (!affiliateId && id) errors.push(`サイト登録の前なのに af_id が付いている：${id}`);
    if (url.hostname !== 'affiliate.dmm.com' && !/rel="sponsored nofollow noopener"/.test(tag)) errors.push('広告リンクの rel がない');
  }
  for (const [, src] of html.matchAll(/data-src="([^"]+)"/g)) {
    const url = new URL(src.replace(/&amp;/g, '&'));
    if (!/(^|\.)dmm\.co\.jp$/.test(url.hostname)) errors.push(`サンプル動画の埋め込み先が DMM でない：${src.slice(0, 60)}`);
    const id = src.match(/affi_id=([^/&"]+)/)?.[1];
    if (id ? id !== affiliateId : false) errors.push(`サンプル動画の ID が site.json と違う：${id}`);
  }
  if (/<iframe/i.test(html)) errors.push('iframe が最初から入っている（サンプル動画はクリックで読み込む）');
  // 自分で書く文（タグ・スクリプト・API の文字を除いた残り）
  let text = html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  for (const api of apiList) if (text.includes(api)) text = text.split(api).join(' ');
  text = text.replace(/18歳未満/g, '');
  for (const word of MINOR_NG) if (text.includes(word)) errors.push(`自分の文に使わない語「${word}」`);
  for (const error of errors) console.error(`${file}: ${error}`);
  if (errors.length) failed += 1;
  if (failed > 50) break;
}
if (failed) { console.error(`lint-dist: ${failed}ページで外れ`); process.exit(1); }
console.log(`lint-dist: OK（${checked.toLocaleString()}ページ・af_id ${affiliateId || 'なし（サイト登録の前）'}）`);
