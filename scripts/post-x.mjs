// X への定時の投稿（自作の画像1枚＋文）。元＝本番の /cards/index.json（毎朝 scripts/cards.py が作る）
// 使い方：node scripts/post-x.mjs noon|evening|night [--dry]
//   noon（12:10）＝今日の番付 上位10。月曜は女優番付の表（その週の発表があったときだけ）
//   evening（18:10）＝番付ニュースの1本目（総合1位・連続1位・初の番付入り・自己最高位のときだけ）。月曜は今日の番付 上位10
//   night（火〜金 21:00）＝女優の番付カード（印のあるものを順位の順に、火=1人目・水=2人目…）
// 同じものを2回出さないための決まり：その日の記録（day が今日）のものだけ出す・番付表は前の日曜で終わった週のものだけ
// 鍵（環境変数）：X_API_KEY / X_API_SECRET / X_ACCESS_TOKEN / X_ACCESS_SECRET。無いときは出す内容を表示するだけ
// 返信・引用・メンション・いいねはしない（元の投稿だけ）
import { createHmac, randomBytes } from 'node:crypto';

const ORIGIN = 'https://avbanzuke.com';
const slot = process.argv[2];
const keys = ['X_API_KEY', 'X_API_SECRET', 'X_ACCESS_TOKEN', 'X_ACCESS_SECRET'].map((k) => process.env[k] ?? '');
const dry = process.argv.includes('--dry') || keys.some((k) => !k);

const jst = new Date(Date.now() + 9 * 3600 * 1000);
const today = jst.toISOString().slice(0, 10);
const dow = jst.getUTCDay(); // 0=日 1=月 …

// ISO の週（月曜はじまり）。番付表は「きのう（日曜）で終わった週」のものだけ出す
const isoWeek = (d) => {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const week = Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7);
  return `${t.getUTCFullYear()}-w${String(week).padStart(2, '0')}`;
};
const lastWeek = isoWeek(new Date(jst.getTime() - 86400000));

// X の字数：全角は2・半角は1・URL は23。上限280
const weight = (text) => {
  let n = 0;
  const rest = text.replace(/https?:\/\/\S+/g, () => { n += 23; return ''; });
  for (const ch of rest) n += ch.codePointAt(0) < 0x1100 ? 1 : 2;
  return n;
};
const trim = (text) => {
  const lines = text.split('\n');
  while (weight(lines.join('\n')) > 280 && lines.length > 1) {
    const at = lines.findLastIndex((l) => l && !/^https?:/.test(l));
    if (at <= 0) break;
    lines.splice(at, 1);
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
};

const pick = (items) => {
  const daily = items.find((i) => i.type === 'daily' && i.day === today);
  const strong = /^【(総合1位|\d+日連続1位|初の番付入り|自己最高位)】/;
  const news = items.find((i) => i.type === 'news' && i.day === today && i.order === 1 && strong.test(i.text));
  const table = items.find((i) => i.type === 'table' && i.week === lastWeek);
  if (slot === 'noon') return dow === 1 && table ? table : daily;
  if (slot === 'evening') return dow === 1 && table ? daily : news;
  if (slot === 'night') {
    if (dow < 2 || dow > 5) return undefined;
    return items.filter((i) => i.type === 'joyu' && i.good && i.week === lastWeek)[dow - 2];
  }
  throw new Error('noon / evening / night のどれかを指定');
};

// OAuth 1.0a（HMAC-SHA1）。JSON・multipart の本文は署名に入れない
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const auth = (method, url) => {
  const [key, secret, token, tokenSecret] = keys;
  const p = { oauth_consumer_key: key, oauth_nonce: randomBytes(16).toString('hex'), oauth_signature_method: 'HMAC-SHA1', oauth_timestamp: String(Math.floor(Date.now() / 1000)), oauth_token: token, oauth_version: '1.0' };
  const base = [method, enc(url), enc(Object.keys(p).sort().map((k) => `${enc(k)}=${enc(p[k])}`).join('&'))].join('&');
  p.oauth_signature = createHmac('sha1', `${enc(secret)}&${enc(tokenSecret)}`).update(base).digest('base64');
  return `OAuth ${Object.keys(p).sort().map((k) => `${enc(k)}="${enc(p[k])}"`).join(', ')}`;
};
const call = async (url, init) => {
  const res = await fetch(url, { ...init, headers: { ...init.headers, Authorization: auth('POST', url) } });
  const body = await res.text();
  if (!res.ok) throw new Error(`${new URL(url).pathname} ${res.status} ${body.slice(0, 400)}`);
  return JSON.parse(body);
};

const items = await (await fetch(`${ORIGIN}/cards/index.json`, { cache: 'no-store' })).json();
const item = pick(items);
if (!item) { console.log(`post-x: ${slot} ${today} 出すものなし（今日の記録が無い・強い出来事が無い・印のある番付カードが無い）`); process.exit(0); }
const text = trim(item.text);
console.log(`post-x: ${slot} ${today} ${item.type} ${item.file}（字数 ${weight(text)}/280）\n${text}`);
if (dry) { console.log('post-x: 鍵が無い（または --dry）ので投稿しない'); process.exit(0); }

const image = await fetch(`${ORIGIN}/cards/${item.file}`);
if (!image.ok) throw new Error(`画像が取れない ${item.file} ${image.status}`);
const form = new FormData();
form.append('media', new Blob([await image.arrayBuffer()], { type: 'image/png' }), 'card.png');
form.append('media_category', 'tweet_image');
form.append('media_type', 'image/png');
const media = await call('https://api.x.com/2/media/upload', { method: 'POST', body: form });
const mediaId = media.data?.id ?? media.media_id_string;
if (!mediaId) throw new Error(`画像の ID が返らない ${JSON.stringify(media).slice(0, 300)}`);
const post = await call('https://api.x.com/2/tweets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, media: { media_ids: [String(mediaId)] } }) });
console.log(`post-x: 投稿した https://x.com/i/status/${post.data?.id}`);
