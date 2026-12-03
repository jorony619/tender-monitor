import test from "node:test";
import assert from "node:assert/strict";
import { expireStaleProjects } from "./expire.mjs";

test("past-deadline projects become D; open ones, deadline-day and user statuses are respected", () => {
  const ps = [
    { id: 1, grade: "B", deadlineBeijing: "2026-11-23 23:59", status: { zh: "新发现", en: "Newly discovered" } },
    { id: 2, grade: "A", deadlineBeijing: "2026-11-24 21:30", status: { zh: "开放中，截止2026-11-24", en: "Open" } },
    { id: 3, grade: "B", deadlineBeijing: "2026-12-03 23:59", status: { zh: "新发现", en: "x" } },
    { id: 4, grade: "B", deadlineBeijing: "2026-11-01 10:00", status: { zh: "已投标", en: "Submitted" } },
    { id: 5, grade: "C", deadlineBeijing: "N/A", status: { zh: "新发现", en: "x" } },
    { id: 6, grade: "D", deadlineBeijing: "2024-01-01", status: { zh: "已过期", en: "Expired" } }
  ];
  assert.equal(expireStaleProjects(ps, "2026-12-03"), 3);
  assert.equal(ps[0].grade, "D"); assert.equal(ps[0].status.zh, "已过期");
  assert.equal(ps[1].grade, "D");
  assert.equal(ps[2].grade, "B", "deadline day is still open");
  assert.equal(ps[3].grade, "D"); assert.equal(ps[3].status.zh, "已投标", "user status kept");
  assert.equal(ps[4].grade, "C");
});
