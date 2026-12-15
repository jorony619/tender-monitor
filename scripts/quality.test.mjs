import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeTitleForCompare,
  hasRelevantScope,
  isGenericNonTenderPage,
  isNearDuplicateTender,
  isAlreadyExpired,
  repairStatusInconsistencies
} from "./quality.mjs";

test("duplicate titles survive aggregator decorations and injected sentences", () => {
  const a = "Printing of Numeracy Student Workbooks and Teachers Guides";
  const b = "Printing of Numeracy Student Workbooks and Teachers Guides. there will be Public Bid Opening on Tuesday 22Nd December 2026 at 14:00Hrs Gmt.";
  const c = "【招标公告】Printing of Numeracy Student Workbooks and Teachers Guides Tender, ID 153361331";
  assert.equal(normalizeTitleForCompare(a), normalizeTitleForCompare(b));
  assert.equal(normalizeTitleForCompare(a), normalizeTitleForCompare(c));
});

test("different textbook phases/years stay separate", () => {
  assert.notEqual(
    normalizeTitleForCompare("Supply and Delivery of Course Books Phase 2 2026"),
    normalizeTitleForCompare("Supply and Delivery of Course Books Phase 3 2027")
  );
});

test("relevant scope accepts printing or learning materials, rejects unrelated pages", () => {
  assert.equal(hasRelevantScope({ projectName: " Printing of Numeracy Student Workbooks" }), true);
  assert.equal(hasRelevantScope({ projectName: "图书印制服务项目" }), true);
  assert.equal(hasRelevantScope({ projectName: "Invitation for Bids" }, "Printing textbooks for schools"), true);
  assert.equal(hasRelevantScope({ projectName: "塔吉克斯坦基础设施项目邀请投标公告", summary: { zh: "基础设施项目", en: "Infrastructure project" } }), false);
  assert.equal(hasRelevantScope({
    projectName: "Invitation for Bids",
    summary: { zh: "基础设施项目邀请投标", en: "Infrastructure project invitation" },
    notes: { zh: "页面内容未明确具体印刷范围", en: "Printing scope not stated" }
  }), false);
  assert.equal(hasRelevantScope({ projectName: "出版项目购买服务比选公告", projectType: { zh: "出版服务", en: "Publication Service" } }), false);
});

test("the ADB generic Invitation for Bids false positive is rejected", () => {
  // Real bad row from ADB node 1175406: it was labelled Tajikistan but the
  // linked PDF is a Laos ICT/software project under Loan 4530-LAO.
  const item = {
    projectName: "Invitation for Bids",
    projectType: { zh: "邀请投标", en: "Invitation for Bids" },
    summary: { zh: "塔吉克斯坦基础设施项目邀请投标公告。", en: "Invitation for Bids for infrastructure project in Tajikistan." },
    notes: { zh: "页面内容未明确具体印刷范围，需进一步核实。", en: "Page content does not specify the printing scope." }
  };
  assert.equal(hasRelevantScope(item, "ADB Invitation for Bids"), false);
  assert.equal(hasRelevantScope(item, "Invitation for Bids for an ICT project in Lao PDR"), false);
});

test("generic buyer-profile or analysis pages are not tenders", () => {
  const page = {
    projectName: "茂名市茂南区金塘镇人民政府招标采购分析",
    summary: { zh: "招标采购数据汇总分析。", en: "Summary analysis of procurement data." },
    sourceUrl: "https://www.yfbzb.com/purchaser/3492.html"
  };
  assert.equal(isGenericNonTenderPage(page), true);
  assert.equal(isGenericNonTenderPage({ projectName: "印刷服务公开招标", sourceUrl: "https://example.gov.cn/tender/123.html" }), false);
});

test("near-duplicate detection catches relisted notices but not different phases", () => {
  const base = {
    country: { zh: "塞拉利昂", en: "Sierra Leone" },
    sourceUrl: "https://www.sierraleonetenders.com/tender/a.php",
    issuer: "UNICEF"
  };
  const a = { ...base, projectName: "Printing of Numeracy Student Workbooks Tender, ID 153361331", deadlineBeijing: "2026-12-21" };
  const b = { ...base, projectName: "Printing of Numeracy Student Workbooks and Teachers Guides", deadlineBeijing: "2026-12-22" };
  assert.equal(isNearDuplicateTender(a, b), true);

  assert.equal(isNearDuplicateTender(
    { ...base, projectName: "Supply and Delivery of Course Books Phase 2 2026", deadlineBeijing: "2026-12-22" },
    { ...base, projectName: "Supply and Delivery of Course Books Phase 3 2027", deadlineBeijing: "2026-12-22" }
  ), false);
  assert.equal(isNearDuplicateTender(
    { ...base, projectName: "Printing of Numeracy Student Workbooks Tender, ID 153361331", deadlineBeijing: "2026-12-22" },
    { ...base, projectName: "Printing of Numeracy Student Workbooks and Teachers Guides", deadlineBeijing: "2027-03-22" }
  ), false);
});

test("a newly found tender with an already-past deadline is identified as expired", () => {
  assert.equal(isAlreadyExpired({ deadlineBeijing: "2026-12-10 16:00" }, "2026-12-15"), true);
  assert.equal(isAlreadyExpired({ deadlineBeijing: "2026-12-15 23:59" }, "2026-12-15"), false);
  assert.equal(isAlreadyExpired({ deadlineBeijing: "" }, "2026-12-15"), false);
});

test("repairs future-deadline rows wrongly marked expired or deadline-unconfirmed", () => {
  const ps = [
    {
      id: 140, grade: "D", deadlineBeijing: "2026-12-21 14:00",
      gradeLabel: { zh: "D-已错过/归档", en: "D — Missed / archived" },
      status: { zh: "已过期", en: "Expired" },
      notes: { zh: "旧备注", en: "old note" }
    },
    {
      id: 149, grade: "B", deadlineBeijing: "2026-12-22",
      gradeLabel: { zh: "B-发邮件确认", en: "B — Confirm by email" },
      status: { zh: "开放中，截止日期未确认，需核实", en: "Open, deadline not confirmed — needs verification" }
    },
    {
      id: 200, grade: "B", deadlineBeijing: "2026-12-22",
      status: { zh: "已投标", en: "Submitted" }
    },
    {
      id: 201, grade: "D", deadlineBeijing: "2026-12-22",
      gradeLabel: { zh: "D-仅限本地供应商", en: "D — Local suppliers only" },
      status: { zh: "已关闭", en: "Closed" }
    },
    {
      id: 202, grade: "D", deadlineBeijing: "2026-12-01",
      gradeLabel: { zh: "D-已错过/归档", en: "D — Missed / archived" },
      status: { zh: "已过期", en: "Expired" }
    }
  ];

  assert.equal(repairStatusInconsistencies(ps, "2026-12-15"), 2);
  assert.equal(ps[0].grade, "C");
  assert.equal(ps[0].status.zh, "开放（截止日期需核实）");
  assert.match(ps[0].notes.zh, /自动校正/);
  assert.equal(ps[1].grade, "B");
  assert.equal(ps[1].status.zh, "开放");
  assert.equal(ps[2].status.zh, "已投标");
  assert.equal(ps[3].grade, "D");
  assert.equal(ps[3].status.zh, "已关闭");
  assert.equal(ps[4].grade, "D");
  assert.equal(ps[4].status.zh, "已过期");
});
