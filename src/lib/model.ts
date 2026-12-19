// 番付のデータ（scripts/prepare.mjs が作る .cache/model.json）を読み、ページに使う形にそろえる
import { existsSync, readFileSync } from 'node:fs';
import { SITE } from '../site';
import { codeOf, slugFor } from '../../scripts/lib/code.mjs';

export type Dept = 'sogo' | 'yoyaku' | 'shinsaku' | 'kikaku' | 'vr';
export const DEPTS: Dept[] = ['sogo', 'yoyaku', 'shinsaku', 'kikaku', 'vr'];
export const DEPT_NAME: Record<Dept, string> = { sogo: '総合', yoyaku: '予約', shinsaku: '新作', kikaku: '企画・素人', vr: 'VR' };
export const DEPT_NOTE: Record<Dept, string> = {
  sogo: 'FANZAの動画の全作品',
  yoyaku: '発売前の作品',
  shinsaku: '発売日から30日までの作品',
  kikaku: 'FANZAに女優名の記載がない作品（VRを除く）',
  vr: 'VR作品',
};

export interface Ref { id: string; name: string; ruby?: string }
export interface RawWork {
  cid: string; title: string; url: string; date: string; minutes?: number;
  actresses: Ref[]; directors: Ref[]; maker?: Ref; label?: Ref; series?: Ref; genres: Ref[];
  price?: number; listPrice?: number; priceFrom?: boolean; deliveries?: { type: string; price?: number }[];
  subscription?: boolean; reviewCount?: number; reviewAverage?: number;
  image: string; thumb: string; samples?: string[]; movie?: string; seen?: string;
}
export interface DeptStat {
  first?: { day: string; rank: number }; best?: { day: string; rank: number }; days: number;
  today: number | null; yesterday: number | null; weeks: number; weekBest: number | null; weekly: { id: string; rank: number }[];
  daily: (number | null)[]; // rankDays の日ごとの部門内の順位（300位まで）
}
export interface Compare { date?: { rank: number; n: number }; label?: { rank: number; n: number }; maker?: { rank: number; n: number }; preDays?: number; release?: { day: string; pos: number } }
export interface WorkStat { depts: Partial<Record<Dept, DeptStat>>; series: { day: string; pos: number | null; total: number }[]; compare: Compare }
export interface WeeklyRow { cid: string; rank: number; points: number; days: number; prev: number | null; weeks: number; best: number; isNew: boolean; reentry: boolean }
export interface Weekly { id: string; monday: string; sunday: string; days: string[]; published: string; depts: Record<Dept, WeeklyRow[]> }

const model = JSON.parse(readFileSync('.cache/model.json', 'utf8'));
export const latestDay: string = model.latestDay;
export const prevDay: string | null = model.prevDay;
export const firstDay: string = model.firstDay;
export const rankDays: string[] = model.rankDays;
export const skippedDays: string[] = model.skippedDays;
export const totals: Record<string, number> = model.totals;
export const DEPTH: Record<Dept, number> = model.depth;
export const POINT_DEPTH: number = model.pointDepth;
export const stats: Record<string, WorkStat> = model.stats;
export const weekly: Record<string, Weekly> = model.weekly;
export const weeklyIds: string[] = model.weeklyIds;
export const currentWeek: { id: string; monday: string; sunday: string; days: string[] } = model.currentWeek;
export const daily: Record<string, Record<Dept, string[]>> = model.daily;
export const thisWeekRelease: string[] = model.thisWeekRelease;
export const today = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);

const read = (file: string, fallback: unknown) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback);
// URL：ページを作る作品は prepare.mjs が決めて台帳に残したもの。番付の表にしか出ない作品は AV大全の slugs.json（リンクはしない）
const slugs: Record<string, string> = { ...read('data/slugs.json', {}), ...model.slugs };
const slugOf = (cid: string) => slugs[cid] ?? slugFor(cid, new Set());
// 特定済の名前（FANZA に記載が無い作品だけ）：av-wiki を先に、無ければ seesaa の wiki。削除の依頼があった作品は出さない
const identifyStore = read('data/identify.json', { works: {} });
const identifyBlock = new Set<string>(read('data/identify_block.json', []));
const identifyRemoved = new Set<string>(existsSync('data/identify_remove.txt') ? readFileSync('data/identify_remove.txt', 'utf8').split('\n').map((line) => line.trim().toLowerCase()).filter(Boolean) : []);
const fanOf = (cid: string): { cast: Ref[]; source: string } => {
  const code = codeOf(cid).toLowerCase();
  if (identifyBlock.has(cid) || identifyRemoved.has(code) || identifyRemoved.has((slugs[cid] ?? '').toLowerCase())) return { cast: [], source: '' };
  if (identifyStore.works?.[cid]?.names?.length) return { cast: identifyStore.works[cid].names, source: 'av-wiki.net' };
  if (identifyStore.seesaa?.[cid]?.names?.length) return { cast: identifyStore.seesaa[cid].names, source: 'seesaawiki.jp の AV女優の名前特定wiki' };
  return { cast: [], source: '' };
};
export interface ActressProfile { name: string; ruby?: string; bust?: string; cup?: string; waist?: string; hip?: string; height?: string; birthday?: string; image?: string }
export const actressProfiles: Record<string, ActressProfile> = read('data/actresses.json', { actresses: {} }).actresses ?? {};

// FANZA への出口：サイト用 ID があれば広告リンク（al.fanza.co.jp）、無ければ FANZA の作品ページへの普通のリンク（サイト登録の前）
const lurlOf = (url = '') => {
  try { return new URL(url).searchParams.get('lurl') ?? url; } catch { return url; }
};
export const fanzaLink = (url: string) => {
  const plain = lurlOf(url);
  return SITE.affiliateId ? `https://al.fanza.co.jp/?lurl=${encodeURIComponent(plain)}&af_id=${SITE.affiliateId}&ch=link_tool&ch_id=link` : plain;
};
// サンプル動画（DMM のプレイヤー）：API の ID を外し、サイト用 ID があれば付ける
const movieLink = (movie?: string) => {
  if (!movie) return undefined;
  const base = movie.replace(/affi_id=[^/]+\/?/, '');
  return SITE.affiliateId ? `${base}${base.endsWith('/') ? '' : '/'}affi_id=${SITE.affiliateId}/` : base;
};

const named = (ref?: Ref) => (ref && !/^[-－ー\s]*$/.test(ref.name) ? ref : undefined);
export interface Work extends RawWork {
  slug: string; code: string; link: string; movieSrc?: string; fanCast: Ref[]; fanSource: string; hasPage: boolean;
}
const toWork = (raw: RawWork, hasPage: boolean): Work => {
  const fan = raw.actresses.length === 0 ? fanOf(raw.cid) : { cast: [], source: '' };
  return {
    ...raw,
    maker: named(raw.maker), label: named(raw.label), series: named(raw.series),
    slug: slugOf(raw.cid),
    code: codeOf(raw.cid),
    link: fanzaLink(raw.url),
    movieSrc: movieLink(raw.movie),
    fanCast: fan.cast,
    fanSource: fan.source,
    hasPage,
  };
};
// ページを作る作品（番付に一度でも入った作品）
export const works: Work[] = Object.values(model.works as Record<string, RawWork>).map((raw) => toWork(raw, true));
export const byCid = new Map(works.map((work) => [work.cid, work]));
const latestWorks = new Map(Object.entries(model.latestWorks as Record<string, RawWork>).map(([cid, raw]) => [cid, toWork(raw, byCid.has(cid))]));
export const workOf = (cid: string) => byCid.get(cid) ?? latestWorks.get(cid);
export const workPath = (work: Work) => `/v/${work.slug}`;

// 女優のページ：番付入りの作品が2本以上（FANZA に記載の名前で数える）
export interface Actress { id: string; name: string; ruby?: string; works: Work[] }
const actressMap = new Map<string, Actress>();
for (const work of works) for (const ref of work.actresses) {
  const entry = actressMap.get(ref.id) ?? { id: ref.id, name: ref.name, ruby: ref.ruby, works: [] };
  entry.works.push(work);
  actressMap.set(ref.id, entry);
}
export const actresses = [...actressMap.values()].filter((actress) => actress.works.length >= 2);
// index にする作品（12-12 Ray のシート 9行目「最初は数百ページ・記録が溜まるにつれ段階的に増やす」）
// 12-17 Ray OK「増やす速さを落として1ページの記録を濃く」：どこかの部門で番付入り INDEX_DAYS 日以上、または INDEX_TOP 位以内に INDEX_TOP_DAYS 日以上（前は 5日以上／10位以内1日／30位以内3日）。残りはページは置くが noindex（サイトマップにも出さない）
//  12-17 までに検索に出した作品は index_keep.json に入れて外さない。自前の数字が40種類未満の新しい作品は scripts/originality.mjs が noindex にする
export const INDEX_DAYS = 7;
// 例外（12-13）：企画・素人の番付入り作品のうち、以前に検索からの流入の実績があった作品（src/index_extra.json・品番の slug）も index
import indexExtra from '../index_extra.json';
const INDEX_EXTRA = new Set<string>(indexExtra as string[]);
// 12-16 一度 index で検索に表示された作品（GSC 表示3以上）は、決まりを変えても noindex に戻さない（src/index_keep.json・足すだけ・消さない）
import indexKeep from '../index_keep.json';
const INDEX_KEEP = new Set<string>(indexKeep as string[]);
export const INDEX_TOP = 10;
export const INDEX_TOP_DAYS = 3;
export const isIndexable = (cid: string) => Object.values(stats[cid]?.depts ?? {}).some((d) => d?.best && (d.days >= INDEX_DAYS || d.daily.filter((r) => r != null && r <= INDEX_TOP).length >= INDEX_TOP_DAYS))
  || (!!stats[cid]?.depts?.kikaku?.best && INDEX_EXTRA.has(slugOf(cid)))
  || INDEX_KEEP.has(slugOf(cid));
// 女優ページは index にする作品が INDEX_JOYU 本以上のときだけ index
export const INDEX_JOYU = 2;
export const isActressIndexable = (actress: Actress) => actress.works.filter((w) => isIndexable(w.cid)).length >= INDEX_JOYU;
// 女優ごとの記録（prepare.mjs の actressFacts）
export const actressFacts: Record<string, { catalog: number; daily: { inN: number; best: number | null }[] }> = model.actressFacts ?? {};
// 女優の中の順位：番付入りの作品数 → 番付入りの日数の合計（女優ページのある女優の中で）
const actressScore = (actress: Actress) => {
  const hs = actress.works.map((work) => headline(work.cid)).filter((h) => h?.stat.best);
  return { works: hs.length, days: hs.reduce((sum, h) => sum + h!.stat.days, 0) };
};
let actressOrder: string[] | undefined;
export const actressRankOf = (id: string) => {
  actressOrder ??= actresses.map((a) => ({ id: a.id, ...actressScore(a) })).sort((a, b) => b.works - a.works || b.days - a.days).map((a) => a.id);
  return { rank: actressOrder.indexOf(id) + 1, n: actressOrder.length };
};
export const hasActressPage = new Set(actresses.map((actress) => actress.id));

// 成績のまとめ
export const deptStats = (cid: string) => DEPTS.map((dept) => ({ dept, stat: stats[cid]?.depts[dept] })).filter((entry): entry is { dept: Dept; stat: DeptStat } => Boolean(entry.stat?.first || entry.stat?.weeks));
// いちばん良い成績の部門（最高位が上 → 番付入りの日が多い）
export const headline = (cid: string) => deptStats(cid).sort((a, b) => (a.stat.best?.rank ?? 999) - (b.stat.best?.rank ?? 999) || b.stat.days - a.stat.days)[0];
export const bestOf = (cid: string, dept: Dept) => stats[cid]?.depts[dept]?.best?.rank;

// 日の番付の行：前日比
export type Move = { kind: 'new' | 're' | 'up' | 'down' | 'same'; n?: number };
export const moveOf = (cid: string, dept: Dept, rank: number): Move => {
  const stat = stats[cid]?.depts[dept];
  if (!stat?.first || stat.first.day === latestDay) return { kind: 'new' };
  const prev = stat.yesterday;
  if (!prev) return { kind: 're' };
  if (prev > rank) return { kind: 'up', n: prev - rank };
  if (prev < rank) return { kind: 'down', n: rank - prev };
  return { kind: 'same' };
};

// 表示の整形
export const jpDate = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return `${y}年${m}月${d}日`;
};
export const md = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
export const mdJp = (date: string) => `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`;
const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
export const weekday = (date: string) => WEEK[new Date(`${date}T00:00:00Z`).getUTCDay()];
export const yen = (value?: number) => (value === undefined ? '' : `${value.toLocaleString('ja-JP')}円`);
export const castOf = (work: Work) => (work.actresses.length ? work.actresses : []);
export const castText = (work: Work, max = 2) => {
  const names = work.actresses.map((actress) => actress.name);
  return names.length > max ? `${names.slice(0, max).join('、')} ほか` : names.join('、');
};
export const isUpcoming = (work: Work) => work.date > today;
export const thumbOf = (work: Work) => work.thumb || work.image;
export const largeImage = (work: Work) => (work.image ?? '').replace(/ps\.jpg$/, 'pl.jpg');
// 画像を画面に合った大きさで（12-14 Ray「画像がぼやける」）：DMM の画像サーバー awsimgsrc は元が大きく（表紙 2184px・縦の表紙 1541px）、?w= で縮めて webp で返す。
// pics.dmm.co.jp の ps.jpg（147px）・サンプルの -1.jpg（120px）を引き伸ばしていたのがぼやけの元
const AWS_W = (url: string, w: number) => url.startsWith('https://pics.dmm.co.jp/') ? `${url.replace('https://pics.dmm.co.jp/', 'https://awsimgsrc.dmm.co.jp/pics_dig/')}?w=${w}&f=webp` : url;
const srcsetOf = (url: string, widths: number[]) => url.startsWith('https://pics.dmm.co.jp/') ? widths.map((w) => `${AWS_W(url, w)} ${w}w`).join(', ') : undefined;
export interface Img { src: string; srcset?: string }
// 横の表紙（pl・表と裏）
export const coverImg = (work: Work): Img => { const u = largeImage(work); return u ? { src: AWS_W(u, 800), srcset: srcsetOf(u, [600, 900, 1200, 1800]) } : { src: thumbOf(work) }; };
// 縦の表紙（ps＝表だけ）。カード・表・スマホの作品ページ
export const posterImg = (work: Work): Img => { const u = (work.image ?? work.thumb ?? '').replace(/pl\.jpg$/, 'ps.jpg'); return u ? { src: AWS_W(u, 360), srcset: srcsetOf(u, [180, 270, 360, 540, 800, 1100]) } : { src: thumbOf(work) }; };
// サンプル画像（jp-N＝800px が元の大きさ）
export const sampleImg = (url: string): Img => ({ src: AWS_W(url, 800), srcset: srcsetOf(url, [400, 800]) });
export const weekLabel = (week: { monday: string; sunday: string }) => `${mdJp(week.monday)}〜${mdJp(week.sunday)}`;
export const weekPath = (id: string, dept: Dept = 'sogo') => `/weekly/${id}/${dept}`;
export const q = (title: string, n = 24) => `『${title.length > n ? `${title.slice(0, n).trim()}…` : title}』`;
export const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

// ---------- 女優番付（12-12 Ray「AV女優番付・推しをウォッチ」） ----------
// その日の総合番付（100位まで）に入った出演作（FANZA に記載の女優）の点数（1位100点〜100位1点）の合計で並べる。
// 同点は、いちばん上の作品の順位 → 作品数 → 名前の順。共演作は出演者みんなに同じ点
export interface ActressRankRow { id: string; name: string; points: number; works: { cid: string; rank: number }[]; rank: number }
export const actressBanzukeOf = (day: string): ActressRankRow[] => {
  const map = new Map<string, Omit<ActressRankRow, 'rank'>>();
  (daily[day]?.sogo ?? []).slice(0, 100).forEach((cid, i) => {
    const work = workOf(cid);
    for (const a of work?.actresses ?? []) {
      const row = map.get(a.id) ?? { id: a.id, name: a.name, points: 0, works: [] };
      row.points += 100 - i;
      row.works.push({ cid, rank: i + 1 });
      map.set(a.id, row);
    }
  });
  return [...map.values()]
    .sort((a, b) => b.points - a.points || a.works[0].rank - b.works[0].rank || b.works.length - a.works.length || a.name.localeCompare(b.name))
    .map((row, i) => ({ ...row, rank: i + 1 }));
};
export const actressBanzuke = actressBanzukeOf(latestDay);
const prevActressRank = new Map(prevDay ? actressBanzukeOf(prevDay).map((row) => [row.id, row.rank]) : []);
export const actressMove = (id: string, rank: number): Move => {
  const prev = prevActressRank.get(id);
  if (!prevDay) return { kind: 'same' };
  if (!prev) return { kind: 'new' };
  return prev > rank ? { kind: 'up', n: prev - rank } : prev < rank ? { kind: 'down', n: rank - prev } : { kind: 'same' };
};

// ---------- 見放題（12-15）：FANZA の「見放題ch デラックス」に入っている作品（AV大全の取得が7日おきに API で一覧を取る）----------
export const subscriptionFetched: string = read('data/subscription.json', { fetched: '' }).fetched ?? '';

// ---------- 月間番付（12-15）：その月の記録日の部門内の順位を週間と同じ点数（1位＝POINT_DEPTH点）にして足す。月の途中は「途中経過」----------
export interface MonthlyRow { cid: string; rank: number; points: number; days: number; best: number }
export const monthIds: string[] = [...new Set(rankDays.map((d) => d.slice(0, 7)))];
export const monthDays = (ym: string) => rankDays.filter((d) => d.startsWith(ym));
export const monthlyOf = (ym: string, dept: Dept, n = 100): MonthlyRow[] => {
  const map = new Map<string, Omit<MonthlyRow, 'rank'>>();
  for (const day of monthDays(ym)) (daily[day]?.[dept] ?? []).slice(0, POINT_DEPTH).forEach((cid, i) => {
    const row = map.get(cid) ?? { cid, points: 0, days: 0, best: 999 };
    row.points += POINT_DEPTH - i; row.days += 1; row.best = Math.min(row.best, i + 1);
    map.set(cid, row);
  });
  return [...map.values()].sort((a, b) => b.points - a.points || a.best - b.best || b.days - a.days || a.cid.localeCompare(b.cid)).slice(0, n).map((row, i) => ({ ...row, rank: i + 1 }));
};
export const ymJp = (ym: string) => `${Number(ym.slice(0, 4))}年${Number(ym.slice(5, 7))}月`;
// 月が終わっているか（その月の最後の日より後の記録がある）
export const monthDone = (ym: string) => rankDays.some((d) => d.slice(0, 7) > ym);
// 12-15 部門会議（独自性）：記録が浅い月は毎日・週間の番付とほぼ同じ並びになる → 月が終わるか記録が MONTH_INDEX_DAYS 日分になるまで noindex
export const MONTH_INDEX_DAYS = 20;
export const monthIndexable = (ym: string) => monthDone(ym) || monthDays(ym).length >= MONTH_INDEX_DAYS;

// ---------- 女優の週間番付（12-19）：prepare.mjs の 4b。発表した週は台帳に固定 ----------
export interface JoyuRow { id: string; name: string; rank: number; points: number; days: number; best: number; bestCid: string; works: number; prev: number | null; weeks: number; top: number; isNew: boolean; reentry: boolean; grade: string; side: string; kadoban: boolean; note: string | null }
export interface WeeklyJoyu { id: string; monday: string; sunday: string; days: string[]; published: string; people: number; rows: JoyuRow[]; titles: Record<string, { title: string; name: string; since: string; kadoban?: boolean }>; notes: Record<string, string> }
export const weeklyJoyu: Record<string, WeeklyJoyu> = model.weeklyJoyu ?? {};
export const joyuWeekPath = (id: string) => `/weekly/${id}/sogo#joyu`;
export const gradeLabel = (row: JoyuRow) => `${row.side} ${row.grade}${row.kadoban ? '（カド番）' : ''}`;
// 女優ごとの週間番付の成績（古い週から）
export const joyuWeeksOf = (id: string) => weeklyIds.map((week) => ({ week, row: weeklyJoyu[week]?.rows.find((r) => r.id === id) })).filter((e): e is { week: string; row: JoyuRow } => Boolean(e.row));

// ---------- 出来事（12-19）：prepare.mjs の 4c。総合番付の記録から拾った「いつ何が起きたか」 ----------
export interface Ev { day: string; kind: 'top' | 'streak' | 'first' | 'best' | 'rise' | 'stay'; cid: string; rank: number; prev: number | null; was?: number; n?: number }
export interface NewsItem extends Ev { tag: string; text: string }
const allEvents: Record<string, Ev[]> = model.events ?? {};
export const eventsOf = (cid: string): Ev[] => allEvents[cid] ?? [];
export const news: Record<string, NewsItem[]> = model.news ?? {};
export const EV_TAG: Record<Ev['kind'], string> = { top: '総合1位', streak: '連続1位', first: '初の番付入り', best: '自己最高位', rise: '急上昇', stay: '番付入り' };
// 年表の1行（主語なし）
export const eventText = (ev: Ev) => {
  const n = (v: number) => v.toLocaleString('ja-JP');
  if (ev.kind === 'top') return `総合1位に${ev.prev ? `（前の記録日は${n(ev.prev)}位）` : ''}`;
  if (ev.kind === 'streak') return `${ev.n}日続けて総合1位`;
  if (ev.kind === 'first') return `総合${ev.rank}位で初の番付入り`;
  if (ev.kind === 'best') return `総合${ev.rank}位・自己最高位（それまでの最高は${ev.was}位）`;
  if (ev.kind === 'rise') return `${n(ev.prev!)}位から総合${ev.rank}位へ`;
  return `総合番付に入って${ev.n}日`;
};
export const eventAnchor = (day: string) => `e-${day}`;
export const newsPath = (item: { cid: string; day: string }) => { const w = workOf(item.cid); return w?.hasPage ? `/v/${w.slug}#${eventAnchor(item.day)}` : undefined; };
// 見出しにする強さ（女優のページの年表に載せる出来事）
export const isBigEvent = (ev: Ev) => ev.kind === 'top' || ev.kind === 'streak' || (ev.kind === 'first' && ev.rank <= 30) || (ev.kind === 'best' && ev.rank <= 10);
