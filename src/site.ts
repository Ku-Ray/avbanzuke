// サイト名はここ。広告 ID は src/site.json（scripts/lint-dist.mjs も読む）。ID が空のあいだは FANZA の普通のリンク（サイト登録の前）
import site from './site.json';

export const SITE = {
  name: 'AV番付',
  fullName: 'AV番付 -AV BANZUKE-',
  url: 'https://avbanzuke.com',
  description: 'FANZAの人気順を毎日記録して作る、AVの番付。総合・予約・新作・企画・素人・VRの5部門の今日の順位と週間番付、作品ごとの成績（初登場・最高位・在位）を残しています。',
  affiliateId: site.affiliateId as string,
  contact: site.contact as string,
};
