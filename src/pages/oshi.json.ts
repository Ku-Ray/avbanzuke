// 推しのページ用のデータ（女優番付の全員＋女優ページのある女優）：今日の順位・前日比・点数・いちばん上の作品
import { actressBanzuke, actressMove, actresses, actressProfiles, hasActressPage, workOf, latestDay } from '../lib/model';
export function GET() {
  const out: Record<string, unknown> = {};
  for (const row of actressBanzuke) {
    const best = workOf(row.works[0].cid)!;
    out[row.id] = { n: row.name, r: row.rank, m: actressMove(row.id, row.rank), p: row.points, w: row.works.length, b: { c: best.code, s: best.slug, r: row.works[0].rank }, i: actressProfiles[row.id]?.image ?? '', pg: hasActressPage.has(row.id) };
  }
  for (const a of actresses) if (!out[a.id]) out[a.id] = { n: a.name, r: null, i: actressProfiles[a.id]?.image ?? '', pg: true };
  return new Response(JSON.stringify({ day: latestDay, a: out }), { headers: { 'content-type': 'application/json' } });
}
