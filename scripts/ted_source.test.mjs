import test from "node:test";
import assert from "node:assert/strict";
import { fetchTedCandidates, parseTedDate, pickText, tedToProject } from "./ted_source.mjs";

const log = { log() {}, warn() {} };
const NOTICES = { notices: [
  { "publication-number": "700001-2026", "notice-title": { eng: "Printing and delivery of school textbooks", fra: "Impression" }, "buyer-name": { eng: ["Ministry of Education of X"] }, "buyer-country": ["BEL"], "publication-date": "2026-11-20+01:00", "deadline-receipt-tenders-date-lot": ["2026-12-20T12:00:00+01:00"], links: { html: { ENG: "https://ted.europa.eu/en/notice/-/detail/700001-2026" } } },
  { "publication-number": "700002-2026", "notice-title": { eng: "Office furniture" }, "buyer-name": "Town hall", "publication-date": "2026-11-20", "deadline-receipt-tenders-date-lot": "2026-12-01" }
] };
const ok = (j) => ({ ok: true, status: 200, json: async () => j, text: async () => JSON.stringify(j) });

test("helpers", () => {
  assert.equal(pickText({ fra: "a", eng: ["b"] }), "b");
  assert.deepEqual(parseTedDate("2026-12-20T12:00:00+01:00"), { ymd: "2026-12-20", beijing: "2026-12-20 19:00" });
  assert.equal(parseTedDate("2026-12-20+01:00").beijing, "2026-12-20 23:59");
});
test("fetch + filter", async () => {
  const r = await fetchTedCandidates({ fetchWithTimeout: async () => ok(NOTICES), today: "2026-12-02", logger: log });
  assert.equal(r.error, null); assert.equal(r.listed, 2);
  assert.equal(r.items.length, 1);
  const p = r.items[0];
  assert.equal(p.grade, "B"); assert.equal(p.projectNo, "700001-2026"); assert.equal(p.deadlineBeijing, "2026-12-20 19:00");
  assert.equal(p.sourceUrl, "https://ted.europa.eu/en/notice/-/detail/700001-2026");
});
test("4xx is quiet, 5xx/network is an error, never throws", async () => {
  let r = await fetchTedCandidates({ fetchWithTimeout: async () => ({ ok: false, status: 400, text: async () => "bad field" }), logger: log });
  assert.equal(r.error, null); assert.equal(r.blocked, true);
  r = await fetchTedCandidates({ fetchWithTimeout: async () => ({ ok: false, status: 503, text: async () => "" }), logger: log });
  assert.ok(r.error);
  r = await fetchTedCandidates({ fetchWithTimeout: async () => { throw new Error("net"); }, logger: log });
  assert.ok(r.error);
});
