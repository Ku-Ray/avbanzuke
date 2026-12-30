// サイト名はここ。広告 ID は src/site.json（scripts/lint-dist.mjs も読む）。ID が空のあいだは FANZA の普通のリンク（サイト登録の前）
import site from './site.json';

export const SITE = {
  name: 'AV番付',
  fullName: 'AV番付 -AV BANZUKE-',
  url: 'https://avbanzuke.com',
  description: 'FANZAの人気順を毎日記録して作る、AVの番付。総合・予約・新作・企画・素人・VRの5部門の今日の順位と週間番付、作品ごとの成績（初登場・最高位・在位）を残しています。',
  affiliateId: site.affiliateId as string,
  contact: site.contact as string,
  // ライブ配信の広告枠（提携先の公式の部品）。作品・女優の情報は渡さない。空なら枠を出さない
  live: ((site as any).live ?? null) as { userId: string; campaign: string; widget?: boolean } | null, // widget=true で配信中の一覧（提携先の部品）も出す。false はボタンだけ
};
