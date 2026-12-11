// Worker：/api/* だけ動く（それ以外の静的ページはスクリプトを通らない＝wrangler.jsonc の run_worker_first）
// POST /api/request：削除・訂正の依頼を KV（REQUESTS）に保存して /contact?sent=1 に戻す。読むのは scripts/requests.mjs
export default {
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
