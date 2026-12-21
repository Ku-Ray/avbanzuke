// Worker：/api/* だけ動く（それ以外の静的ページはスクリプトを通らない＝wrangler.jsonc の run_worker_first）
// 定時（wrangler.jsonc の triggers）：12:10・18:10（日本時間）に X へ投稿（src/x-post.js）。鍵は Worker の secret（X_CLIENT_ID / X_CLIENT_SECRET）
// POST /api/request：削除・訂正の依頼を KV（REQUESTS）に保存して /contact?sent=1 に戻す。読むのは scripts/requests.mjs
import { postX } from './x-post.js';

const SLOT = { '10 3 * * *': 'noon', '10 9 * * *': 'evening' };

export default {
  async scheduled(event, env, ctx) {
    const slot = SLOT[event.cron];
    if (!slot || !env.X_CLIENT_ID) return;
    ctx.waitUntil(postX(slot, {
      getAsset: (path) => env.ASSETS.fetch(new Request(`https://avbanzuke.com${path}`)),
      kvGet: (key) => env.REQUESTS.get(key),
      kvPut: (key, value, opts) => env.REQUESTS.put(key, value, opts),
      clientId: env.X_CLIENT_ID,
      clientSecret: env.X_CLIENT_SECRET,
    }));
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/request' && request.method === 'POST') {
      const form = await request.formData().catch(() => null);
      if (!form) return new Response('bad request', { status: 400 });
      if (String(form.get('website') ?? '')) return Response.redirect(new URL('/contact?sent=1', url), 303); // 機械の送信（見えない欄に入力あり）
      const clip = (name, max) => String(form.get(name) ?? '').trim().slice(0, max);
      const entry = { at: new Date().toISOString(), kind: clip('kind', 40), code: clip('code', 60), body: clip('body', 3000), contact: clip('contact', 200) };
      if (!entry.body && !entry.code) return Response.redirect(new URL('/contact?error=1', url), 303);
      const key = `${entry.at}-${crypto.randomUUID().slice(0, 8)}`;
      await env.REQUESTS.put(key, JSON.stringify(entry), { expirationTtl: 60 * 60 * 24 * 365 });
      return Response.redirect(new URL('/contact?sent=1', url), 303);
    }
    if (url.pathname.startsWith('/api/')) return new Response('not found', { status: 404 });
    return env.ASSETS.fetch(request);
  },
};
