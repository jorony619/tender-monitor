/**
 * reminders.mjs — 截止前提醒（微信）
 *
 * 对仍然开放的 A/B 类项目，在截止前 72 小时内提醒一次、24 小时内再提醒一次。
 * 每个阈值每个项目只提醒一次，用 project.reminded = { d3, d1 } 记录（写回 data.json）。
 * deadlineBeijing 格式为 "YYYY-MM-DD HH:mm"，按北京时间 (UTC+8) 理解。
 */

const DONE_STATUS = /已过期|已放弃|已投标|不参与|已提交|expired|dropped|submitted|not pursuing/i;

export function deadlineMs(p) {
  const m = String(p && p.deadlineBeijing || "").match(/(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?/);
  if (!m) return null;
  const h = m[4] !== undefined ? +m[4] : 23, mi = m[5] !== undefined ? +m[5] : 59;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], h, mi) - 8 * 3600 * 1000;
}

function statusText(p) {
  const s = p && p.status;
  return s && typeof s === "object" ? `${s.zh || ""} ${s.en || ""}` : String(s || "");
}

/**
 * @param {object[]} projects
 * @param {number} nowMs
 * @param {Set<number>} [skipIds] 本次刚作为"新项目"推送过的 id：只记标记，不重复提醒
 * @returns {{project:object, threshold:"d3"|"d1", hoursLeft:number}[]} 并会修改 project.reminded
 */
export function collectDeadlineReminders(projects, nowMs, skipIds = new Set()) {
  const out = [];
  for (const p of projects || []) {
    if (!p || (p.grade !== "A" && p.grade !== "B")) continue;
    if (DONE_STATUS.test(statusText(p))) continue;
    const dl = deadlineMs(p);
    if (dl === null) continue;
    const hours = (dl - nowMs) / 3600000;
    if (hours <= 0 || hours > 72) continue;
    const r = p.reminded || (p.reminded = {});
    const threshold = hours <= 24 ? "d1" : "d3";
    if (threshold === "d1") {
      if (r.d1) continue;
      r.d1 = true; r.d3 = true;
    } else {
      if (r.d3) continue;
      r.d3 = true;
    }
    if (skipIds.has(p.id)) continue; // 刚推送过新项目，不再叠加提醒
    out.push({ project: p, threshold, hoursLeft: hours });
  }
  return out.sort((a, b) => a.hoursLeft - b.hoursLeft);
}

export function formatLeft(hours) {
  if (hours < 1) return "不到1小时";
  if (hours < 24) return `约${Math.round(hours)}小时`;
  return `约${Math.round(hours / 24 * 10) / 10}天`;
}
