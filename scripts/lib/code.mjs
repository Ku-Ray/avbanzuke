// content_id（例 1nhdtc00271・h_1234abc00123・vrkm01998）から、検索される品番（NHDTC-271）を作る
// 頭の数字・h_数字（配信元の番号）を外し、英字＋番号（先頭の0は3桁まで残す）にする
const PATTERN = /^(?:h_\d+|\d+)?([a-z]+)(\d+)([a-z]*)$/;

export function codeOf(cid) {
  const match = String(cid).toLowerCase().match(PATTERN);
  if (!match) return String(cid).toUpperCase();
  const [, letters, digits, tail] = match;
  const num = String(Number(digits)).padStart(3, '0');
  return `${letters.toUpperCase()}-${num}${tail.toUpperCase()}`;
}

// URL に使う文字列。品番（小文字）を使い、別の作品が先に使っていれば content_id にする
export function slugFor(cid, taken) {
  const slug = codeOf(cid).toLowerCase();
  if (/^[a-z]+-\d+[a-z]*$/.test(slug) && !taken.has(slug)) return slug;
  return String(cid).toLowerCase().replace(/[^a-z0-9_-]/g, '');
}
