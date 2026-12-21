import test from "node:test";
import assert from "node:assert/strict";
import { fetchTedCandidates, parseTedDate, parseTedDeadline, pickText, tedToProject, isTextbookNotice, pruneTedRows, isOpenCallType } from "./ted_source.mjs";

const log = { log() {}, warn() {} };
const NOTICES = { notices: [
  { "publication-number": "700001-2026", "notice-title": { eng: "Malta – Printed books – Supply and delivery of school textbooks", fra: "Impression" }, "buyer-name": { eng: ["Ministry of Education of X"] }, "organisation-country-buyer": ["BEL"], "publication-date": "2026-11-20+01:00", "deadline-receipt-tender-date-lot": ["2026-12-20T12:00:00+01:00"], links: { html: { ENG: "https://ted.europa.eu/en/notice/-/detail/700001-2026" } } },
  { "publication-number": "700002-2026", "notice-title": { eng: "Office furniture" }, "buyer-name": "Town hall", "publication-date": "2026-11-20", "deadline-receipt-tenders-date-lot": "2026-12-01" }
] };
const ok = (j) => ({ ok: true, status: 200, json: async () => j, text: async () => JSON.stringify(j) });

test("helpers", () => {
  assert.equal(pickText({ fra: "a", eng: ["b"] }), "b");
  assert.deepEqual(parseTedDate("2026-12-20T12:00:00+01:00"), { ymd: "2026-12-20", beijing: "2026-12-20 19:00" });
  assert.equal(parseTedDate("2026-12-20+01:00").beijing, "2026-12-20 23:59");
  assert.deepEqual(parseTedDeadline(["2027-01-13+01:00"], ["09:00:00+01:00"]), { ymd: "2027-01-13", beijing: "2027-01-13 16:00" });
  assert.deepEqual(parseTedDeadline("2027-01-07+01:00", ["12:00:00+01:00"]), { ymd: "2027-01-07", beijing: "2027-01-07 19:00" });
  assert.deepEqual(parseTedDeadline("2027-01-13+01:00", undefined), { ymd: "2027-01-13", beijing: "2027-01-13 23:59" });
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

test("falls back to the minimal field set when TED rejects a field name", async () => {
  const bodies = [];
  const f = async (url, o) => {
    const b = JSON.parse(o.body); bodies.push(b.fields.length);
    if (b.fields.includes("organisation-country-buyer") || b.fields.includes("notice-type")) return { ok: false, status: 400, text: async () => '{"message":"Parameter \'fields\' contains unsupported value"}' };
    return ok({ notices: [{ "publication-number": "9-2026", "notice-title": "Greece – Textbooks – Printing of textbooks", "buyer-name": "Ministry of Education", "publication-date": "2026-11-20", "deadline-receipt-tender-date-lot": "2027-01-15" }] });
  };
  const r = await fetchTedCandidates({ fetchWithTimeout: f, today: "2026-12-02", logger: log });
  assert.equal(r.error, null); assert.ok(!r.blocked);
  assert.deepEqual(bodies, [8, 6, 4]);
  assert.equal(r.items.length, 1);
});

test("scope filter: only textbook notices, no expired, no duplicates, hard cap", async () => {
  assert.equal(isTextbookNotice("France – Printing services – Impression du magazine"), false);
  assert.equal(isTextbookNotice("Ireland – School books – CL3028DPS - Dynamic Purchasing System"), true);
  assert.equal(isTextbookNotice("Romania – Textbooks – manuale"), true);
  const mk = (i, title, dl) => ({ "publication-number": `${i}-2026`, "notice-title": title, "buyer-name": "B" + i, "deadline-receipt-tender-date-lot": [dl] });
  const list = [mk(1, "Ireland – School books – DPS", "2027-01-10"), mk(2, "Ireland – School books – DPS", "2027-01-10"),
    mk(3, "France – Printing services – magazine", "2027-01-10"), mk(4, "Spain – Textbooks – libros", "2026-11-01"),
    ...Array.from({ length: 40 }, (_, i) => mk(100 + i, `Country – Textbooks – lot ${i}`, "2027-02-01"))];
  const r = await fetchTedCandidates({ fetchWithTimeout: async () => ok({ notices: list }), today: "2026-12-03", logger: log });
  assert.ok(r.items.length <= 15);
  assert.equal(r.items.filter(i => /DPS/.test(i.projectName)).length, 1);
  assert.ok(!r.items.some(i => /magazine|libros/.test(i.projectName)));
});
test("entities decoded; prune removes junk and expired but keeps good rows", () => {
  const row = (id, name, dl, st = "新发现") => ({ id, sourcePlatform: "TED 欧盟官方招标库", sourceUrl: "https://ted.europa.eu/x" + id, projectName: name, deadlineBeijing: dl, status: { zh: st, en: "x" } });
  const ps = [row(1, "France – Printing services – Le Mag", "2026-12-20 23:59"), row(2, "Ireland – School books – DPS", "2026-12-20 23:59"),
    row(7, "Ireland – School books – award, no deadline", ""),
    row(3, "Spain – Textbooks – old", "2026-11-01 23:59"), row(4, "France – Printing services – tracked by user", "2026-12-20 23:59", "跟进中"),
    { id: 5, sourcePlatform: "OSCE", sourceUrl: "https://procurement.osce.org/x", projectName: "Printing", status: { zh: "新发现" } }];
  ps.push(row(6, "Ireland – School books – DPS", "2026-12-20 23:59"));
  assert.equal(pruneTedRows(ps, "2026-12-03"), 4);
  assert.deepEqual(ps.map(p => p.id).sort(), [2, 4, 5]);
});

test("award/result notices and notices without a deadline are not tenders", async () => {
  assert.equal(isOpenCallType("can-standard"), false);
  assert.equal(isOpenCallType(["cn-standard"]), true);
  assert.equal(isOpenCallType(undefined), null);
  const base = { "notice-title": "Ireland – School books – DPS", "buyer-name": "B" };
  const list = [
    { ...base, "publication-number": "1-2026", "notice-type": "can-standard", "deadline-receipt-tender-date-lot": ["2027-02-01"] },
    { ...base, "notice-title": "Ireland – School books – no deadline", "publication-number": "2-2026", "notice-type": "cn-standard" },
    { ...base, "notice-title": "Netherlands – School books – open", "publication-number": "3-2026", "notice-type": "cn-standard", "deadline-receipt-tender-date-lot": ["2027-02-01"] }
  ];
  const r = await fetchTedCandidates({ fetchWithTimeout: async () => ok({ notices: list }), today: "2026-12-03", logger: log });
  assert.deepEqual(r.items.map(i => i.projectNo), ["3-2026"]);
});
