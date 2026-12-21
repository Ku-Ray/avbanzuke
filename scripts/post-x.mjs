// X への投稿を手元・Actions から動かす（ふだんの定時は Worker の Cron Triggers＝src/worker.js が出す）
// 使い方：node scripts/post-x.mjs noon|evening [--dry] [--force]（--force＝その枠をもう出した日でも出す）／node scripts/post-x.mjs delete ID…（投稿を消す）
// 鍵（環境変数）：X_CLIENT_ID / X_CLIENT_SECRET と CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID（KV を読むため）。無いときは出す内容を表示するだけ
import { postX, deleteX } from '../src/x-post.js';

const ORIGIN = 'https://avbanzuke.com';
const KV = '69e2014fe9e9494684f163a64507a49d'; // wrangler.jsonc の REQUESTS と同じ保管庫
const slot = process.argv[2];
const [id, secret, cfToken, account] = ['X_CLIENT_ID', 'X_CLIENT_SECRET', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'].map((k) => process.env[k] ?? '');
const dry = process.argv.includes('--dry') || !id || !secret || !cfToken || !account;
const kvUrl = (key) => `https://api.cloudflare.com/client/v4/accounts/${account}/storage/kv/namespaces/${KV}/values/${encodeURIComponent(key)}`;
const head = { Authorization: `Bearer ${cfToken}` };

const io = {
  getAsset: (path) => fetch(`${ORIGIN}${path}`, { cache: 'no-store' }),
  kvGet: async (key) => { if (!cfToken) return null; const r = await fetch(kvUrl(key), { headers: head }); return r.ok ? r.text() : null; },
  kvPut: async (key, value, opts) => {
    const q = opts?.expirationTtl ? `?expiration_ttl=${opts.expirationTtl}` : '';
    const r = await fetch(kvUrl(key) + q, { method: 'PUT', headers: head, body: value });
    if (!r.ok) throw new Error(`KV に書けない ${key} ${r.status}`);
  },
  clientId: id,
  clientSecret: secret,
};
if (slot === 'delete') await deleteX(process.argv.slice(3), io);
else await postX(slot, io, { dry, force: process.argv.includes('--force') });
