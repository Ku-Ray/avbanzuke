import { readdirSync } from 'node:fs';
import { join } from 'node:path';
// dist の中の .html をすべて返す
export function htmlFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return htmlFiles(path);
    return entry.name.endsWith('.html') ? [path] : [];
  });
}
// dist のファイル → 公開の URL のパス（/works/nhdtc-271・トップは /）
export const pathOf = (file, dist = 'dist') => {
  const rel = file.slice(dist.length).replace(/\.html$/, '');
  return rel === '/index' ? '/' : rel;
};
