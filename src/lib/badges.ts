// 番付の行・カードに付ける札（12-14 Ray「独自性をどんどん」）。すべて自前の毎日の記録から機械的に決める（/method に同じ決まりを書く）
// ・連続1位：その部門で、記録した日に続けて1位（2日以上）
// ・急上昇：前の記録日から20位以上上がった
// ・連続在位：その部門の番付に、記録した日に続けて入っている日数（5日以上）
// ・記録上の最安／%OFF：価格の記録で、今が割引中（最安と同じなら「記録上の最安」）
import { stats, DEPTH, type Dept } from './model';
import { priceStats, atRecordMin } from './prices';

export const RISE_MIN = 20;
export const STREAK_MIN = 5;
export interface Badge { kind: 'top' | 'rise' | 'streak' | 'min' | 'sale'; text: string }

const streakOf = (daily: (number | null)[], ok: (pos: number) => boolean) => {
  let n = 0;
  for (let i = daily.length - 1; i >= 0; i--) { const pos = daily[i]; if (pos !== null && ok(pos)) n++; else break; }
  return n;
};

// 「記録上の最安」は価格の記録が30日以上ある作品だけ（短い記録の最安は意味が薄い）
export const MIN_RECORD_DAYS = 30;
export const priceBadge = (cid: string, common?: string): Badge | undefined => {
  const price = priceStats(cid);
  if (!price || price.offPercent <= 0) return undefined;
  if (common && price.currentSale?.name === common) return undefined; // 番付の多くが同じセール：番付の上に1回だけ書く
  return atRecordMin(cid) && price.days >= MIN_RECORD_DAYS ? { kind: 'min', text: `記録上の最安・${price.offPercent}%OFF` } : { kind: 'sale', text: `${price.offPercent}%OFF` };
};

// 番付の半分以上が同じセールの対象なら、そのセール（番付の上に「◯作品が△△中（□日まで）」と1回だけ）
export interface CommonSale { name: string; count: number; total: number; end?: string; off: number }
export const commonSaleOf = (cids: string[]): CommonSale | undefined => {
  const by = new Map<string, CommonSale>();
  for (const cid of cids) {
    const p = priceStats(cid);
    const sale = p && p.offPercent > 0 ? p.currentSale : undefined;
    if (!sale) continue;
    const c = by.get(sale.name) ?? { name: sale.name, count: 0, total: cids.length, end: sale.end, off: p!.offPercent };
    c.count++;
    by.set(sale.name, c);
  }
  const top = [...by.values()].sort((a, b) => b.count - a.count)[0];
  return top && top.count / cids.length >= 0.5 ? top : undefined;
};

// dept があれば順位の札も（日の番付だけ）。札は2つまで：順位の札1つ＋価格の札1つ
export const badgesOf = (cid: string, dept?: Dept, common?: string): Badge[] => {
  const out: Badge[] = [];
  const s = dept ? stats[cid]?.depts[dept] : undefined;
  if (dept && s?.today) {
    const daily = s.daily ?? [];
    const top = streakOf(daily, (pos) => pos === 1);
    const stay = streakOf(daily, (pos) => pos <= DEPTH[dept]);
    if (top >= 2) out.push({ kind: 'top', text: `${top}日連続1位` });
    else if (s.yesterday && s.yesterday - s.today >= RISE_MIN) out.push({ kind: 'rise', text: `急上昇 ↑${s.yesterday - s.today}` });
    else if (stay >= STREAK_MIN) out.push({ kind: 'streak', text: `${stay}日連続在位` });
  }
  const p = priceBadge(cid, common);
  if (p) out.push(p);
  return out;
};
