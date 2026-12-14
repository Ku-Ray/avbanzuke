// 価格の記録（data/prices.sqlite。scripts/lib/prices.mjs が毎日追記する）を、ページで使う形にまとめる
// 書き方の決まり：「最安値」とだけ書かない（必ず「記録上の」）。価格には取得日を添える。推測で埋めない
// ビルド中は1回だけ全部読む（作品ごとに問い合わせない）
import { existsSync } from 'node:fs';

const DB_PATH = process.env.AV_PRICES_DB ?? (process.env.AV_SAMPLE === '1' ? 'scripts/sample/prices.sqlite' : 'data/prices.sqlite');
export const HISTORY_MIN_DAYS = 7; // 記録がこれ未満の作品は推移を出さない
const FREQUENCY_MIN_DAYS = 60; // セールの回数は、記録の期間がこれ以上ある作品だけ

interface Run { start: string; end: string; days: number; price: number; listPrice: number | null; campaign: string | null }
interface Campaign { name: string; begin: string; end: string | null }

const db = existsSync(DB_PATH) ? new (await import('node:sqlite')).DatabaseSync(DB_PATH, { readOnly: true }) : undefined;
const runs = new Map<string, Run[]>();
const campaigns = new Map<string, Campaign[]>();
if (db) {
  for (const row of db.prepare('SELECT cid, start, end, days, price, list_price listPrice, campaign FROM price_runs WHERE price IS NOT NULL ORDER BY cid, start').all() as unknown as (Run & { cid: string })[]) {
    const list = runs.get(row.cid) ?? [];
    list.push(row);
    runs.set(row.cid, list);
  }
  for (const row of db.prepare('SELECT cid, name, date_begin begin, date_end end FROM campaigns ORDER BY cid, date_begin').all() as unknown as (Campaign & { cid: string })[]) {
    const list = campaigns.get(row.cid) ?? [];
    list.push(row);
    campaigns.set(row.cid, list);
  }
  db.close();
}
export const latestDate = [...runs.values()].reduce((max, list) => (list.at(-1)!.end > max ? list.at(-1)!.end : max), '');

const dayDiff = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
const dayBefore = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

export interface SaleRecord { name: string; begin: string; end?: string; price?: number }
export interface PriceStats {
  days: number;
  since: string;
  asOf: string;
  current: number;
  listPrice: number;
  offPercent: number;
  min: number;
  minDate: string; // 記録上の最安値を最後につけた日
  diffFromMin: number;
  currentSale?: SaleRecord;
  lastSale?: SaleRecord;
  saleCount?: number;
  steps: { start: string; end: string; price: number; listPrice: number }[];
}

const memo = new Map<string, PriceStats | undefined>();
export function priceStats(cid: string): PriceStats | undefined {
  if (memo.has(cid)) return memo.get(cid);
  const list = runs.get(cid) ?? [];
  const days = list.reduce((sum, run) => sum + run.days, 0);
  let stats: PriceStats | undefined;
  if (days >= HISTORY_MIN_DAYS) {
    const last = list.at(-1)!;
    const min = Math.min(...list.map((run) => run.price));
    const minDate = list.filter((run) => run.price === min).at(-1)!.end;
    const since = list[0].start;
    const listPrice = last.listPrice ?? last.price;
    const priceDuring = (c: Campaign) => {
      const begin = c.begin.slice(0, 10);
      const end = c.end?.slice(0, 10) ?? '9999';
      const hit = list.filter((run) => run.end >= begin && run.start <= end && run.campaign === c.name);
      return hit.length ? Math.min(...hit.map((run) => run.price)) : undefined;
    };
    const toRecord = (c: Campaign): SaleRecord => ({ name: c.name, begin: c.begin.slice(0, 10), end: c.end?.slice(0, 10), price: priceDuring(c) });
    const sales = campaigns.get(cid) ?? [];
    const current = last.campaign ? sales.filter((c) => c.name === last.campaign).at(-1) : undefined;
    const ended = sales.filter((c) => c.end && c.end.slice(0, 10) < last.end);
    stats = {
      days,
      since,
      asOf: last.end,
      current: last.price,
      listPrice,
      offPercent: listPrice > last.price ? Math.round((1 - last.price / listPrice) * 100) : 0,
      min,
      minDate,
      diffFromMin: last.price - min,
      currentSale: current && toRecord(current),
      lastSale: ended.length ? toRecord(ended.at(-1)!) : undefined,
      saleCount: dayDiff(since, last.end) + 1 >= FREQUENCY_MIN_DAYS ? sales.filter((c) => c.begin.slice(0, 10) >= since).length : undefined,
      steps: list.map((run) => ({ start: run.start, end: run.end, price: run.price, listPrice: run.listPrice ?? run.price })),
    };
  }
  memo.set(cid, stats);
  return stats;
}

// 昨日より安くなった作品（最新の取得日に値が下がった）。記録の日数は問わない
export function priceDrop(cid: string): { from: number; to: number } | undefined {
  const list = runs.get(cid);
  if (!list || list.length < 2 || !latestDate) return undefined;
  const [prev, last] = list.slice(-2);
  if (last.start !== latestDate || prev.end !== dayBefore(latestDate) || prev.price <= last.price) return undefined;
  return { from: prev.price, to: last.price };
}

// 今の価格が記録上の最安値で、しかも割引中か（カードのバッジ）
export const atRecordMin = (cid: string) => {
  const stats = priceStats(cid);
  return Boolean(stats && stats.offPercent > 0 && stats.current === stats.min);
};

export const mdLabel = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

// 価格の記録の区切り（セールと順位を重ねるため・saleRank.ts）
export const runsOf = (cid: string) => runs.get(cid) ?? [];
export const firstPriceDate = [...runs.values()].reduce((min, list) => (!min || list[0].start < min ? list[0].start : min), '');
