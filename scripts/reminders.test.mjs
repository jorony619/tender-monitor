import test from "node:test";
import assert from "node:assert/strict";
import { collectDeadlineReminders, deadlineMs, formatLeft } from "./reminders.mjs";
import { buildReminderMessage } from "./notify.mjs";

// 2026-12-02 12:00 Beijing = 04:00 UTC
const NOW = Date.UTC(2026, 11, 2, 4, 0);
const P = (id, grade, dl, extra = {}) => ({ id, grade, projectName: `P${id}`, deadlineBeijing: dl, issuer: "X", ...extra });

test("deadline parsing is Beijing time", () => {
  assert.equal(deadlineMs(P(1, "B", "2026-12-02 12:00")), NOW);
  assert.equal(deadlineMs(P(1, "B", "")), null);
});
test("72h and 24h thresholds fire once each", () => {
  const ps = [P(1, "B", "2026-12-04 12:00"), P(2, "A", "2026-12-03 06:00"), P(3, "B", "2026-12-10 12:00"), P(4, "C", "2026-12-03 06:00"), P(5, "B", "2026-12-01 12:00")];
  let r = collectDeadlineReminders(ps, NOW);
  assert.deepEqual(r.map(x => [x.project.id, x.threshold]), [[2, "d1"], [1, "d3"]]);
  assert.equal(collectDeadlineReminders(ps, NOW).length, 0, "no repeat");
  // a day later project 1 crosses into 24h -> second reminder
  r = collectDeadlineReminders(ps, NOW + 30 * 3600000);
  assert.deepEqual(r.map(x => [x.project.id, x.threshold]), [[1, "d1"]]);
});
test("done statuses and skipIds", () => {
  const ps = [P(1, "B", "2026-12-03 12:00", { status: { zh: "已放弃", en: "Dropped" } }), P(2, "B", "2026-12-03 12:00")];
  assert.equal(collectDeadlineReminders(ps, NOW, new Set([2])).length, 0);
  assert.ok(ps[1].reminded.d1, "flag still set for skipped new item");
});
test("message", () => {
  const r = collectDeadlineReminders([P(1, "B", "2026-12-03 12:00", { sourceUrl: "https://x" })], NOW);
  const m = buildReminderMessage(r, { dashboardUrl: "https://d/", formatLeft });
  assert.match(m.title, /截止提醒：1/);
  assert.match(m.body, /还剩约1\.0?天|还剩约24小时|还剩约1天/);
});
