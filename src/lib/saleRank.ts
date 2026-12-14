// セールと順位（12-14 Ray「独自性」）：価格の記録で割引が始まった日の前と、割引の間・後の総合順位を重ねる。
// 価格の記録だけのサイト・順位だけのサイトはあるが、両方を毎日記録しているので出せる（/method に同じ決まり）。
// ・セール前＝割引が始まった日より前の、いちばん近い記録日の総合順位（記録の最初の日から割引中の作品は「前」が無いので出さない）
// ・セール中の最高＝割引の間の記録日でいちばん上の総合順位
// ・セール後＝割引が終わった次の記録日の総合順位（まだ割引中なら無し）
import { stats, rankDays, works, type Work } from './model';
import { runsOf, firstPriceDate } from './prices';

export interface SaleEffect {
  name: string; off: number; start: string; end: string; ongoing: boolean;
  before?: { day: string; pos: number }; best?: { day: string; pos: number }; after?: { day: string; pos: number };
}

const lastDay = rankDays.at(-1)!;

export const saleEffectsOf = (cid: string): SaleEffect[] => {
  const series = stats[cid]?.series ?? [];
  const posOf = new Map(series.filter((p) => p.pos).map((p) => [p.day, p.pos!]));
  const runs = runsOf(cid);
  const out: SaleEffect[] = [];
  runs.forEach((run, i) => {
    const list = run.listPrice ?? run.price;
    if (!(run.price < list)) return;
    // 同じセールが続いている区切りはまとめる（前の区切りも同じ割引なら、その続き）
    const prev = runs[i - 1];
    if (prev && prev.price === run.price && prev.campaign === run.campaign && prev.price < (prev.listPrice ?? prev.price)) return;
    let end = run.end;
    for (let j = i + 1; j < runs.length && runs[j].price === run.price && runs[j].campaign === run.campaign; j++) end = runs[j].end;
    const ongoing = end >= lastDay;
    const e: SaleEffect = { name: run.campaign ?? 'セール', off: Math.round((1 - run.price / list) * 100), start: run.start, end, ongoing };
    if (run.start > firstPriceDate) {
      const b = rankDays.filter((d) => d < run.start && posOf.has(d)).at(-1);
      if (b) e.before = { day: b, pos: posOf.get(b)! };
    }
    for (const d of rankDays) if (d >= run.start && d <= end && posOf.has(d) && (!e.best || posOf.get(d)! < e.best.pos)) e.best = { day: d, pos: posOf.get(d)! };
    if (!ongoing) { const a = rankDays.find((d) => d > end && posOf.has(d)); if (a) e.after = { day: a, pos: posOf.get(a)! }; }
    out.push(e);
  });
  return out;
};

// セールで上がった作品の一覧（前→中の最高の倍率の大きい順）
export interface SaleRow { work: Work; e: SaleEffect; ratio: number }
let memo: SaleRow[] | undefined;
export const saleRisers = (): SaleRow[] => {
  if (memo) return memo;
  const rows: SaleRow[] = [];
  for (const work of works) {
    for (const e of saleEffectsOf(work.cid)) if (e.before && e.best && e.best.pos < e.before.pos) rows.push({ work, e, ratio: e.before.pos / e.best.pos });
  }
  memo = rows.sort((a, b) => b.ratio - a.ratio);
  return memo;
};

// セールごとのまとめ（同じ名前のセールは1つに。対象のうち「前」が分かる作品で、前と中の最高の総合順位の中央値）
export interface SaleSummary { name: string; off: number; start: string; end: string; ongoing: boolean; n: number; up: number; beforeMed: number; bestMed: number; afterMed?: number; afterN: number }
const median = (list: number[]) => { const r = [...list].sort((a, b) => a - b); return r[Math.floor(r.length / 2)]; };
export const saleSummaries = (): SaleSummary[] => {
  const by = new Map<string, SaleEffect[]>();
  for (const work of works) for (const e of saleEffectsOf(work.cid)) if (e.before && e.best) by.set(e.name, [...(by.get(e.name) ?? []), e]);
  return [...by.entries()].filter(([, list]) => list.length >= 5).map(([name, list]) => {
    const afters = list.filter((e) => e.after).map((e) => e.after!.pos);
    return {
      name, off: median(list.map((e) => e.off)), start: list.map((e) => e.start).sort()[0], end: list.map((e) => e.end).sort().at(-1)!, ongoing: list.some((e) => e.ongoing),
      n: list.length, up: list.filter((e) => e.best!.pos < e.before!.pos).length,
      beforeMed: median(list.map((e) => e.before!.pos)), bestMed: median(list.map((e) => e.best!.pos)), afterMed: afters.length >= 5 ? median(afters) : undefined, afterN: afters.length,
    };
  }).sort((a, b) => b.n - a.n);
};
