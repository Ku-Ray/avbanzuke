// 削除・訂正の依頼（/contact → Worker → KV）を読む：node scripts/requests.mjs
// 環境変数 CLOUDFLARE_API_TOKEN・CLOUDFLARE_ACCOUNT_ID（中身をログに出さない）
import { execFileSync } from 'node:child_process';

const NS = '69e2014fe9e9494684f163a64507a49d';
const run = (args) => execFileSync('npx', ['wrangler', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const keys = JSON.parse(run(['kv', 'key', 'list', '--namespace-id', NS, '--remote'])).filter(({ name }) => !name.startsWith('x:')); // x: は投稿用のトークン（依頼ではない）
if (!keys.length) console.log('依頼はありません');
for (const { name } of keys) console.log(name, run(['kv', 'key', 'get', name, '--namespace-id', NS, '--remote']).trim());
