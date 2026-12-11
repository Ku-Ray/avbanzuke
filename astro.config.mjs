import { defineConfig } from 'astro/config';

// 静的に書き出して Cloudflare Workers の静的アセットで配る（スクリプトなし＝無料・上限なし）
// /v/ssis-001 → dist/v/ssis-001.html（拡張子なしで開くのは Workers の html_handling）
export default defineConfig({
  site: 'https://avbanzuke.com',
  trailingSlash: 'never',
  build: { format: 'file', concurrency: 4, inlineStylesheets: 'never' },
  compressHTML: true,
});
