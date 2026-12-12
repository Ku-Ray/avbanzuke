// 番付の計算：毎日の記録（data/archive/YYYY-MM-DD.json.gz＝その日の全作品と FANZA の人気順）→ .cache/model.json
//  ・日ごとの部門別の順位（部門の中で、その日の人気順に並べ直した位置）→ data/banzuke/days/YYYY-MM-DD.json（一度作った日は作り直さない）
//  ・ページを作る作品＝どこかの日・どこかの部門で100位以内（企画・素人だけ200位以内）。台帳 data/banzuke/pages.json（一度載せたら消さない）
//  ・週間番付（月〜日）：各日の部門内順位 r（100位まで）に 101−r を足した合計の大きい順。発表済みの週は data/banzuke/weekly/ に固定（後から変えない）
// 計算の方法は /method にそのまま書いている。ここを変えたら /method も変える
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { slugFor } from './lib/code.mjs';

const DATA = process.env.AV_DATA ?? 'data';
const STORE = `${DATA}/banzuke`;
for (const dir of [STORE, `${STORE}/days`, `${STORE}/weekly`, '.cache']) mkdirSync(dir, { recursive: true });
const readJson = (file, fallback) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback);

export const DEPTS = ['sogo', 'yoyaku', 'shinsaku', 'kikaku', 'vr'];
const DEPTH = { sogo: 100, yoyaku: 100, shinsaku: 100, kikaku: 200, vr: 100 }; // 番付（ページを作る深さ・部門の番付ページの長さ）
const POINT_DEPTH = 100; // 週間の点数を数える深さ（全部門おなじ）
const WEEKLY_SIZE = 100;
const KEEP = 300; // 日の記録に残す部門内の順位の深さ（成績の計算用）

const dayMs = 86_400_000;
const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * dayMs).toISOString().slice(0, 10);
const diffDays = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / dayMs);
const isVR = (work) => /【VR】/.test(work.title) || (work.genres ?? []).some((genre) => String(genre.id) === '6793');
const deptsOf = (work, day) => {
  const list = ['sogo'];
  if (work.date > day) list.push('yoyaku');
  else if (diffDays(work.date, day) <= 30) list.push('shinsaku');
  if (isVR(work)) list.push('vr');
  else if (!work.actresses?.length) list.push('kikaku');
  return list;
};
// ISO 週（月曜はじまり）：2026-12-07 → 2026-w50
export const weekOf = (date) => {
  const d = new Date(`${date}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7;
  const monday = addDays(date, -dow);
  const thursday = new Date(Date.parse(`${monday}T00:00:00Z`) + 3 * dayMs);
  const year = thursday.getUTCFullYear();
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const week1 = Date.UTC(year, 0, 4) - ((jan4.getUTCDay() + 6) % 7) * dayMs;
  const n = Math.floor((thursday.getTime() - week1) / (7 * dayMs)) + 1;
  return { id: `${year}-w${String(n).padStart(2, '0')}`, monday, sunday: addDays(monday, 6) };
};

// ---------- 1. 日の記録 ----------
const archiveDays = readdirSync(`${DATA}/archive`).map((name) => name.match(/^(\d{4}-\d{2}-\d{2})\.json\.gz$/)?.[1]).filter(Boolean).sort();
if (!archiveDays.length) throw new Error('data/archive に記録がない');
const latestDay = archiveDays.at(-1);
const meta = readJson(`${STORE}/works.json`, {}); // ページを作る作品の、最後に見えたときの作品情報（FANZA から消えてもページを残すため）
let latestArchive;
const loadArchive = (day) => JSON.parse(gunzipSync(readFileSync(`${DATA}/archive/${day}.json.gz`)));
const days = {};
for (const day of archiveDays) {
  const file = `${STORE}/days/${day}.json`;
  if (existsSync(file) && day !== latestDay) { days[day] = readJson(file); continue; }
  const list = loadArchive(day);
  if (day === latestDay) latestArchive = list;
  const ranked = list.filter((work) => work.rank && work.floor !== 'videoc').sort((a, b) => a.rank - b.rank);
  const record = { day, total: ranked.length, sogoPos: {}, depts: Object.fromEntries(DEPTS.map((dept) => [dept, []])) };
  ranked.forEach((work, index) => {
    record.sogoPos[work.cid] = index + 1;
    for (const dept of deptsOf(work, day)) if (record.depts[dept].length < KEEP) record.depts[dept].push(work.cid);
  });
  writeFileSync(file, JSON.stringify(record));
  days[day] = record;
}
latestArchive ??= loadArchive(latestDay);
// FANZA の人気順は1日1回（朝）入れ替わる。取得の時刻によっては前の日と同じ並びを記録するので、
// 並び（総合の300位まで）が前の記録と同じ日は数えない（週間の点数を二重にしないため）
const rankDays = [];
for (const day of archiveDays) {
  const prev = rankDays.at(-1);
  if (prev && days[prev].depts.sogo.join() === days[day].depts.sogo.join()) continue;
  rankDays.push(day);
}
const skippedDays = archiveDays.filter((day) => !rankDays.includes(day));

// ---------- 2. ページを作る作品（台帳） ----------
const pages = readJson(`${STORE}/pages.json`, {}); // cid → 初めて番付に入った日
for (const day of rankDays) {
  for (const dept of DEPTS) days[day].depts[dept].slice(0, DEPTH[dept]).forEach((cid) => { pages[cid] ??= day; });
}
writeFileSync(`${STORE}/pages.json`, JSON.stringify(sortKeys(pages)));
function sortKeys(obj) { return Object.fromEntries(Object.entries(obj).sort(([a], [b]) => a.localeCompare(b))); }

// 作品情報：最新の記録にあればそれ。無ければ台帳に残した最後の情報
const KEEP_FIELDS = ['cid', 'title', 'url', 'date', 'minutes', 'actresses', 'directors', 'maker', 'label', 'series', 'genres', 'price', 'listPrice', 'priceFrom', 'deliveries', 'subscription', 'reviewCount', 'reviewAverage', 'image', 'thumb', 'samples', 'movie'];
const latestByCid = new Map(latestArchive.map((work) => [work.cid, work]));
for (const cid of Object.keys(pages)) {
  const work = latestByCid.get(cid);
  if (work) meta[cid] = { ...Object.fromEntries(KEEP_FIELDS.filter((key) => key in work).map((key) => [key, work[key]])), seen: latestDay };
  else if (!meta[cid]) {
    // 古い日の記録から探す（初回だけ）
    for (const day of [...archiveDays].reverse()) {
      const hit = loadArchive(day).find((item) => item.cid === cid);
      if (hit) { meta[cid] = { ...Object.fromEntries(KEEP_FIELDS.filter((key) => key in hit).map((key) => [key, hit[key]])), seen: day }; break; }
    }
  }
}
writeFileSync(`${STORE}/works.json`, JSON.stringify(sortKeys(meta)));

// URL（品番の slug）：AV大全の slugs.json を先に。無い作品は同じ規則で決めて台帳 data/banzuke/slugs.json に残す（一度決めた URL は変えない）
const baseSlugs = readJson(`${DATA}/slugs.json`, {});
const ownSlugs = readJson(`${STORE}/slugs.json`, {});
const taken = new Set([...Object.values(baseSlugs), ...Object.values(ownSlugs)]);
const slugOf = (cid) => {
  if (baseSlugs[cid]) return baseSlugs[cid];
  if (!ownSlugs[cid]) { ownSlugs[cid] = slugFor(cid, taken); taken.add(ownSlugs[cid]); }
  return ownSlugs[cid];
};

// ---------- 3. 部門ごとの日の順位（引きやすい形） ----------
// posOf[day][dept] = Map(cid → 順位)
const posOf = {};
for (const day of rankDays) {
  posOf[day] = {};
  for (const dept of DEPTS) posOf[day][dept] = new Map(days[day].depts[dept].map((cid, index) => [cid, index + 1]));
}

// ---------- 4. 週間番付 ----------
// 発表できる週＝日曜の記録があり、今日（JST）が翌週の月曜以降。12-06（土）だけの週は作らない（最初の週＝2026-w50）
const todayJst = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
const FIRST_WEEK_MONDAY = '2026-12-07';
const weekIds = new Map();
for (const day of rankDays) if (day >= FIRST_WEEK_MONDAY) { const week = weekOf(day); weekIds.set(week.id, week); }
const weekly = {}; // id → { id, monday, sunday, published, depts: { dept: [{cid, rank, points, days, prev, weeks, best, isNew, reentry}] } }
const publishedIds = readdirSync(`${STORE}/weekly`).map((name) => name.replace(/\.json$/, '')).sort();
for (const id of publishedIds) weekly[id] = readJson(`${STORE}/weekly/${id}.json`);
const sortedWeeks = [...weekIds.values()].sort((a, b) => a.monday.localeCompare(b.monday));
for (const week of sortedWeeks) {
  if (weekly[week.id]) continue;
  const weekDays = rankDays.filter((day) => day >= week.monday && day <= week.sunday);
  const complete = archiveDays.includes(week.sunday) && todayJst > week.sunday;
  if (!complete) continue;
  const prevIds = Object.keys(weekly).filter((id) => id < week.id).sort();
  const prev = prevIds.length ? weekly[prevIds.at(-1)] : undefined;
  const chart = { id: week.id, monday: week.monday, sunday: week.sunday, days: weekDays, published: addDays(week.sunday, 1), depts: {} };
  for (const dept of DEPTS) {
    const score = new Map();
    for (const day of weekDays) {
      days[day].depts[dept].slice(0, POINT_DEPTH).forEach((cid, index) => {
        const entry = score.get(cid) ?? { points: 0, days: 0, best: 999 };
        entry.points += POINT_DEPTH + 1 - (index + 1);
        entry.days += 1;
        entry.best = Math.min(entry.best, index + 1);
        score.set(cid, entry);
      });
    }
    // 同点は、週の中の最高位が上 → 番付に入った日が多い → 品番の順
    const rows = [...score.entries()].sort(([ca, a], [cb, b]) => b.points - a.points || a.best - b.best || b.days - a.days || ca.localeCompare(cb)).slice(0, WEEKLY_SIZE);
    const prevRows = new Map((prev?.depts[dept] ?? []).map((row) => [row.cid, row]));
    const everIn = new Map(); // cid → これまでの在位週数・最高位
    for (const id of prevIds) for (const row of weekly[id].depts[dept] ?? []) {
      const e = everIn.get(row.cid) ?? { weeks: 0, best: 999 };
      e.weeks += 1;
      e.best = Math.min(e.best, row.rank);
      everIn.set(row.cid, e);
    }
    chart.depts[dept] = rows.map(([cid, entry], index) => {
      const before = everIn.get(cid);
      return {
        cid,
        rank: index + 1,
        points: entry.points,
        days: entry.days,
        prev: prevRows.get(cid)?.rank ?? null,
        weeks: (before?.weeks ?? 0) + 1,
        best: Math.min(before?.best ?? 999, index + 1),
        isNew: !before,
        reentry: Boolean(before) && !prevRows.has(cid),
      };
    });
  }
  writeFileSync(`${STORE}/weekly/${week.id}.json`, JSON.stringify(chart));
  weekly[week.id] = chart;
}
const weeklyIds = Object.keys(weekly).sort();
// 今週（集計中）の点数：発表前の週の途中経過（トップに「今週の途中」として出すだけ・固定しない）
const currentWeek = weekOf(latestDay);

// ---------- 5. 作品ごとの成績 ----------
const pageCids = Object.keys(pages).filter((cid) => meta[cid]);
// 比べる仲間：最新の記録の日に順位のある全作品（素人フロアを除く）を、発売日・レーベル・メーカーで束ねて総合の順に
const peers = { date: new Map(), label: new Map(), maker: new Map() };
{
  const lastDay = rankDays.at(-1);
  const order = Object.entries(days[lastDay].sogoPos).sort((a, b) => a[1] - b[1]).map(([cid]) => cid);
  for (const cid of order) {
    const work = latestByCid.get(cid);
    if (!work) continue;
    for (const [key, val] of [['date', work.date], ['label', work.label?.id], ['maker', work.maker?.id]]) {
      if (!val) continue;
      const list = peers[key].get(val) ?? [];
      list.push(cid);
      peers[key].set(val, list);
    }
  }
}
const pageSlugs = Object.fromEntries(pageCids.map((cid) => [cid, slugOf(cid)]));
writeFileSync(`${STORE}/slugs.json`, JSON.stringify(sortKeys(ownSlugs)));
const stats = {};
for (const cid of pageCids) {
  const work = meta[cid];
  const record = { depts: {}, series: [] };
  for (const dept of DEPTS) {
    let first, best, inDays = 0;
    for (const day of rankDays) {
      const pos = posOf[day][dept].get(cid);
      if (!pos || pos > DEPTH[dept]) continue;
      inDays += 1;
      if (!first) first = { day, rank: pos };
      if (!best || pos < best.rank) best = { day, rank: pos };
    }
    const weeks = weeklyIds.map((id) => ({ id, row: weekly[id].depts[dept]?.find((row) => row.cid === cid) })).filter((entry) => entry.row);
    const today = posOf[rankDays.at(-1)][dept].get(cid);
    const yesterday = rankDays.length > 1 ? posOf[rankDays.at(-2)][dept].get(cid) : undefined;
    if (first || weeks.length) {
      record.depts[dept] = {
        first, best, days: inDays,
        today: today && today <= DEPTH[dept] ? today : null,
        yesterday: yesterday && yesterday <= DEPTH[dept] ? yesterday : null,
        weeks: weeks.length,
        weekBest: weeks.length ? Math.min(...weeks.map((entry) => entry.row.rank)) : null,
        weekly: weeks.map((entry) => ({ id: entry.id, rank: entry.row.rank })),
      };
    }
  }
  // グラフ：毎日の総合順位（記録に無い日は null）
  record.series = rankDays.map((day) => ({ day, pos: days[day].sogoPos[cid] ?? null, total: days[day].total }));
  // 部門ごとの毎日の順位（記録の深さ KEEP まで・その外は null）
  for (const dept of Object.keys(record.depts)) record.depts[dept].daily = rankDays.map((day) => posOf[day][dept].get(cid) ?? null);
  // 比べた記録（最新の記録の日・総合の並びで）：同じ発売日の中・同じレーベルの中・同じメーカーの中の順位
  const latestPos = days[rankDays.at(-1)].sogoPos[cid];
  const cmp = {};
  if (latestPos) {
    for (const [key, val] of [['date', work.date], ['label', work.label?.id], ['maker', work.maker?.id]]) {
      if (!val || (key !== 'date' && /^[-－ー\s]*$/.test((key === 'label' ? work.label?.name : work.maker?.name) ?? ''))) continue;
      const group = peers[key].get(val) ?? [];
      if (group.length >= 2) cmp[key] = { rank: group.indexOf(cid) + 1, n: group.length };
    }
  }
  // 予約の番付に初めて入ったのは発売の何日前か・発売日の総合順位
  const pre = record.depts.yoyaku?.first;
  if (pre) cmp.preDays = diffDays(pre.day, work.date);
  // 発売日の順位は、発売日（か翌日）の記録があるときだけ（記録より前に発売した作品は出さない）
  const release = rankDays.find((day) => day >= work.date);
  if (release && diffDays(work.date, release) <= 1 && days[release].sogoPos[cid]) cmp.release = { day: release, pos: days[release].sogoPos[cid] };
  record.compare = cmp;
  stats[cid] = record;
}

// ---------- 6. 書き出し ----------
const deptRows = (day, dept, depth) => days[day].depts[dept].slice(0, depth);
// ---------- 6. 女優ごとの記録（ページを作る作品に出ている女優だけ） ----------
// catalog＝最新の記録にある出演作（直近1年＋発売前・素人フロアを除く）・daily＝記録した日ごとの「番付に入っていた作品数」と「総合の最高順位」
const actressFacts = {};
{
  const want = new Set(pageCids.flatMap((cid) => (meta[cid].actresses ?? []).map((a) => String(a.id))));
  const cidsOf = new Map();
  for (const work of latestArchive) {
    if (work.floor === 'videoc') continue;
    for (const a of work.actresses ?? []) {
      const id = String(a.id);
      if (!want.has(id)) continue;
      const list = cidsOf.get(id) ?? [];
      list.push(work.cid);
      cidsOf.set(id, list);
    }
  }
  for (const id of want) {
    const cids = cidsOf.get(id) ?? [];
    const daily = rankDays.map((day) => {
      let inN = 0, best = null;
      for (const cid of cids) {
        if (DEPTS.some((dept) => (posOf[day][dept].get(cid) ?? 999) <= DEPTH[dept])) inN += 1;
        const pos = days[day].sogoPos[cid];
        if (pos && (best === null || pos < best)) best = pos;
      }
      return { inN, best };
    });
    const lastPos = cids.map((cid) => [cid, days[rankDays.at(-1)].sogoPos[cid]]).filter(([, pos]) => pos).sort((x, y) => x[1] - y[1]);
    actressFacts[id] = { catalog: cids.length, ranked: lastPos.length, daily };
  }
}

const model = {
  builtAt: new Date().toISOString(),
  today: todayJst,
  latestDay: rankDays.at(-1), // 最新の並びを記録した日
  fetchedDay: latestDay, // 最後に取得した日
  prevDay: rankDays.length > 1 ? rankDays.at(-2) : null,
  firstDay: rankDays[0],
  rankDays,
  skippedDays,
  totals: Object.fromEntries(rankDays.map((day) => [day, days[day].total])),
  depth: DEPTH,
  pointDepth: POINT_DEPTH,
  pages,
  slugs: pageSlugs,
  works: Object.fromEntries(pageCids.map((cid) => [cid, meta[cid]])),
  stats,
  actressFacts,
  // 今日と前日の部門別の番付（番付の深さまで）
  daily: Object.fromEntries([rankDays.at(-1), rankDays.at(-2)].filter(Boolean).map((day) => [day, Object.fromEntries(DEPTS.map((dept) => [dept, deptRows(day, dept, DEPTH[dept])]))])),
  weekly,
  weeklyIds,
  currentWeek: { ...currentWeek, days: rankDays.filter((day) => day >= currentWeek.monday && day <= currentWeek.sunday && day >= FIRST_WEEK_MONDAY) },
  // 今日の「今週発売」の候補（総合の300位以内から・今週の月〜日に発売）
  thisWeekRelease: days[rankDays.at(-1)].depts.sogo.filter((cid) => {
    const work = latestByCid.get(cid);
    return work && work.date >= currentWeek.monday && work.date <= currentWeek.sunday;
  }),
  latestWorks: Object.fromEntries(DEPTS.flatMap((dept) => deptRows(rankDays.at(-1), dept, DEPTH[dept])).concat(days[rankDays.at(-1)].depts.sogo).map((cid) => [cid, latestByCid.get(cid)]).filter(([, work]) => work).map(([cid, work]) => [cid, Object.fromEntries(KEEP_FIELDS.filter((key) => key in work).map((key) => [key, work[key]]))])),
};
writeFileSync('.cache/model.json', JSON.stringify(model));
const counts = DEPTS.map((dept) => `${dept} ${pageCids.filter((cid) => stats[cid].depts[dept]?.first).length}`).join('・');
console.log(`prepare: 記録 ${rankDays[0]}〜${rankDays.at(-1)}（${rankDays.length}日・同じ並びで数えない日 ${skippedDays.join(',') || 'なし'}）・作品ページ ${pageCids.length}（${counts}）・週間 ${weeklyIds.join(',') || 'まだ無し'}`);
