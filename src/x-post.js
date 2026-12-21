// X への定時の投稿の中身（Worker の定時起動 src/worker.js と、手元・Actions の scripts/post-x.mjs の両方から使う）
// 12-21：GitHub の定時（schedule）は7時間遅れ・1回抜けがあったので、毎日の起動は Cloudflare の Cron Triggers に移した
// 出すのは記事型（type: article）だけ。その日の強い順に 1本目＝noon（12:10）・2本目＝evening（18:10）。月曜の evening は女優番付の発表（リンクつき）
// 同じものを2回出さないための決まり：その日の記録（day が今日）のものだけ・KV に「出した日と枠」を残し、同じ枠は1日1回だけ
// 返信・引用・メンション・いいねはしない（元の投稿だけ）

export const jstNow = (ms = Date.now()) => new Date(ms + 9 * 3600 * 1000);

// ISO の週（月曜はじまり）。番付表は「きのう（日曜）で終わった週」のものだけ出す
const isoWeek = (d) => {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const week = Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7);
  return `${t.getUTCFullYear()}-w${String(week).padStart(2, '0')}`;
};

// X の字数：全角は2・半角は1・URL は23。上限280
export const weight = (text) => {
  let n = 0;
  const rest = text.replace(/https?:\/\/\S+/g, () => { n += 23; return ''; });
  for (const ch of rest) n += ch.codePointAt(0) < 0x1100 ? 1 : 2;
  return n;
};
export const trim = (text) => {
  const lines = text.split('\n');
  while (weight(lines.join('\n')) > 280 && lines.length > 1) {
    const at = lines.findLastIndex((l) => l && !/^https?:/.test(l));
    if (at <= 0) break;
    lines.splice(at, 1);
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
};

export const pick = (items, slot, jst = jstNow()) => {
  const today = jst.toISOString().slice(0, 10);
  const lastWeek = isoWeek(new Date(jst.getTime() - 86400000));
  const articles = items.filter((i) => i.type === 'article' && i.day === today).sort((a, b) => a.order - b.order);
  const weekly = items.find((i) => i.type === 'article' && i.angle === 'weekly' && i.week === lastWeek);
  if (slot === 'noon') return articles[0];
  if (slot === 'evening') return jst.getUTCDay() === 1 && weekly ? weekly : articles[1];
  throw new Error('noon / evening のどちらかを指定');
};

// OAuth 2.0：KV の更新用トークンで新しいアクセストークンをもらい、返ってきた新しい更新用トークンをすぐ KV に戻す
export const accessToken = async (io) => {
  const refresh = (await io.kvGet('x:refresh'))?.trim();
  if (!refresh) throw new Error('更新用トークンが KV に無い');
  const res = await fetch('https://api.x.com/2/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${btoa(`${io.clientId}:${io.clientSecret}`)}` },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refresh, client_id: io.clientId }),
  });
  const tok = await res.json().catch(() => ({}));
  if (!res.ok || !tok.access_token || !tok.refresh_token) throw new Error(`トークンの更新に失敗 ${res.status} ${JSON.stringify({ error: tok.error, error_description: tok.error_description })}`);
  await io.kvPut('x:refresh', tok.refresh_token);
  return tok.access_token;
};

// 投稿を消す（手元から：node scripts/post-x.mjs delete ID…）
export const deleteX = async (ids, io) => {
  const token = await accessToken(io);
  for (const id of ids) {
    const r = await fetch(`https://api.x.com/2/tweets/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
    (io.log ?? console.log)(`post-x: 削除 ${id} ${r.status} ${(await r.text()).slice(0, 200)}`);
  }
};

// io：{ getAsset(path) → Response, kvGet(key), kvPut(key, value), clientId, clientSecret, log }
export const postX = async (slot, io, { dry = false, force = false } = {}) => {
  const log = io.log ?? console.log;
  const jst = jstNow();
  const today = jst.toISOString().slice(0, 10);
  const doneKey = `x:done:${today}:${slot}`;
  if (!dry && !force && (await io.kvGet(doneKey))) { log(`post-x: ${slot} ${today} はもう出した`); return null; }
  const items = await (await io.getAsset('/cards/index.json')).json();
  const item = pick(items, slot, jst);
  if (!item) { log(`post-x: ${slot} ${today} 出すものなし（今日の記録が無い・切り口が無い）`); return null; }
  const text = trim(item.text);
  log(`post-x: ${slot} ${today} ${item.type} ${item.file}（字数 ${weight(text)}/280）\n${text}`);
  if (dry) { log('post-x: --dry なので投稿しない'); return null; }

  const token = await accessToken(io);
  const call = async (url, init) => {
    const r = await fetch(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
    const body = await r.text();
    if (!r.ok) throw new Error(`${new URL(url).pathname} ${r.status} ${body.slice(0, 400)}`);
    return JSON.parse(body);
  };

  const image = await io.getAsset(`/cards/${item.file}`);
  if (!image.ok) throw new Error(`画像が取れない ${item.file} ${image.status}`);
  const form = new FormData();
  form.append('media', new Blob([await image.arrayBuffer()], { type: 'image/png' }), 'card.png');
  form.append('media_category', 'tweet_image');
  form.append('media_type', 'image/png');
  const media = await call('https://api.x.com/2/media/upload', { method: 'POST', body: form });
  const mediaId = media.data?.id ?? media.media_id_string;
  if (!mediaId) throw new Error(`画像の ID が返らない ${JSON.stringify(media).slice(0, 300)}`);
  const post = await call('https://api.x.com/2/tweets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, media: { media_ids: [String(mediaId)] } }) });
  const id = post.data?.id;
  await io.kvPut(doneKey, String(id ?? 'posted'), { expirationTtl: 60 * 60 * 24 * 30 });
  // 出した投稿の控え（削除するときに使う）
  const list = JSON.parse((await io.kvGet('x:posted')) ?? '[]');
  list.push({ id, day: today, slot, file: item.file });
  await io.kvPut('x:posted', JSON.stringify(list.slice(-500)));
  log(`post-x: 投稿した https://x.com/i/status/${id}`);
  return id;
};
