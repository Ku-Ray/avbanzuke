// X への定時の投稿（自作の画像1枚＋文）。元＝本番の /cards/index.json（毎朝 scripts/cards.py が作る）
// 使い方：node scripts/post-x.mjs noon|evening|night [--dry]
//   noon（12:10）＝今日の番付 上位10。月曜は女優番付の表
//   evening（18:10）＝番付ニュースの1本目（総合1位・連続1位・初の番付入り・自己最高位のときだけ）。月曜は週間番付（作品）上位10
//   night（21:00）＝火〜金は女優の番付カード（印のあるものを順位の順に、火=1人目…）。月曜は今日の番付 上位10
// 同じものを2回出さないための決まり：その日の記録（day が今日）のものだけ出す・番付表は前の日曜で終わった週のものだけ
// 鍵（環境変数）：X_CLIENT_ID / X_CLIENT_SECRET（OAuth 2.0）と CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID。無いときは出す内容を表示するだけ
// 更新用のトークンは使うたびに新しいものに替わるので、KV（x:refresh）に置いて毎回入れ替える
// 返信・引用・メンション・いいねはしない（元の投稿だけ）

const ORIGIN = 'https://avbanzuke.com';
const slot = process.argv[2];
const keys = ['X_CLIENT_ID', 'X_CLIENT_SECRET', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'].map((k) => process.env[k] ?? '');
const KV = '69e2014fe9e9494684f163a64507a49d'; // wrangler.jsonc の REQUESTS と同じ保管庫
const dry = process.argv.includes('--dry') || keys.some((k) => !k);
const START = '2026-12-21'; // 定時の投稿はこの日から（12-20 は手で1本だけ出した）。--force で無視

const jst = new Date(Date.now() + 9 * 3600 * 1000);
const today = jst.toISOString().slice(0, 10);
if (today < START && !process.argv.includes('--force') && !dry) { console.log(`post-x: ${START} から始める`); process.exit(0); }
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
  const weekly = items.find((i) => i.type === 'weekly' && i.week === lastWeek);
  // 月曜（週間の発表の日）：昼＝女優番付の表、夕＝週間番付（作品）、夜＝今日の番付。発表が無い月曜はふだんの形
  if (dow === 1 && (table || weekly)) return { noon: table ?? weekly, evening: table ? weekly : news, night: daily }[slot];
  if (slot === 'noon') return daily;
  if (slot === 'evening') return news;
  if (slot === 'night') return dow >= 2 && dow <= 5 ? items.filter((i) => i.type === 'joyu' && i.good && i.week === lastWeek)[dow - 2] : undefined;
  throw new Error('noon / evening / night のどれかを指定');
};

// OAuth 2.0：KV の更新用トークンで新しいアクセストークンをもらい、返ってきた新しい更新用トークンをすぐ KV に戻す
const kvUrl = `https://api.cloudflare.com/client/v4/accounts/${keys[3]}/storage/kv/namespaces/${KV}/values/${encodeURIComponent('x:refresh')}`;
const kvHead = { Authorization: `Bearer ${keys[2]}` };
const accessToken = async () => {
  const got = await fetch(kvUrl, { headers: kvHead });
  if (!got.ok) throw new Error(`更新用トークンが KV に無い ${got.status}`);
  const res = await fetch('https://api.x.com/2/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${Buffer.from(`${keys[0]}:${keys[1]}`).toString('base64')}` },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: (await got.text()).trim(), client_id: keys[0] }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token || !body.refresh_token) throw new Error(`トークンの更新に失敗 ${res.status} ${JSON.stringify({ error: body.error, error_description: body.error_description })}`);
  const put = await fetch(kvUrl, { method: 'PUT', headers: kvHead, body: body.refresh_token });
  if (!put.ok) throw new Error(`新しい更新用トークンを KV に戻せない ${put.status}（このままだと次回から投稿できない）`);
  console.log(`post-x: トークンを更新（権限 ${body.scope}）`);
  return body.access_token;
};
let bearer;
const call = async (url, init) => {
  const res = await fetch(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${bearer}` } });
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

bearer = await accessToken();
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
