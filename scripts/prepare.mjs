// 番付の計算：毎日の記録（data/archive/YYYY-MM-DD.json.gz＝その日の全作品と FANZA の人気順）→ .cache/model.json
//  ・日ごとの部門別の順位（部門の中で、その日の人気順に並べ直した位置）→ data/banzuke/days/YYYY-MM-DD.json（一度作った日は作り直さない）
//  ・ページを作る作品＝どこかの日・どこかの部門で100位以内（企画・素人だけ200位以内）。台帳 data/banzuke/pages.json（一度載せたら消さない）
//  ・週間番付（月〜日）：各日の部門内順位 r（100位まで）に 101−r を足した合計の大きい順。発表済みの週は data/banzuke/weekly/ に固定（後から変えない）
// 計算の方法は /method にそのまま書いている。ここを変えたら /method も変える
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { codeOf, slugFor } from './lib/code.mjs';

const DATA = process.env.AV_DATA ?? 'data';
const STORE = `${DATA}/banzuke`;
for (const dir of [STORE, `${STORE}/days`, `${STORE}/weekly`, `${STORE}/weekly-joyu`, `${STORE}/news`, '.cache']) mkdirSync(dir, { recursive: true });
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
const daysIn = (dir, re) => (existsSync(dir) ? readdirSync(dir) : []).map((name) => name.match(re)?.[1]).filter(Boolean).sort();
// 元の記録（archive）は直近14日ぶんしか残らない。それより前の日は台帳 days/ から読む（読まないと、いちばん古い日が毎日1日ずつ落ちて推移・初めて・自己最高が狂う）
const sourceDays = daysIn(`${DATA}/archive`, /^(\d{4}-\d{2}-\d{2})\.json\.gz$/);
const archiveDays = [...new Set([...sourceDays, ...daysIn(`${STORE}/days`, /^(\d{4}-\d{2}-\d{2})\.json$/).filter((day) => day <= sourceDays.at(-1))])].sort();
if (!sourceDays.length) throw new Error('data/archive に記録がない');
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
    for (const day of [...sourceDays].reverse()) {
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
// ---------- 4b. 女優の週間番付（12-19）----------
// その週に記録した日ごとの総合番付（100位まで）の出演作（FANZA に記載の出演者が JOYU_CAST_MAX 人まで）の点数（101−順位）を女優ごとに足す。
// 発表した週は data/banzuke/weekly-joyu/ に固定（後から変えない）。地位：横綱・大関は複数の週の成績で決め、残りを週の順位の順に 関脇2・小結2・前頭。
//  大関＝OZEKI_WEEKS 週続けて OZEKI_TOP 位以内で昇進。OZEKI_TOP 位の外が1回で「カド番」、2回続くと陥落。横綱＝大関として2週続けて1位（陥落なし）
// 名前を外す依頼があった女優は src/joyu_block.json（女優の id）に足す。/method に同じ内容を書いている
const JOYU_CAST_MAX = 3;
const JOYU_SIZE = 100;
const OZEKI_TOP = 10;
const OZEKI_WEEKS = 3;
const joyuBlock = new Set(readJson('src/joyu_block.json', []).map(String));
const weeklyJoyu = {};
for (const id of weeklyIds) {
  const file = `${STORE}/weekly-joyu/${id}.json`;
  if (existsSync(file)) { weeklyJoyu[id] = readJson(file); continue; }
  const week = weekly[id];
  if (week.days.some((day) => !days[day])) continue; // 日の記録が手元に無い週は作れない
  const score = new Map();
  for (const day of week.days) {
    days[day].depts.sogo.slice(0, POINT_DEPTH).forEach((cid, index) => {
      const cast = meta[cid]?.actresses ?? [];
      if (!cast.length || cast.length > JOYU_CAST_MAX) return;
      for (const a of cast) {
        const key = String(a.id);
        if (joyuBlock.has(key)) continue;
        const e = score.get(key) ?? { id: key, name: a.name, points: 0, daySet: new Set(), best: 999, bestCid: cid, works: new Set() };
        e.points += POINT_DEPTH - index;
        e.daySet.add(day);
        if (index + 1 < e.best) { e.best = index + 1; e.bestCid = cid; }
        e.works.add(cid);
        score.set(key, e);
      }
    });
  }
  const all = [...score.values()].sort((a, b) => b.points - a.points || a.best - b.best || b.daySet.size - a.daySet.size || a.id.localeCompare(b.id));
  const rankOf = new Map(all.map((e, index) => [e.id, index + 1]));
  const prevIds = Object.keys(weeklyJoyu).filter((x) => x < id).sort();
  const prev = prevIds.length ? weeklyJoyu[prevIds.at(-1)] : undefined;
  const prevRank = new Map((prev?.rows ?? []).map((row) => [row.id, row.rank]));
  const everIn = new Map();
  for (const x of prevIds) for (const row of weeklyJoyu[x].rows) {
    const e = everIn.get(row.id) ?? { weeks: 0, best: 999 };
    e.weeks += 1; e.best = Math.min(e.best, row.rank);
    everIn.set(row.id, e);
  }
  // 称号（横綱・大関）：前の週の状態から進める
  const titles = {};
  const notes = {}; // id → この週の知らせ（昇進・カド番・陥落）
  for (const [aid, st] of Object.entries(prev?.titles ?? {})) {
    const r = rankOf.get(aid);
    if (st.title === 'yokozuna') { titles[aid] = st; continue; }
    if (r === 1 && prev.rows[0]?.id === aid && st.since < prev.id) { titles[aid] = { title: 'yokozuna', name: st.name, since: id }; notes[aid] = '横綱昇進'; }
    else if (r && r <= OZEKI_TOP) titles[aid] = { ...st, kadoban: false };
    else if (!st.kadoban) { titles[aid] = { ...st, kadoban: true }; notes[aid] = 'カド番'; }
    else notes[aid] = '大関から陥落';
  }
  const lastIds = prevIds.slice(-(OZEKI_WEEKS - 1));
  if (lastIds.length === OZEKI_WEEKS - 1) {
    for (const e of all.slice(0, OZEKI_TOP)) {
      if (titles[e.id] || notes[e.id]) continue;
      if (lastIds.every((x) => weeklyJoyu[x].rows.some((row) => row.id === e.id && row.rank <= OZEKI_TOP))) { titles[e.id] = { title: 'ozeki', name: e.name, since: id, kadoban: false }; notes[e.id] = '大関昇進'; }
    }
  }
  const sideCount = {};
  let plain = 0;
  const rows = all.slice(0, JOYU_SIZE).map((e, index) => {
    const before = everIn.get(e.id);
    const t = titles[e.id]?.title;
    let grade;
    if (t) grade = t === 'yokozuna' ? '横綱' : '大関';
    else { grade = plain < 2 ? '関脇' : plain < 4 ? '小結' : `前頭${Math.floor((plain - 4) / 2) + 1}枚目`; plain += 1; }
    const key = grade.startsWith('前頭') ? '前頭' : grade;
    sideCount[key] = (sideCount[key] ?? 0) + 1;
    return {
      id: e.id, name: e.name, rank: index + 1, points: e.points, days: e.daySet.size, best: e.best, bestCid: e.bestCid, works: e.works.size,
      prev: prevRank.get(e.id) ?? null, weeks: (before?.weeks ?? 0) + 1, top: Math.min(before?.best ?? 999, index + 1),
      isNew: !before, reentry: Boolean(before) && !prevRank.has(e.id),
      grade, side: sideCount[key] % 2 === 1 ? '東' : '西', kadoban: Boolean(titles[e.id]?.kadoban), note: notes[e.id] ?? null,
    };
  });
  const chart = { id, monday: week.monday, sunday: week.sunday, days: week.days, published: week.published, people: all.length, rows, titles, notes };
  writeFileSync(file, JSON.stringify(chart));
  weeklyJoyu[id] = chart;
}

// ---------- 4c. 出来事（12-19）：総合番付（100位まで）の記録から、作品ごとの「いつ何が起きたか」を拾う ----------
// kind：top＝総合1位になった／streak＝続けて1位（STREAK_MARKS 日）／first＝記録の中で初めて総合番付に入った／best＝自己最高位（BEST_TOP 位以内）／rise＝RISE_GAP 位以上あがって RISE_TOP 位以内／stay＝番付入りの日数の節目
// ニュース（トップと週間番付に出す見出し）：強さの順（top・streak → first・best → rise → stay）に1日3本まで・同じ作品と同じ女優は1日1本。一度決めた日は data/banzuke/news/ に固定
const STREAK_MARKS = [3, 5, 7, 10, 14, 21, 30, 50, 100];
const STAY_MARKS = [7, 10, 14, 21, 30, 50, 100, 200, 365];
const BEST_TOP = 30, NEWS_FIRST_TOP = 30, NEWS_BEST_TOP = 10, RISE_GAP = 30, RISE_TOP = 50, NEWS_MAX = 3;
const STRENGTH = { top: 1, streak: 1, first: 2, best: 2, rise: 3, stay: 4 };
const eventsByCid = {};
const eventsByDay = {};
{
  const bestSoFar = new Map();
  const inDays = new Map();
  let top1 = null, run = 0;
  rankDays.forEach((day, n) => {
    const list = days[day].depts.sogo.slice(0, DEPTH.sogo);
    const dayEvents = [];
    if (n > 0) {
      const prevPos = days[rankDays[n - 1]].sogoPos;
      list.forEach((cid, index) => {
        const rank = index + 1;
        const prev = prevPos[cid] ?? null;
        const was = bestSoFar.get(cid);
        const push = (kind, extra = {}) => dayEvents.push({ day, kind, cid, rank, prev, ...extra });
        if (rank === 1 && cid !== top1) push('top');
        if (rank === 1 && cid === top1 && STREAK_MARKS.includes(run + 1)) push('streak', { n: run + 1 });
        if (was === undefined) { if (rank !== 1) push('first'); }
        else if (rank < was && rank <= BEST_TOP && rank !== 1) push('best', { was });
        if (was !== undefined && prev && prev - rank >= RISE_GAP && rank <= RISE_TOP && rank !== 1) push('rise');
        if (STAY_MARKS.includes((inDays.get(cid) ?? 0) + 1)) push('stay', { n: (inDays.get(cid) ?? 0) + 1 });
      });
    }
    run = list[0] === top1 ? run + 1 : 1;
    top1 = list[0];
    list.forEach((cid, index) => {
      bestSoFar.set(cid, Math.min(bestSoFar.get(cid) ?? 999, index + 1));
      inDays.set(cid, (inDays.get(cid) ?? 0) + 1);
    });
    eventsByDay[day] = dayEvents;
    for (const ev of dayEvents) (eventsByCid[ev.cid] ??= []).push(ev);
  });
}
const castNames = (cid) => { const cast = meta[cid]?.actresses ?? []; return cast.length && cast.length <= JOYU_CAST_MAX ? cast.filter((a) => !joyuBlock.has(String(a.id))).map((a) => a.name) : []; };
const headlineOf = (ev) => {
  const who = `${castNames(ev.cid).join('・')}${castNames(ev.cid).length ? ' ' : ''}${codeOf(ev.cid)}`;
  const upcoming = (meta[ev.cid]?.date ?? '') > ev.day ? '（発売前）' : '';
  if (ev.kind === 'top') return { tag: '総合1位', text: `${who} が総合1位に${ev.prev ? `（前の記録日は${ev.prev.toLocaleString('ja-JP')}位）` : ''}${upcoming}` };
  if (ev.kind === 'streak') return { tag: '連続1位', text: `${who} が${ev.n}日続けて総合1位` };
  if (ev.kind === 'first') return { tag: '初の番付入り', text: `${who} が総合${ev.rank}位で初の番付入り${upcoming}` };
  if (ev.kind === 'best') return { tag: '自己最高位', text: `${who} が総合${ev.rank}位、自己最高位（これまでの最高は${ev.was}位）` };
  if (ev.kind === 'rise') return { tag: '急上昇', text: `${who} が${ev.prev.toLocaleString('ja-JP')}位から総合${ev.rank}位へ` };
  return { tag: '番付入り', text: `${who} が総合番付に${ev.n}日` };
};
const news = {};
for (const day of rankDays.slice(1)) {
  const file = `${STORE}/news/${day}.json`;
  if (existsSync(file)) { news[day] = readJson(file); continue; }
  const pool = eventsByDay[day]
    .filter((ev) => (ev.kind !== 'first' || ev.rank <= NEWS_FIRST_TOP) && (ev.kind !== 'best' || ev.rank <= NEWS_BEST_TOP))
    .sort((a, b) => STRENGTH[a.kind] - STRENGTH[b.kind] || a.rank - b.rank);
  const picked = [];
  const usedCid = new Set(), usedCast = new Set();
  for (const ev of pool) {
    if (picked.length >= NEWS_MAX) break;
    if (picked.length >= 1 && STRENGTH[ev.kind] > 2) break; // 2本目からは強い出来事だけ
    const cast = (meta[ev.cid]?.actresses ?? []).map((a) => String(a.id));
    if (usedCid.has(ev.cid) || cast.some((a) => usedCast.has(a))) continue;
    usedCid.add(ev.cid); cast.forEach((a) => usedCast.add(a));
    picked.push({ ...ev, ...headlineOf(ev) });
  }
  // 自動の検査：見出しの順位が台帳の数字と合っているか（合わなければ止める）
  for (const item of picked) if (days[day].sogoPos[item.cid] !== item.rank) throw new Error(`news ${day}: ${item.cid} の順位が台帳と合わない`);
  // 今日の分は、週間と同じく日が変わってから固定する（朝の取得がやり直しになる日があるため）
  if (day < latestDay || todayJst > day) writeFileSync(file, JSON.stringify(picked));
  news[day] = picked;
}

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

// ---------- 7. 投稿用の画像の元（scripts/cards.py が絵にする・文字と順位だけ） ----------
// news＝直近7日の番付ニュース・joyu＝いちばん新しい発表済みの週の女優番付（番付表1枚＋1人1枚の番付カード）
// 画像と投稿の文は dist/cards/ に出す（毎回作り直す・台帳ではない）。広告リンクは付けない
// リンク（withLink）：番付ニュース・女優番付の表・週間番付には付ける（12-20 Ray「ニュースなのでリンクが無いと何か分からない」）。今日の番付・番付カードは付けない（拡散の役）。
//  「拡散して・リプして」とねだる文・作品の題名・メンションは入れない（決まりと理由はブリーフ）
{
  const ORIGIN = 'https://avbanzuke.com';
  const md = (day) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
  const jp = (day) => `${Number(day.slice(0, 4))}年${Number(day.slice(5, 7))}月${Number(day.slice(8, 10))}日`;
  const num = (n) => n.toLocaleString('ja-JP');
  const lineOf = (ev) => {
    if (ev.kind === 'top') return ev.prev ? `前の記録日 ${num(ev.prev)}位 → 総合 1位` : '総合 1位';
    if (ev.kind === 'streak') return `${ev.n}日続けて 総合 1位`;
    if (ev.kind === 'first') return `総合 ${ev.rank}位で初の番付入り`;
    if (ev.kind === 'best') return `総合 ${ev.rank}位（これまでの最高 ${ev.was}位）`;
    if (ev.kind === 'rise') return `${num(ev.prev)}位 → 総合 ${ev.rank}位`;
    return `総合番付に ${ev.n}日`;
  };
  // 投稿の文（12-20）：1行目＝【何が起きたか】＋だれの何、2行目＝数字の動き、3行目＝画像に無い事実（発売日）。題名・ねだる文・リンクは入れない
  const whoOf = (cid) => [castNames(cid).join('・'), codeOf(cid)].filter(Boolean).join(' ');
  const releaseOf = (cid, day) => {
    const date = (meta[cid]?.date ?? '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return '';
    const gap = Math.round((Date.parse(day) - Date.parse(date)) / 86400000);
    if (gap < 0) return `発売は${md(date)}。予約の段階での順位です。`;
    if (gap === 0) return '今日が発売日です。';
    if (gap <= 60) return `発売から${gap}日目。`;
    return `発売は${Number(date.slice(0, 4))}年${Number(date.slice(5, 7))}月。`;
  };
  const postOf = (ev, day) => {
    const who = whoOf(ev.cid);
    const body = ev.kind === 'top' ? [`【総合1位】${who}`, !ev.prev ? '総合番付の1位に立ちました。' : ev.prev <= 10 ? `前の記録日の${ev.prev}位から、1位に上がりました。` : `前の記録日の${num(ev.prev)}位から、一気に1位へ。`]
      : ev.kind === 'streak' ? [`【${ev.n}日連続1位】${who}`, `総合番付の1位を${ev.n}日続けて守っています。`]
      : ev.kind === 'first' ? [`【初の番付入り】${who}`, `総合${ev.rank}位で初めて番付に入りました。${ev.prev ? `前の記録日は${num(ev.prev)}位。` : ''}`]
      : ev.kind === 'best' ? [`【自己最高位】${who}`, `総合${ev.rank}位。これまでの最高${ev.was}位を塗り替えました。`]
      : ev.kind === 'rise' ? [`【急上昇】${who}`, `${num(ev.prev)}位から総合${ev.rank}位へ、${num(ev.prev - ev.rank)}位アップ。`]
      : [`【番付入り${ev.n}日】${who}`, `総合番付（100位まで）に入って${ev.n}日になりました。`];
    return `${body[0]}\n${body[1]}${releaseOf(ev.cid, day)}\n\n${md(day)}の総合番付・全${num(days[day].total)}作品の中の順位（AV番付調べ）`;
  };
  const profiles = readJson(`${DATA}/actresses.json`, { actresses: {} }).actresses ?? {};
  const photoOf = (id) => profiles[id]?.image ?? null;
  // 作品の出演者（3人まで）の写真。出演者名の無い作品（企画）は写真なし
  const photosOf = (cid) => { const cast = meta[cid]?.actresses ?? []; return cast.length && cast.length <= JOYU_CAST_MAX ? cast.filter((a) => !joyuBlock.has(String(a.id))).map((a) => photoOf(String(a.id))).filter(Boolean) : []; };
  const items = [];
  for (const day of Object.keys(news).sort().slice(-7)) {
    news[day].forEach((ev, index) => {
      const link = `${ORIGIN}${pageSlugs[ev.cid] ? `/v/${pageSlugs[ev.cid]}#e-${day}` : '/#news'}`;
      items.push({
        type: 'news', file: `news/${day}-${index + 1}.png`, day, order: index + 1, tag: ev.tag, names: castNames(ev.cid), images: photosOf(ev.cid), code: codeOf(ev.cid), line: lineOf(ev),
        head: `${jp(day)}　総合番付${(meta[ev.cid]?.date ?? '') > day ? '　発売前の作品' : ''}`,
        text: `${postOf(ev, day)}\n${link}`, link, withLink: true,
      });
    });
  }
  // 毎日の総合番付 上位10（確定した一覧1枚。本文は上位3作＋「4位からは画像に」）
  rankDays.forEach((day, n) => {
    if (n === 0 || n < rankDays.length - 7) return;
    const prevPos = days[rankDays[n - 1]].sogoPos;
    const rows = days[day].depts.sogo.slice(0, 10).map((cid, index) => {
      const prev = prevPos[cid] ?? null;
      // 画像の行：出演者3人までは全員の名前、4人以上は1人目＋「ほか」、記載なしは「企画作品」「VR作品」（メーカー名は語が選べないので出さない）。写真は1人目
      const cast = (meta[cid]?.actresses ?? []).filter((x) => !joyuBlock.has(String(x.id)));
      const name = !cast.length ? ((meta[cid]?.genres ?? []).some((g) => /VR専用/.test(g.name)) ? 'VR作品' : '企画作品') : cast.length <= JOYU_CAST_MAX ? cast.map((x) => x.name.replace(/（.*?）/g, '')).join('・') : `${cast[0].name.replace(/（.*?）/g, '')} ほか`;
      const badge = (meta[cid]?.genres ?? []).some((g) => /VR専用/.test(g.name)) ? 'VR' : cast.length ? '' : '企画';
      return { rank: index + 1, image: cast.length ? photoOf(String(cast[0].id)) : null, name, noCast: !cast.length, badge, code: codeOf(cid), who: [castNames(cid).join('・'), codeOf(cid)].filter(Boolean).join('　'), move: prev === null ? '初' : prev === index + 1 ? '変わらず' : `前回 ${num(prev)}位` , up: prev === null || prev > index + 1 };
    });
    const outside = days[day].depts.sogo.slice(0, 10).filter((cid) => (prevPos[cid] ?? 9999) > 100).length;
    items.push({
      type: 'daily', file: `daily/${day}.png`, day, head: `${jp(day)}　総合番付 上位10`, rows,
      text: `【${md(day)}の番付】総合1位は ${rows[0].who.replace('　', ' ')}\n\n${rows.slice(1, 3).map((r) => `${r.rank}位 ${r.who.replace('　', ' ')}`).join('\n')}\n\n${outside ? `上位10のうち${outside}作が、前の記録日は100位の外でした。` : '上位10は前の記録日も100位以内の顔ぶれです。'}4位からは画像で。\n全${num(days[day].total)}作品の中の順位（AV番付調べ）`, link: `${ORIGIN}/banzuke/sogo`,
    });
  });
  // 週間番付（作品・総合）上位10。いちばん新しい発表済みの週。絵の型は「今日の番付」と同じ
  const wid = weeklyIds.filter((x) => weekly[x].published && weekly[x].depts?.sogo?.length).at(-1);
  if (wid) {
    const week = weekly[wid];
    const range = `${md(week.monday)}〜${md(week.sunday)}`;
    const rows = week.depts.sogo.slice(0, 10).map((r) => {
      const cid = r.cid;
      const cast = (meta[cid]?.actresses ?? []).filter((x) => !joyuBlock.has(String(x.id)));
      const name = !cast.length ? ((meta[cid]?.genres ?? []).some((g) => /VR専用/.test(g.name)) ? 'VR作品' : '企画作品') : cast.length <= JOYU_CAST_MAX ? cast.map((x) => x.name.replace(/（.*?）/g, '')).join('・') : `${cast[0].name.replace(/（.*?）/g, '')} ほか`;
      const badge = (meta[cid]?.genres ?? []).some((g) => /VR専用/.test(g.name)) ? 'VR' : cast.length ? '' : '企画';
      return { rank: r.rank, image: cast.length ? photoOf(String(cast[0].id)) : null, name, noCast: !cast.length, badge, code: codeOf(cid), who: whoOf(cid), points: r.points,
        move: r.isNew ? '初登場' : r.reentry ? '返り咲き' : r.prev === r.rank ? '先週と同じ' : `先週 ${r.prev}位`, up: r.isNew || r.reentry || r.prev > r.rank };
    });
    const fresh = week.depts.sogo.slice(0, 10).filter((r) => r.isNew).length;
    items.push({
      type: 'weekly', file: `weekly/${wid}.png`, week: wid, label: '週間番付', head: `${range} の週　総合 上位10`, note: '100位まではサイトの週間番付に', rows,
      text: `【週間番付】${range}の週\n\n${rows.slice(0, 3).map((r) => `${r.rank}位 ${r.who}（${num(r.points)}点）`).join('\n')}\n\n${fresh && fresh < rows.length ? `上位10のうち${fresh}作が初登場。` : ''}毎日の順位を点数にして1週間ぶん足した番付です。100位まではこちら（AV番付調べ）\n${ORIGIN}/weekly/${wid}/sogo`, link: `${ORIGIN}/weekly/${wid}/sogo`, withLink: true,
    });
  }
  const joyuIds = Object.keys(weeklyJoyu).sort();
  const jid = joyuIds.at(-1);
  // 女優の写真（FANZA の女優情報の画像・サイトの女優ページと同じもの）。画像に入れるかは cards.py の CARDS_PHOTO で切り替える
  if (jid) {
    const chart = weeklyJoyu[jid];
    const range = `${md(chart.monday)}〜${md(chart.sunday)}`;
    const head = `AV番付　女優番付　${range} の週`;
    const priorBest = new Map();
    for (const x of joyuIds.slice(0, -1)) for (const row of weeklyJoyu[x].rows) priorBest.set(row.id, Math.min(priorBest.get(row.id) ?? 999, row.rank));
    const firstWeek = joyuIds.length === 1; // 記録の最初の週は全員が「初」なので印は「番付入り」
    const page = `${ORIGIN}/weekly/${jid}/sogo`;
    items.push({
      type: 'table', file: `joyu/${jid}.png`, week: jid, head, rows: chart.rows.slice(0, 10).map((r) => ({ name: r.name, image: photoOf(r.id), grade: r.grade.replace(/\d+枚目$/, ''), side: r.side, rank: r.rank, points: r.points })),
      text: `【女優番付】${range}の週\n\n${chart.rows.slice(0, 3).map((r) => `${r.rank}位 ${r.name}（${r.side}${r.grade.replace(/\d+枚目$/, '')}・${num(r.points)}点）`).join('\n')}\n\n${chart.rows.some((r) => /横綱|大関/.test(r.grade)) ? '' : '横綱・大関は何週も続けた成績で決まるため、まだ空位です。'}100位までと地位の決め方はこちら（AV番付調べ）\n${page}#joyu`, link: `${page}#joyu`, withLink: true,
    });
    for (const r of chart.rows) {
      const stamp = r.note === '横綱昇進' || r.note === '大関昇進' ? r.note : firstWeek ? '番付入り' : r.isNew ? '初の番付' : r.reentry ? '返り咲き' : r.rank < (priorBest.get(r.id) ?? 999) ? '自己最高' : '番付入り';
      const link = `${page}#joyu-${r.id}`;
      items.push({
        type: 'joyu', file: `joyu/${jid}-${r.id}.png`, week: jid, id: r.id, head, name: r.name, image: photoOf(r.id), grade: `${r.side} ${r.grade}${r.kadoban ? '（カド番）' : ''}`, stamp, good: stamp !== '番付入り',
        main: `週間 ${r.rank}位　${num(r.points)}点`, sub: `総合100位以内に ${r.works}作品・最高${r.best}位・${chart.days.length}日のうち${r.days}日 番付入り`,
        text: `${{ 横綱昇進: `【横綱昇進】${r.name}さん`, 大関昇進: `【大関昇進】${r.name}さん`, 初の番付: `【初の番付入り】${r.name}さん`, 返り咲き: `【返り咲き】${r.name}さん`, 自己最高: `【自己最高】${r.name}さん` }[stamp] ?? `【女優番付】${r.name}さん`}\n${r.side}${r.grade}・週間${r.rank}位（${num(r.points)}点）。総合100位以内に${r.works}作品、最高は${r.best}位でした。\n\n${range}の週の女優番付（AV番付調べ）`, link,
      });
    }
  }
  // ---------- 7b. 記事型（12-20）：順位表ではなく「切り口のあるニュース」。投稿に使うのはこの型だけ ----------
  // 切り口：rookie＝デビュー1年以内の新人の番付入り・自己最高／old＝発売から3か月以上の作品が上位10へ／top＝首位交代／rise＝100位以上あがって上位10／dominate＝1人で100位以内に3作品以上（前の記録より増えた日）
  // 主役は出演1人の作品だけ（顔写真1枚の型）。数字は記録のまま。「初めて」は「記録を始めた日以降で」を必ず付ける。題名・行為の語・ねだる文は入れない
  // weekly＝月曜に出す女優番付の発表（この1本だけリンクを付ける）
  {
    const clean = (name) => name.replace(/（.*?）/g, '');
    const mdJ = (day) => `${Number(day.slice(5, 7))}月${Number(day.slice(8, 10))}日`;
    const weight = (text) => { let n = 0; for (const ch of text.replace(/https?:\/\/\S+/g, () => { n += 23; return ''; })) n += ch.codePointAt(0) < 0x1100 ? 1 : 2; return n; };
    const monthsBetween = (from, to) => (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)); // 暦の月の差（5月→12月＝7か月）
    const okPhoto = (id) => { const url = photoOf(id); return url && !/noimage|now_printing/.test(url) ? url : null; };
    // デビュー日：ジャンル「デビュー作品」・出演1人の作品の発売日。その人のいちばん古い出演作であるときだけ（移籍・改名の「デビュー」を新人と数えない）。記録は直近1年ぶん
    const debut = new Map(), firstWork = new Map(), catalog = new Map();
    for (const work of latestArchive) {
      if (work.floor === 'videoc') continue;
      const date = (work.date ?? '').slice(0, 10);
      const cast = work.actresses ?? [];
      for (const a of cast) {
        const id = String(a.id);
        catalog.set(id, (catalog.get(id) ?? 0) + 1);
        if (/^\d{4}-\d{2}-\d{2}$/.test(date) && (!firstWork.has(id) || date < firstWork.get(id))) firstWork.set(id, date);
      }
      if (cast.length === 1 && /^\d{4}-\d{2}-\d{2}$/.test(date) && (work.genres ?? []).some((g) => g.name === 'デビュー作品')) {
        const id = String(cast[0].id);
        if (!debut.has(id) || date < debut.get(id)) debut.set(id, date);
      }
    }
    for (const [id, date] of debut) if (firstWork.get(id) !== date) debut.delete(id);
    const isDebutWork = (cid) => (meta[cid]?.genres ?? []).some((g) => g.name === 'デビュー作品');
    const jid = Object.keys(weeklyJoyu).sort().at(-1);
    const joyuRow = (id) => (jid ? weeklyJoyu[jid].rows.find((r) => String(r.id) === id) : null);
    const countIn = (day) => {
      const map = new Map();
      days[day].depts.sogo.slice(0, 100).forEach((cid, index) => {
        const cast = meta[cid]?.actresses ?? [];
        if (!cast.length || cast.length > JOYU_CAST_MAX) return;
        for (const a of cast) {
          const id = String(a.id);
          const entry = map.get(id) ?? { n: 0, best: index + 1, cid, name: clean(a.name) };
          entry.n += 1;
          map.set(id, entry);
        }
      });
      return map;
    };
    const seriesOf = (cid, day) => rankDays.slice(0, rankDays.indexOf(day) + 1).slice(-9).map((d) => ({ day: d, pos: days[d].sogoPos[cid] ?? null }));
    // 文：見出し＋書き出し＋事実を、字数（全角140字相当＝280）に入るところまで足す
    // 投稿の文（12-20 改）：見出し → 1段落目＝書き出し＋順位の動き → 2段落目＝締めの一文（その出来事の位置づけ）→ 入るだけの追加の事実
    // 同じ数字を言い直すだけの文（「全◯作品の中での◯位となった」）は入れない。字数（全角140字相当＝280）を超えるなら後ろから落とす
    const postText = (tag, head, paras, extras, name, tail = '') => {
      const end = `${tail ? `\n\n${tail}` : ''}\n\n#${name.replace(/[\s・]/g, '')}`;
      const make = () => `【${tag}】${head}${end}`; // 12-21 Ray：文は【引く言葉】＋1文だけ（数字や経緯は画像に任せる）
      let list = paras.filter(Boolean);
      // 入りきらないときは、最後の段落の行を後ろから落とす（段落が空になったら段落ごと）
      while (list.length > 1 && weight(make(list)) > 280) { const lines = list.at(-1).split('\n').slice(0, -1); list = lines.length ? [...list.slice(0, -1), lines.join('\n')] : list.slice(0, -1); }
      for (const fact of extras) { const next = [...list.slice(0, -1), list.at(-1) + fact]; if (list.length < 2 || weight(make(next)) > 280) break; list = next; }
      return make(list);
    };
    const approx = (n) => { const sen = Math.round(n / 1000); return `約${Math.floor(sen / 10)}万${sen % 10 ? `${sen % 10}千` : ''}`; };
    // 画像の本文：書き出し＋事実2つまでを1段落、残り2つまでを2段落目（全体で150字くらいまで）
    const imageBody = (lead, facts) => {
      const paras = [lead, ''];
      let total = lead.length;
      facts.forEach((fact, index) => {
        if (index >= 4 || total + fact.length > 150) return;
        paras[index < 2 ? 0 : 1] += fact;
        total += fact.length;
      });
      return paras.filter(Boolean).join('\n');
    };

    const xLedgerPath = `${DATA}/banzuke/x-posted.json`;
    const xLedger = readJson(xLedgerPath, {});
    const xFixed = { '2026-12-20': { first: 'top', heroes: ['1099472'] } }; // 手で出した日（この日に実際に出したのは首位交代の1本だけ）
    Object.assign(xLedger, xFixed);
    for (const day of rankDays.slice(process.env.CARDS_ALL ? -30 : -2)) {
      const n = rankDays.indexOf(day);
      if (n === 0) continue;
      const prevDay = rankDays[n - 1];
      const before = diffDays(prevDay, day) === 1 ? '前の日' : '前の記録日';
      const total = days[day].total;
      const counts = countIn(day), prevCounts = countIn(prevDay);
      const top3 = days[day].depts.sogo.slice(0, 3).map((cid, index) => {
        const cast = (meta[cid]?.actresses ?? []).filter((a) => !joyuBlock.has(String(a.id)));
        const vr = (meta[cid]?.genres ?? []).some((g) => /VR専用/.test(g.name));
        return { rank: index + 1, cid, named: cast.length > 0 && cast.length <= JOYU_CAST_MAX, name: !cast.length ? (vr ? 'VR作品' : '企画作品') : `${clean(cast[0].name)}${cast.length > 1 ? ' ほか' : ''}`, image: cast.length ? okPhoto(String(cast[0].id)) : null };
      });
      const soloOf = (cid) => {
        const cast = meta[cid]?.actresses ?? [];
        if (cast.length !== 1 || joyuBlock.has(String(cast[0].id)) || !okPhoto(String(cast[0].id))) return null;
        return { id: String(cast[0].id), name: clean(cast[0].name), image: okPhoto(String(cast[0].id)) };
      };
      const rowsOf = (hero, cid) => {
        const date = (meta[cid]?.date ?? '').slice(0, 10);
        const age = diffDays(date, day);
        const deb = debut.get(hero.id);
        const jr = joyuRow(hero.id);
        return [
          deb ? ['デビュー', jp(deb)] : jr ? ['女優番付', `${jr.side}${jr.grade}（週間${jr.rank}位）`] : ['100位以内', `${counts.get(hero.id)?.n ?? 0}作品`],
          ['出演作', `この1年で${catalog.get(hero.id) ?? 1}作品`],
          ['今回の作品', codeOf(cid)],
          ['発売', age < 0 ? `${mdJ(date)}（発売前）` : age === 0 ? `${mdJ(date)}（発売日）` : age <= 60 ? `${mdJ(date)}（${age}日目）` : `${Number(date.slice(0, 4))}年${Number(date.slice(5, 7))}月（${monthsBetween(date, day)}か月前）`],
        ];
      };
      const prevTopCid = days[prevDay].depts.sogo[0];
      const prevTopCast = (meta[prevTopCid]?.actresses ?? []).filter((a) => !joyuBlock.has(String(a.id)));
      const prevTopName = prevTopCast.length >= 1 && prevTopCast.length <= JOYU_CAST_MAX ? `${clean(prevTopCast[0].name)}${prevTopCast.length > 1 ? 'ほか' : ''}` : null;
      const byCid = new Map();
      for (const ev of eventsByDay[day]) if (ev.kind !== 'stay' && ev.kind !== 'streak') byCid.set(ev.cid, [...(byCid.get(ev.cid) ?? []), ev]);
      const pool = [];
      for (const [cid, evs] of byCid) {
        const hero = soloOf(cid);
        const date = (meta[cid]?.date ?? '').slice(0, 10);
        if (!hero || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
        const { rank, prev } = evs[0];
        const kinds = new Set(evs.map((ev) => ev.kind));
        const age = diffDays(date, day);
        const deb = debut.get(hero.id);
        const since = deb ? diffDays(deb, day) : null;
        let angle, score;
        if (deb && since <= 365 && rank <= 30 && (kinds.has('first') || kinds.has('top') || (prev && prev - rank >= 30))) { angle = 'rookie'; score = 280 - rank * 2 + (since <= 120 ? 20 : 0); }
        else if (age >= 90 && rank <= 10 && prev && prev - rank >= 30) { angle = 'old'; score = 240 - rank + (rank === 1 ? 30 : 0); }
        else if (kinds.has('top')) { angle = 'top'; score = prev && prev <= 10 ? 120 : 270; }
        else if (rank <= 10 && prev && prev - rank >= 100) { angle = 'rise'; score = 150 - rank; }
        else continue;
        const name = hero.name;
        const months = monthsBetween(date, day);
        let tag, segs, lead, punch;
        const all = approx(total);
        const jr = joyuRow(hero.id);
        const joyuLine = jr && jr.rank <= 10 ? `${name}は週間の女優番付でも${jr.rank}位（${jr.side}${jr.grade}）。` : '';
        const above = days[day].depts.sogo.slice(0, rank - 1).map((c) => { const cast = (meta[c]?.actresses ?? []).filter((a) => !joyuBlock.has(String(a.id))); return cast.length === 1 ? clean(cast[0].name) : null; });
        if (angle === 'rookie') {
          const own = isDebutWork(cid);
          const career = since < 0 ? '発売前のデビュー作' : own ? 'デビュー作' : since < 25 ? `デビュー${since}日` : monthsBetween(deb, day) >= 12 ? 'デビュー1年' : `デビュー${monthsBetween(deb, day)}か月`;
          tag = '快挙';
          segs = [[`新人・${name}、`, 'w'], [career, 'y'], [own || since < 0 ? 'が' : 'で', 'w'], [`総合${rank}位`, 'y']];
          lead = since < 0 ? `新人・${name}のデビュー作が、発売前の予約の段階で${mdJ(day)}の総合番付の${rank}位に入った。`
            : own ? `${Number(deb.slice(5, 7))}月にデビューした${name}のデビュー作が、${mdJ(day)}の総合番付で${rank}位に入った。`
            : `${Number(deb.slice(5, 7))}月にデビューした${since <= 120 ? 'ばかりの' : '新人・'}${name}の作品が、${mdJ(day)}の総合番付で${rank}位に入った。`;
          const who = own || since < 0 ? '新人のデビュー作' : `${career}の新人`;
          punch = rank === 1 ? `${all}作品の頂点に、${who}が立った。`
            : rank <= 3 && above.every(Boolean) ? `上にいるのは${above.join('と')}だけ。${all}作品の中で、${who}がそのすぐ後ろに入った。`
            : `${all}作品の中で、${who}が${rank}位。`;
        } else if (angle === 'old') {
          tag = '逆襲';
          segs = [[`${name}、`, 'w'], [`発売${months}か月の旧作`, 'y'], ['が', 'w'], [`総合${rank}位`, 'y']];
          lead = `${name}の${months}か月前に発売された作品が、${mdJ(day)}の総合番付で${rank}位に${rank === 1 ? '立った' : '入った'}。`;
          punch = `発売は${date.slice(0, 4) === day.slice(0, 4) ? '今年' : '去年の'}${Number(date.slice(5, 7))}月。${rank === 1 ? `${all}作品の頂点に、${months}か月前の作品が立った。` : `新作が並ぶ${all}作品の中で、${months}か月前の作品が${rank}位に入った。`}`;
        } else if (angle === 'top') {
          tag = prev && prev > 100 ? '衝撃' : '首位交代';
          segs = prev && prev > 10 ? [[`${name}、`, 'w'], [`${num(prev)}位`, 'y'], ['から一気に', 'w'], ['総合1位', 'y']] : [[`${name}の作品が`, 'w'], ['総合1位', 'y'], ['に', 'w']];
          lead = `${name}の作品が、${mdJ(day)}の総合番付で1位に立った。`;
          punch = prev && prev <= 10 ? `${prevTopName && prevTopCid !== cid && prevTopName !== name ? `${before}まで1位だった${prevTopName}の作品と入れ替わった。` : ''}${joyuLine}` : `${all}作品の頂点に、${before === '前の日' ? '1日で' : '一気に'}立った。`;
        } else {
          tag = '急浮上';
          segs = [[`${name}、`, 'w'], [`${num(prev)}位`, 'y'], ['から', 'w'], [`総合${rank}位`, 'y']];
          lead = `${name}の作品が、${mdJ(day)}の総合番付で${rank}位に上がった。`;
          punch = `${all}作品の中で、${before === '前の日' ? '1日で' : '一気に'}上位10に入った。`;
        }
        const yest = before === '前の日' ? '前日' : '前回の記録';
        const subject = angle === 'rookie' ? (since < 0 || isDebutWork(cid) ? `新人・${name}のデビュー作` : `${Number(deb.slice(5, 7))}月にデビューした${since <= 120 ? 'ばかりの' : '新人・'}${name}`)
          : angle === 'old' ? `${name}の${months}か月前に発売された作品` : `${name}の作品`;
        const aboveOk = rank >= 2 && rank <= 3 && above.every(Boolean);
        const place = aboveOk ? `FANZAの${all}作品の中で、${above.join('・')}に次ぐ${rank}位。` : `FANZAの${all}作品の中の${rank}位。`;
        const moveLine = !prev ? (age < 0 ? `発売前（${mdJ(date)}発売）の予約だけでの順位。` : '')
          : prev - rank >= 30 ? `${yest}の${num(prev)}位から、${yest === '前日' ? '1日で' : ''}${rank}位まで上昇。`
          : `${yest}の${prev}位から順位を上げた。`;
        const extra = angle === 'old' ? `発売は${date.slice(0, 4) === day.slice(0, 4) ? '今年' : '去年の'}${Number(date.slice(5, 7))}月。`
          : angle === 'top' && prev && prev <= 10 && prevTopName && prevTopCid !== cid && prevTopName !== name ? `${yest}の1位は${prevTopName}の作品。` : '';
        const joyuNote = jr && jr.rank <= 10 ? `${name}は、週ごとの女優番付でも${jr.rank}位。` : '';
        const tweet = [`${subject}\n${mdJ(day)}の総合番付で${rank === 1 ? '1位を獲得' : `${rank}位にランクイン`}`, [`${moveLine}${extra}`, place, angle === 'top' ? joyuNote : ''].filter(Boolean).join('\n')];
        const facts = [];
        if (prev) facts.push(`${before}は${num(prev)}位。`);
        facts.push(age < 0 ? `発売は${mdJ(date)}で、予約だけでの順位。全${num(total)}作品の中での${rank}位となった。` : age <= 60 ? `全${num(total)}作品の中での${rank}位で、発売から${age}日目${kinds.has('first') ? 'の番付入りとなった' : ''}。` : `全${num(total)}作品の中での${rank}位となった。`);
        if (kinds.has('first')) facts.push(`この作品が100位以内に入るのは、AV番付が記録を始めた${mdJ(rankDays[0])}以降で初めて。`);
        const best = evs.find((ev) => ev.kind === 'best');
        if (best) facts.push(`これまでの最高は${best.was}位だった。`);
        const others = top3.filter((r) => r.cid !== cid);
        if (rank <= 3 && others.length === 2 && others.every((r) => r.named)) facts.push(`同じ日は${others[0].rank}位が${others[0].name.replace(' ほか', '')}、${others[1].rank}位が${others[1].name.replace(' ほか', '')}。`);
        const mine = counts.get(hero.id);
        if (mine && mine.n >= 2) facts.push(`${name}の出演作は、この日の100位以内に${mine.n}作品ある。`);
        const cmp = day === rankDays.at(-1) ? stats[cid]?.compare?.date : null;
        if (cmp && cmp.rank === 1 && cmp.n >= 20) facts.push(`発売日が同じ${num(cmp.n)}作品の中では1位。`);
        pool.push({
          score, angle, actress: hero.id, tag, segs,
          sub: prev ? [[`${before} `, 'k'], [`${num(prev)}位`, 'm'], [' → ', 'k'], [`${rank}位`, 'm']] : [['総合 ', 'k'], [`${rank}位`, 'm']],
          kicker: prev && prev - rank >= 2 ? `${before === '前の日' ? '1日で' : ''}${num(prev - rank)}作品を抜く` : '',
          body: imageBody(lead, facts), rows: rowsOf(hero, cid), hero: { name, image: hero.image, badge: rank },
          cid: cid, chartTitle: '総合順位の推移', series: seriesOf(cid, day),
          text: postText(tag, segs.map((s) => s[0]).join(''), tweet, [], name),
        });
      }
      // 1人で上位を独占：100位以内の出演作がいちばん多い人（3作品以上・前の記録より増えた日だけ）
      const lead1 = [...counts.entries()].filter(([id]) => !joyuBlock.has(id) && okPhoto(id)).sort((a, b) => b[1].n - a[1].n || a[1].best - b[1].best)[0];
      if (lead1 && lead1[1].n >= 3 && lead1[1].n > (prevCounts.get(lead1[0])?.n ?? 0)) {
        const [id, c] = lead1;
        const was = prevCounts.get(id)?.n ?? 0;
        const segs = [[`${c.name}、総合100位以内に`, 'w'], [`${c.n}作品`, 'y']];
        const lead = `${mdJ(day)}の総合番付で、${c.name}の出演作が100位以内に${c.n}作品入った。`;
        const facts = [`${before}の${was}作品から増え、最高は${c.best}位。`, `全${num(total)}作品の中の100位以内で、この日いちばん多い。`, `この1年の出演作は${catalog.get(id) ?? c.n}作品。`];
        pool.push({
          score: 180 + c.n, angle: 'dominate', actress: id, tag: '独占', segs,
          sub: [['100位以内 ', 'k'], [`${was}作品`, 'm'], [' → ', 'k'], [`${c.n}作品`, 'm']], kicker: `最高は${c.best}位`,
          body: imageBody(lead, facts), rows: rowsOf({ id, name: c.name }, c.cid).map((row, i) => (i === 2 ? ['最高の作品', codeOf(c.cid)] : row)), hero: { name: c.name, image: okPhoto(id), badge: c.best },
          cid: c.cid, chartTitle: '最高の作品の順位', series: seriesOf(c.cid, day),
          text: postText('独占', segs.map((s) => s[0]).join(''), [`${c.name}の出演作\n${mdJ(day)}の総合番付で100位以内に${c.n}作品がランクイン`, `${before === '前の日' ? '前日' : '前回の記録'}の${was}作品から${c.n}作品に増えた。\n100位以内に${c.n}作品は、この日の女優の中で最多。最高は${c.best}位。`], [], c.name),
        });
      }
      // ---- 新人系（12-20 Ray「新人系はいれたい。デビュー作が〜1位に」）：デビュー作（ジャンル「デビュー作品」・出演1人）だけを並べた順位 ----
      // 「1位」は必ず範囲を書く（発売前のデビュー作の中で・デビュー作の中で）。主役は顔写真のある人だけ
      {
        const yest = before === '前の日' ? '前日' : '前回の記録';
        const pos = (d, dept, cid) => posOf[d][dept].get(cid) ?? null;
        const ser = (dept, cid) => rankDays.slice(0, n + 1).slice(-9).map((d) => ({ day: d, pos: pos(d, dept, cid) }));
        const debs = (dept, test) => days[day].depts[dept].map((cid, i) => ({ cid, rank: i + 1, date: (meta[cid]?.date ?? '').slice(0, 10) }))
          .filter((x) => isDebutWork(x.cid) && (meta[x.cid]?.actresses ?? []).length === 1 && !joyuBlock.has(String(meta[x.cid].actresses[0].id)) && /^\d{4}-\d{2}-\d{2}$/.test(x.date) && debut.get(String(meta[x.cid].actresses[0].id)) === x.date && test(diffDays(x.date, day)));
        const mini = (list) => list.slice(0, 3).map((x, i) => ({ rank: i + 1, name: clean(meta[x.cid].actresses[0].name), image: okPhoto(String(meta[x.cid].actresses[0].id)) }));
        const maker = (cid) => meta[cid]?.maker?.name ?? '';
        const push = (o) => pool.push({ theme: 'pink', label: 'AV番付 新人ニュース', ...o });
        // A1 発売前のデビュー作（予約の番付＝発売前の作品だけの人気順）。デビュー作の中の上位3まで
        const pre = debs('yoyaku', (age) => age < 0);
        pre.slice(0, 3).forEach((x, i) => {
          const a = meta[x.cid].actresses[0], id = String(a.id), name = clean(a.name), k = i + 1, left = -diffDays(x.date, day), was = pos(prevDay, 'yoyaku', x.cid);
          if (!okPhoto(id) || x.rank > 50) return;
          const segs = k === 1 ? [[`${name}、`, 'w'], ['発売前のデビュー作の中で予約1位', 'y']] : [[`${name}、`, 'w'], [`発売前のデビュー作が予約${x.rank}位`, 'y']];
          const move = was && was > x.rank ? `${yest}の${was}位から順位を上げた。` : !was ? `${yest}は100位の外だった。` : '';
          const lead = `新人・${name}のデビュー作（${mdJ(x.date)}発売）が、${mdJ(day)}の予約の番付で${x.rank}位に入った。`;
          const facts = [move, `発売前の作品だけを人気順に並べた番付で、デビュー作${pre.length}本の中では${k}位。`, `発売まであと${left}日。`].filter(Boolean);
          push({
            score: 232 - x.rank + (k === 1 ? 25 : 0), angle: 'debut-pre', actress: id, tag: k === 1 ? '大型新人' : '注目新人', segs, head: `${jp(day)}の予約の番付`,
            sub: [['予約 ', 'k'], [`${x.rank}位`, 'm']], kicker: `デビュー作の中で${k}位`,
            body: imageBody(lead, facts), hero: { name, image: okPhoto(id), badge: x.rank },
            rows: [['発売', `${mdJ(x.date)}（あと${left}日）`], ['メーカー', maker(x.cid)], ['デビュー作', codeOf(x.cid)], ['予約の番付', `${x.rank}位`]],
            topLabel: '発売前のデビュー作 上位3', topNote: `予約の番付に入った${pre.length}本の中の順位`, top3: mini(pre),
            cid: x.cid, chartTitle: '予約の順位の推移', series: ser('yoyaku', x.cid),
            text: postText(k === 1 ? '大型新人' : '注目新人', segs.map((s) => s[0]).join(''), [
              `新人・${name}のデビュー作（${mdJ(x.date)}発売）\n${mdJ(day)}の予約ランキングで${x.rank}位にランクイン`,
              [move, `FANZAの発売前の作品の人気順で、デビュー作${pre.length}本の中の${k}位。`, `発売まであと${left}日。`].filter(Boolean).join('\n'),
            ], [], name),
          });
        });
        // A2 発売済みのデビュー作の中で総合1位（総合100位以内に入ったデビュー作の先頭）
        const out = debs('sogo', (age) => age >= 0).filter((x) => x.rank <= 100);
        if (out.length >= 2) {
          const x = out[0], a = meta[x.cid].actresses[0], id = String(a.id), name = clean(a.name), was = pos(prevDay, 'sogo', x.cid), age = diffDays(x.date, day);
          if (okPhoto(id)) {
            const segs = [[`${name}、`, 'w'], ['デビュー作の中で1位', 'y'], [`（総合${x.rank}位）`, 'w']];
            const move = was && was - x.rank >= 2 ? `${yest}の${num(was)}位から順位を上げた。` : !was ? `${yest}は100位の外だった。` : '';
            const since = age <= 60 ? `発売から${age}日目。` : `発売から${monthsBetween(x.date, day)}か月。`;
            const lead = `新人・${name}のデビュー作が、${mdJ(day)}の総合番付で${x.rank}位に入り、デビュー作の中で1位になった。`;
            const facts = [move, `総合100位以内に入ったデビュー作は${out.length}本。`, since];
            push({
              score: 226 - x.rank, angle: 'debut-top', actress: id, tag: '新人No.1', segs,
              sub: [['デビュー作の中で ', 'k'], ['1位', 'm']], kicker: `総合${x.rank}位`,
              body: imageBody(lead, facts.filter(Boolean)), hero: { name, image: okPhoto(id), badge: 1 },
              rows: [['デビュー', jp(x.date)], ['メーカー', maker(x.cid)], ['デビュー作', codeOf(x.cid)], ['総合', `${x.rank}位`]],
              topLabel: 'デビュー作の上位3', topNote: `総合100位以内の${out.length}本の中の順位`, top3: mini(out),
              cid: x.cid, chartTitle: '総合順位の推移', series: ser('sogo', x.cid),
              text: postText('新人No.1', segs.map((s) => s[0]).join(''), [
                `新人・${name}のデビュー作\n${mdJ(day)}の総合番付で、デビュー作の中の1位を獲得`,
                [`FANZAの${approx(total)}作品の中では${x.rank}位。${move}`, `総合100位以内に入ったデビュー作${out.length}本の中で、いちばん上の順位。`, since].join('\n'),
              ], [], name),
            });
          }
        }
        // A3 デビュー作の発売週（発売から7日以内・新作の番付で30位以内）
        for (const x of debs('shinsaku', (age) => age >= 0 && age <= 7).filter((x) => x.rank <= 30).slice(0, 2)) {
          const a = meta[x.cid].actresses[0], id = String(a.id), name = clean(a.name), age = diffDays(x.date, day), sp = pos(day, 'sogo', x.cid), was = pos(prevDay, 'shinsaku', x.cid);
          if (!okPhoto(id) || !sp || sp > 100) continue; // 総合100位の外は出さない（12-21 Ray「選定が微妙」：人気の裏付けがある作品だけ）
          const when = age === 0 ? '発売初日' : `発売${age}日目`;
          const segs = [[`${name}、`, 'w'], [`デビュー作が${when}に新作${x.rank}位`, 'y']];
          const move = was && was > x.rank ? `${yest}の${was}位から順位を上げた。` : '';
          const lead = `新人・${name}のデビュー作が、${when}の${mdJ(day)}、新作の番付で${x.rank}位に入った。`;
          const facts = [move, '発売したばかりの作品だけを人気順に並べた番付。', sp ? `全作品の総合番付では${sp}位。` : ''].filter(Boolean);
          const news = days[day].depts.shinsaku.slice(0, 3).map((cid, i) => { const cast = (meta[cid]?.actresses ?? []).filter((c) => !joyuBlock.has(String(c.id))); return { rank: i + 1, name: cast.length ? clean(cast[0].name) : '企画作品', image: cast.length ? okPhoto(String(cast[0].id)) : null }; });
          push({
            score: 222 - x.rank - age * 3, angle: 'debut-week', actress: id, tag: '注目新人', segs, head: `${jp(day)}の新作の番付`,
            sub: [['新作 ', 'k'], [`${x.rank}位`, 'm']], kicker: when,
            body: imageBody(lead, facts), hero: { name, image: okPhoto(id), badge: x.rank },
            rows: [['発売', `${mdJ(x.date)}（${age === 0 ? '発売日' : `${age}日目`}）`], ['メーカー', maker(x.cid)], ['デビュー作', codeOf(x.cid)], ['総合', sp ? `${sp}位` : '100位の外']],
            topLabel: `${mdJ(day)}の新作 上位3`, topNote: '発売したばかりの作品の中の順位', top3: news,
            cid: x.cid, chartTitle: '新作の順位の推移', series: ser('shinsaku', x.cid),
            text: postText('注目新人', segs.map((s) => s[0]).join(''), [
              `新人・${name}のデビュー作（${mdJ(x.date)}発売）\n${when}の${mdJ(day)}、新作ランキングで${x.rank}位にランクイン`,
              [move, `FANZAの発売したばかりの作品の人気順で${x.rank}位。`, sp ? `全作品（${approx(total)}作品）の総合番付では${sp}位。` : ''].filter(Boolean).join('\n'),
            ], [], name),
          });
        }
      }
      // ---- 記録・自己最高・発売前（12-20 設計 v1 の②） ----
      {
        const yest = before === '前の日' ? '前日' : '前回の記録';
        const all = approx(total);
        const odd = Number(day.slice(8, 10)) % 2 === 1;
        // C1 連続1位（3・5・7・10日目と、その先は5日ごと）
        for (const ev of eventsByDay[day].filter((e) => e.kind === 'streak' && e.rank === 1 && (e.n === 3 || e.n === 5 || e.n === 7 || (e.n >= 10 && e.n % 5 === 0)))) {
          const hero = soloOf(ev.cid);
          if (!hero) continue;
          const from = rankDays[n - ev.n + 1] ?? rankDays[0];
          const segs = [[`${hero.name}、`, 'w'], [`${ev.n}日連続で総合1位`, 'y']];
          const lead = `${hero.name}の作品が、${mdJ(day)}の総合番付でも1位を守り、連続1位が${ev.n}日になった。`;
          const facts = [`1位は${mdJ(from)}から続いている。`, `全${num(total)}作品の中の1位。`];
          pool.push({
            score: 200 + ev.n * 4, angle: 'streak', actress: hero.id, theme: 'gold', layout: odd ? 'photo-left' : 'photo-right', tag: '独走', segs,
            sub: [['連続1位 ', 'k'], [`${ev.n}日`, 'm']], kicker: `${mdJ(from)}から`,
            body: imageBody(lead, facts), rows: rowsOf(hero, ev.cid), hero: { name: hero.name, image: hero.image, badge: 1 },
            cid: ev.cid, chartTitle: '総合順位の推移', series: seriesOf(ev.cid, day),
            text: postText('独走', segs.map((x) => x[0]).join(''), [`${hero.name}の作品\n${mdJ(day)}の総合番付で1位。${ev.n}日連続`, `1位は${mdJ(from)}から続いている。\nFANZAの${all}作品の中の1位。`], [], hero.name),
          });
        }
        // E1 自己最高（作品の最高順位を更新して20位以内。初めての番付入りは別の型があるので外す）
        for (const ev of eventsByDay[day].filter((e) => e.kind === 'best' && e.rank <= 20 && e.was && e.was - e.rank >= 3)) {
          const hero = soloOf(ev.cid);
          if (!hero) continue;
          // 女優としての自己最高だけ出す（別の作品でもっと上に入ったことがある人は外す）
          const past = (actressFacts[hero.id]?.daily ?? []).slice(0, n).map((x) => x?.best).filter(Boolean);
          if (!past.length || Math.min(...past) - ev.rank < 3) continue; // 3つ以上あがったときだけ（9位→8位のような小さい更新は出さない）
          const pastBest = Math.min(...past);
          const segs = [[`${hero.name}、`, 'w'], ['出演作が自己最高の', 'w'], [`総合${ev.rank}位`, 'y']];
          const lead = `${hero.name}の作品が、${mdJ(day)}の総合番付で${ev.rank}位に入り、出演作の最高順位を更新した。`;
          const facts = [`これまでの出演作の最高は${pastBest}位。`, `AV番付が記録を始めた${mdJ(rankDays[0])}以降で、いちばん高い順位。`, `全${num(total)}作品の中の${ev.rank}位。`];
          pool.push({
            score: 150 - ev.rank * 2, angle: 'best', actress: hero.id, theme: 'green', layout: odd ? 'photo-right' : 'photo-left', tag: '自己最高', segs,
            sub: [['最高 ', 'k'], [`${pastBest}位`, 'm'], [' → ', 'k'], [`${ev.rank}位`, 'm']], kicker: '出演作の最高を更新',
            body: imageBody(lead, facts), rows: rowsOf(hero, ev.cid), hero: { name: hero.name, image: hero.image, badge: ev.rank },
            cid: ev.cid, chartTitle: '総合順位の推移', series: seriesOf(ev.cid, day),
            text: postText('自己最高', segs.map((x) => x[0]).join(''), [`${hero.name}の作品\n${mdJ(day)}の総合番付で${ev.rank}位にランクイン`, `これまでの出演作の最高は${pastBest}位。\nAV番付が記録を始めた${mdJ(rankDays[0])}以降で、${hero.name}の出演作としていちばん高い順位。\nFANZAの${all}作品の中の${ev.rank}位。`], [], hero.name),
          });
        }
        // B2 発売前なのに総合30位以内（デビュー作は新人の型があるので外す）。前の記録より上がった日だけ
        days[day].depts.sogo.slice(0, 30).forEach((cid, index) => {
          const rank = index + 1, date = (meta[cid]?.date ?? '').slice(0, 10), hero = soloOf(cid);
          if (!hero || !/^\d{4}-\d{2}-\d{2}$/.test(date) || diffDays(date, day) >= 0 || isDebutWork(cid)) return;
          const was = days[prevDay].sogoPos[cid] ?? null;
          if (was && was <= rank) return;
          const left = -diffDays(date, day);
          const segs = [[`${hero.name}、`, 'w'], [`発売前の新作が総合${rank}位`, 'y']];
          const move = was ? `${yest}の${num(was)}位から順位を上げた。` : `${yest}は100位の外だった。`;
          const lead = `${hero.name}の新作（${mdJ(date)}発売）が、発売前の${mdJ(day)}、総合番付で${rank}位に入った。`;
          const facts = [move, '発売前なので、予約だけでの順位。', `発売まであと${left}日。`];
          pool.push({
            score: 196 - rank * 2, angle: 'presale', actress: hero.id, theme: 'blue', layout: odd ? 'photo-left' : 'photo-right', tag: '予約好調', segs,
            sub: was ? [[`${yest} `, 'k'], [`${num(was)}位`, 'm'], [' → ', 'k'], [`${rank}位`, 'm']] : [['総合 ', 'k'], [`${rank}位`, 'm']], kicker: `発売まであと${left}日`,
            body: imageBody(lead, facts), rows: rowsOf(hero, cid), hero: { name: hero.name, image: hero.image, badge: rank },
            cid: cid, chartTitle: '総合順位の推移', series: seriesOf(cid, day),
            text: postText('予約好調', segs.map((x) => x[0]).join(''), [`${hero.name}の新作（${mdJ(date)}発売）\n発売前の${mdJ(day)}、総合番付で${rank}位にランクイン`, `${move}\nFANZAの${all}作品の中で、予約だけでの${rank}位。\n発売まであと${left}日。`], [], hero.name),
          });
        });
      }
      // ---- 選ぶ：強い順。切り口ごとに1本ずつ → 足りなければ残りから（3本まで・投稿は上の2本） ----
      // 同じ人は7日あける（総合1位を取った日だけ例外）／新人系があれば1本目に／同じ切り口を2日続けて1本目にしない。選んだ記録は台帳 x-posted.json に残す
      const isNew = (angle) => /^(rookie|debut)/.test(angle);
      const recent = new Set(Object.entries(xLedger).filter(([d]) => d < day && diffDays(d, day) <= 7).flatMap(([, v]) => v.heroes ?? []));
      // 見た目で目を引く作品を選ぶ（12-21 Ray「可愛くないので誰も興味持たない」）：人妻・熟女系は出さない・美少女・アイドル系を上に
      const genreOf = (x) => (meta[x.cid]?.genres ?? []).map((g) => g.name).join(' ');
      const MATURE = /人妻|主婦|熟女|四十路|五十路|六十路|おばさん|義母|母親|ぽっちゃり/, CUTE = /美少女|アイドル|芸能人|清楚|美乳|スレンダー/;
      for (const x of pool) if (CUTE.test(genreOf(x))) x.score += 25;
      // 芸能人・アイドル出身はいちばん引きが強い（12-21 Ray「あと芸能人ね」）：ジャンル「アイドル・芸能人」か題に元芸能人・元アイドル・グラドルの作品を大きく上に
      const CELEB = (x) => { const t = meta[x.cid]?.title ?? ''; return /元芸能人|芸能人/.test(t) ? '元芸能人' : /元アイドル|現役アイドル|元地下アイドル/.test(t) ? '元アイドル' : /グラドル|グラビアアイドル/.test(t) ? '元グラドル' : /アイドル・芸能人/.test(genreOf(x)) ? 'celeb' : ''; };
      for (const x of pool) { const c = CELEB(x); if (c) { x.score += 80; if (c !== 'celeb') x.text = x.text.replace(/^【[^】]*】/, `【${c}】`); } }
      const cand = pool.filter((x) => (!recent.has(x.actress) || x.angle === 'top' || x.angle === 'streak') && !MATURE.test(genreOf(x))).sort((a, b) => b.score - a.score);
      console.log(`prepare: 記事型の候補 ${day} ${[...new Set(pool.map((x) => x.angle))].map((a) => `${a} ${pool.filter((x) => x.angle === a).length}`).join('・') || 'なし'}`);
      const picked = [];
      for (const item of [...cand.filter((x, i) => cand.findIndex((y) => y.angle === x.angle) === i), ...cand]) {
        if (picked.length >= (process.env.CARDS_ALL ? 40 : 3) || picked.some((p) => p.actress === item.actress)) continue; // CARDS_ALL=1＝手元で全部の型の見本を見る
        picked.push(item);
      }
      const at = picked.findIndex((x) => isNew(x.angle));
      if (at > 0) picked.unshift(...picked.splice(at, 1)); // 新人系は昼の1本目（12-21 Ray：看板は新人デビュー）
      // 上の2本が両方とも新人系なら、2本目を新人系でないいちばん強いものに替える（1日2本のうち新人系は1本）
      if (picked.length > 1 && isNew(picked[0].angle) && isNew(picked[1].angle)) {
        const other = cand.find((x) => !isNew(x.angle) && x.actress !== picked[0].actress);
        if (other) { const k = picked.findIndex((x) => x === other); if (k >= 0) picked.splice(k, 1); picked.splice(1, 0, other); if (!process.env.CARDS_ALL) picked.length = Math.min(picked.length, 3); }
      }
      const lastFirst = xLedger[prevDay]?.first;
      if (picked.length > 1 && !isNew(picked[0].angle) && picked[0].angle === lastFirst && picked[1].angle !== lastFirst) [picked[0], picked[1]] = [picked[1], picked[0]];
      // 週間の発表がある月曜は夕方がその1本になるので、出るのは1本目だけ
      const weeklyDay = jid && diffDays(weeklyJoyu[jid].sunday, day) === 1;
      if (!xFixed[day]) xLedger[day] = { first: picked[0]?.angle ?? null, heroes: picked.slice(0, weeklyDay ? 1 : 2).map((x) => x.actress) };
      picked.forEach((item, index) => {
        const order = index + 1;
        const { score, actress, ...rest } = item;
        // 画像はその作品のパッケージ（商品メイン画像の大きい版）を丸ごと（12-21 Ray：見た目の強さを優先）。DMM の決まりで切り抜き・文字の重ねはしない
        const pack = (meta[item.cid]?.image ?? '').replace(/ps\.jpg$/, 'pl.jpg') || null;
        const theme = { rookie: 'pink', old: 'blue', dominate: 'gold' }[item.angle] ?? 'red';
        // 配置：旧作の逆襲・急浮上は顔を右に。首位交代と新人の番付入りは日ごとに左右を入れ替える（並びの型は上で決めたもの）
        const layout = ['old', 'rise'].includes(item.angle) ? 'photo-right' : ['top', 'rookie', 'debut-week'].includes(item.angle) && Number(day.slice(8, 10)) % 2 === 1 ? 'photo-right' : 'photo-left';
        items.push({ type: 'article', file: `article/${day}-${order}.png`, day, order, theme, layout: pack ? 'package' : layout, pack, label: 'AV番付ニュース', head: `${jp(day)}の総合番付`, topLabel: `${mdJ(day)}の上位3`, topNote: `全${num(total)}作品の中の順位`, top3: top3.map(({ rank, name, image }) => ({ rank, name: name.replace(' ほか', ''), image })), ...rest });
      });
    }
    if (!process.env.CARDS_ALL) writeFileSync(xLedgerPath, JSON.stringify(xLedger));
    // 月曜：女優番付の発表（いちばん新しい発表済みの週）。リンクはこの1本だけ
    if (jid && weeklyJoyu[jid].rows.length >= 3) {
      const chart = weeklyJoyu[jid];
      const [r1, r2, r3] = chart.rows;
      const id = String(r1.id);
      const name = clean(r1.name);
      const range = `${md(chart.monday)}〜${md(chart.sunday)}`;
      const grade = (r) => `${r.side}${r.grade.replace(/\d+枚目$/, '')}`;
      const page = `${ORIGIN}/weekly/${jid}/sogo#joyu`;
      const segs = [['週間女優番付、', 'w'], [`1位は${name}`, 'y']];
      const lead = `${range}の週の女優番付は、${name}が${num(r1.points)}点で1位になった。`;
      const facts = [`総合100位以内に${r1.works}作品が入り、最高は${r1.best}位。`, `2位は${clean(r2.name)}（${num(r2.points)}点）、3位は${clean(r3.name)}（${num(r3.points)}点）だった。`, ...(chart.rows.some((r) => /横綱|大関/.test(r.grade)) ? [] : ['横綱・大関は何週も続けた成績で決まるため、まだ空位。'])];
      const daily = actressFacts[id]?.daily ?? [];
      items.push({
        type: 'article', file: `article/${jid}.png`, week: jid, angle: 'weekly', theme: 'purple', tag: '発表', label: 'AV番付ニュース', head: `${range}の週の女優番付`, segs,
        sub: [[`${grade(r1)} `, 'k'], [`${num(r1.points)}点`, 'm']], kicker: `2位と${num(r1.points - r2.points)}点差`,
        body: imageBody(lead, facts), hero: { name, image: okPhoto(id), badge: 1 },
        rows: [['地位', `${r1.side}${r1.grade}`], ['点数', `${num(r1.points)}点`], ['100位以内', `${r1.works}作品`], ['最高順位', `総合${r1.best}位`]],
        layout: 'lineup', lineup: chart.rows.slice(0, 5).map((r) => ({ rank: r.rank, name: clean(r.name), image: okPhoto(String(r.id)), stat: `${num(r.points)}点` })),
        topLabel: '女優番付の上位5', topNote: '100位まではサイトの週間番付に', top3: [r1, r2, r3].map((r) => ({ rank: r.rank, name: clean(r.name), image: okPhoto(String(r.id)) })),
        chartTitle: '出演作の最高順位', series: chart.days.map((d) => ({ day: d, pos: daily[rankDays.indexOf(d)]?.best ?? null })),
        text: postText('発表', segs.map((s) => s[0]).join(''), [`${range}の週の女優番付\n${name}が${num(r1.points)}点で1位を獲得`, `出演作${r1.works}作品が総合100位以内に入り、最高は${r1.best}位。\n2位は${clean(r2.name)}（${num(r2.points)}点）、3位は${clean(r3.name)}（${num(r3.points)}点）。`], [], name, `100位までと点数の決め方はこちら（AV番付調べ）\n${page}`), link: page, withLink: true,
      });
    }
  }
  writeFileSync('.cache/cards.json', JSON.stringify(items));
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
  // 記録した日ごとの部門別の番付（番付の深さまで）。月間番付がその月の全部の日を足すので、今日と前日だけでなく全部の日を渡す（12-19：2日分しか渡さず月間の点数が2日分になっていた）
  daily: Object.fromEntries(rankDays.map((day) => [day, Object.fromEntries(DEPTS.map((dept) => [dept, deptRows(day, dept, DEPTH[dept])]))])),
  weekly,
  weeklyIds,
  weeklyJoyu,
  events: eventsByCid,
  news,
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
console.log(`prepare: 女優の週間番付 ${Object.keys(weeklyJoyu).join(',') || 'まだ無し'}・出来事 ${Object.values(eventsByCid).reduce((sum, list) => sum + list.length, 0)}件・ニュース ${Object.keys(news).length}日分`);
console.log(`prepare: 記録 ${rankDays[0]}〜${rankDays.at(-1)}（${rankDays.length}日・同じ並びで数えない日 ${skippedDays.join(',') || 'なし'}）・作品ページ ${pageCids.length}（${counts}）・週間 ${weeklyIds.join(',') || 'まだ無し'}`);
