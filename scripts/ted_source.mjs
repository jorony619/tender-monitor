/**
 * ted_source.mjs — 欧盟 TED（Tenders Electronic Daily）官方公告库
 *
 * 各欧盟国家教育部/教育机构的教材、出版物印刷招标都会发布在 TED。TED 有公开的
 * 检索接口（v3），不需要登录。这里按 CPV 采购分类码（印刷书籍/教科书/印刷服务）检索
 * 近期仍开放的公告。
 *
 * 注意：写这个模块时无法从开发环境访问 api.ted.europa.eu，请求字段名是按 TED v3 文档
 * 写的，未经真实站点验证。因此：
 *   - 永远不抛异常，返回 { items, listed, error, blocked }
 *   - 接口返回 4xx（请求格式/字段不被接受或被拦截）→ blocked:true，不亮页面黄条，
 *     但会在 Actions 日志里打 ::warning:: 并附上响应开头，方便一次定位
 *   - 网络错误 / 5xx → error（页面黄条）
 *   - 解析到 0 条不算错误（TED 近期可能真的没有）
 */

import { isRelevant, EDU_RE } from "./osce_source.mjs";

export const TED_ENDPOINT = "https://api.ted.europa.eu/v3/notices/search";
const MAX_ITEMS = 15; // hard cap per run: this source must never flood the dashboard
const UA = "tender-monitor/1.0 (+https://github.com/jorony619/tender-monitor)";

// CPV：印刷书籍 / 学校用书 / 教科书 / 出版物 / 印刷与交付服务
export const TED_CPV = ["22100000", "22110000", "22111000", "22112000", "22113000", "22120000", "79800000", "79810000", "79823000", "79824000"];
// Field names as documented/used by TED's v3 API. The first set is what we want; if TED
// rejects a field name (HTTP 400 "unsupported value") we retry with the minimal set so a
// wrong guess degrades gracefully (no deadline/country) instead of losing the whole source.
const FIELD_SETS = [
  ["publication-number", "notice-title", "buyer-name", "organisation-country-buyer", "publication-date", "deadline-receipt-tender-date-lot", "deadline-receipt-tender-time-lot", "notice-type"],
  ["publication-number", "notice-title", "buyer-name", "publication-date", "deadline-receipt-tender-date-lot", "notice-type"],
  ["publication-number", "notice-title", "buyer-name", "publication-date"]
];

// TED titles look like "Country – CPV category (English) – original title". Plain municipal
// printing (magazines, tickets, office printers...) is NOT what we want; only keep notices whose
// CPV category or title is about textbooks / school books / learning materials.
const TEXTBOOK_RE = /textbook|school\s?books?|schoolbook|workbook|learners?'?\s+(?:book|material)|learning materials?|teaching materials?|teacher'?s? guides?|educational (?:material|publication)/i;
export function decodeEntities(t) {
  return String(t || "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}
export function isTextbookNotice(title) {
  return TEXTBOOK_RE.test(decodeEntities(title));
}

/**
 * TED also publishes RESULT notices (contract award "can-*", modifications, prior information).
 * Those are not open tenders. A real open call for tenders is a contract notice ("cn-*", or a
 * prior-information notice used as a call for competition "pin-cfc-*") with a future submission deadline.
 */
export function isOpenCallType(noticeType) {
  const t = pickText(noticeType).toLowerCase();
  if (!t) return null; // unknown: decided by the deadline rule alone
  return /^cn-|^pin-cfc|^qu-/.test(t);
}

/** 多语言字段 {eng:[...]/"..." , fra:...} → 一个字符串，优先英文 */
export function pickText(v) {
  if (v == null) return "";
  if (typeof v === "string") return v.trim();
  if (Array.isArray(v)) return pickText(v[0]);
  if (typeof v === "object") {
    for (const k of ["eng", "ENG", "en"]) if (v[k] != null) return pickText(v[k]);
    const first = Object.values(v)[0];
    return pickText(first);
  }
  return String(v);
}

function pickLink(links, pubNo) {
  try {
    const html = links && links.html;
    if (html && typeof html === "object") {
      const u = html.ENG || html.eng || Object.values(html)[0];
      if (u) return String(u);
    }
  } catch { /* fall through */ }
  return `https://ted.europa.eu/en/notice/-/detail/${encodeURIComponent(pubNo)}`;
}

/** TED 日期："2026-12-20+01:00" / "2026-12-20T12:00:00+01:00" / "20261220" → {ymd, beijing} */
export function parseTedDate(v) {
  const s = pickText(Array.isArray(v) ? v[0] : v);
  const m = s.match(/(\d{4})-?(\d{2})-?(\d{2})(?:T(\d{2}):(\d{2})(?::\d{2})?)?\s*(Z|[+-]\d{2}:?\d{2})?/);
  if (!m) return null;
  const ymd = `${m[1]}-${m[2]}-${m[3]}`;
  if (m[4] === undefined) return { ymd, beijing: `${ymd} 23:59` };
  let offMin = 0;
  if (m[6] && m[6] !== "Z") {
    const sign = m[6][0] === "-" ? -1 : 1;
    const digits = m[6].slice(1).replace(":", "");
    offMin = sign * (+digits.slice(0, 2) * 60 + +digits.slice(2, 4));
  }
  const utc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - offMin * 60000;
  return { ymd, beijing: new Date(utc + 8 * 3600000).toISOString().slice(0, 16).replace("T", " ") };
}

/**
 * TED's search API exposes the submission date and time as two separate
 * fields. Merge them (date "2027-01-13+01:00", time "09:00:00+01:00") before
 * converting to Beijing time. If the time field is absent, fall back to the
 * date-only parser (which uses end of day).
 */
export function parseTedDeadline(dateValue, timeValue) {
  const dateText = pickText(Array.isArray(dateValue) ? dateValue[0] : dateValue);
  const timeText = pickText(Array.isArray(timeValue) ? timeValue[0] : timeValue);
  if (!dateText) return null;
  if (!timeText) return parseTedDate(dateValue);
  const dm = dateText.match(/^(\d{4})-?(\d{2})-?(\d{2})/);
  const tm = timeText.match(/^(\d{2}):(\d{2})(?::\d{2})?\s*(Z|[+-]\d{2}:?\d{2})?/);
  if (!dm || !tm) return parseTedDate(dateValue);
  const dateOffset = (dateText.match(/(Z|[+-]\d{2}:?\d{2})\s*$/) || [])[1] || "";
  const offset = tm[3] || dateOffset;
  return parseTedDate(`${dm[1]}-${dm[2]}-${dm[3]}T${tm[1]}:${tm[2]}${offset}`);
}

export function tedToProject(n, todayYmd) {
  const pubNo = pickText(n["publication-number"]);
  const title = decodeEntities(pickText(n["notice-title"]));
  const buyer = pickText(n["buyer-name"]);
  const country = pickText(n["organisation-country-buyer"] || n["buyer-country"]);
  const dl = parseTedDeadline(
    n["deadline-receipt-tender-date-lot"] || n["deadline-receipt-tenders-date-lot"],
    n["deadline-receipt-tender-time-lot"]
  );
  const pub = parseTedDate(n["publication-date"]);
  const isOpen = dl ? dl.ymd >= todayYmd : true;
  const isEdu = EDU_RE.test(title) || /minist|educat|school|ministerio|éducation|bildung/i.test(buyer);

  let grade, gradeLabel;
  if (!isOpen) { grade = "D"; gradeLabel = { zh: "D-已错过/归档", en: "D — Missed / archived" }; }
  else if (isEdu) { grade = "B"; gradeLabel = { zh: "B-发邮件确认", en: "B — Confirm by email" }; }
  else { grade = "C"; gradeLabel = { zh: "C-非教材类印刷，低优先级", en: "C — Non-textbook printing, low priority" }; }

  return {
    sample: false,
    verified: true,
    region: "international",
    discoveryDate: todayYmd,
    sourcePlatform: "TED 欧盟官方招标库 / TED (ted.europa.eu)",
    issuer: buyer || "EU contracting authority",
    country: { zh: country, en: country },
    projectName: title,
    projectNo: pubNo,
    projectType: isEdu
      ? { zh: "教材/出版物印刷", en: "Textbook / publication printing" }
      : { zh: "印刷服务（非教材类）", en: "Printing service (non-textbook)" },
    summary: {
      zh: `${buyer || "欧盟采购方"} 在 TED 发布的公告：${title}`,
      en: `Notice published on TED by ${buyer || "an EU contracting authority"}: ${title}`
    },
    fundingSource: buyer || "EU member state",
    publishDate: pub ? pub.ymd : undefined,
    deadlineLocal: dl ? dl.ymd : undefined,
    deadlineBeijing: dl ? dl.beijing : undefined,
    sourceUrl: pickLink(n.links, pubNo),
    grade,
    gradeLabel,
    nextAction: isOpen
      ? {
          zh: "打开公告页，核对是否允许欧盟以外的供应商投标（中国企业通常需要确认资格）、语言要求、交期与保函要求。",
          en: "Open the notice, check whether suppliers from outside the EU may bid (Chinese companies usually need to confirm eligibility), language, delivery date and guarantee requirements."
        }
      : { zh: "已过截止日期，仅作参考。", en: "Past deadline; kept as reference only." },
    status: isOpen ? { zh: "新发现", en: "Newly discovered" } : { zh: "已过期", en: "Expired" },
    notes: {
      zh: "来自欧盟 TED 官方检索接口（直接抓取，未经AI改写）。欧盟成员国教育部门招标多为本国语言，且不一定向中国供应商开放，以招标文件为准。",
      en: "Taken directly from the official TED search API (not web search, not AI-rewritten). EU education tenders are often in the national language and may not be open to Chinese suppliers; the tender documents decide."
    }
  };
}

function yyyymmdd(d) {
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

/**
 * @param {object} opts
 * @param {(url:string, options?:object, timeoutMs?:number)=>Promise<Response>} opts.fetchWithTimeout
 */
export async function fetchTedCandidates({ fetchWithTimeout, today, logger = console } = {}) {
  const todayYmd = today || new Date().toISOString().slice(0, 10);
  const since = new Date(new Date(todayYmd + "T00:00:00Z").getTime() - 45 * 86400000);
  const query = `classification-cpv IN (${TED_CPV.join(" ")}) AND publication-date>=${yyyymmdd(since)}`;
  logger.log("Fetching TED (EU) notices...");

  const notices = [];
  let blockedNote = null;
  try {
    for (const fields of FIELD_SETS) {
      notices.length = 0;
      blockedNote = null;
      let retryWithNextFields = false;
      for (let page = 1; page <= 3; page++) {
        const res = await fetchWithTimeout(TED_ENDPOINT, {
          method: "POST",
          headers: { "User-Agent": UA, "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ query, fields, page, limit: 50, scope: "ACTIVE", paginationMode: "PAGE_NUMBER" })
        }, 30000);
        if (!res.ok) {
          const body = await res.text().catch(() => "");
          if (res.status >= 400 && res.status < 500) {
            blockedNote = `TED API answered ${res.status}: ${String(body).replace(/\s+/g, " ").slice(0, 600)}`;
            if (res.status === 400 && /fields/i.test(body)) retryWithNextFields = true;
            break;
          }
          throw new Error(`${res.status} TED search`);
        }
        const json = await res.json();
        const list = Array.isArray(json && json.notices) ? json.notices : [];
        notices.push(...list);
        if (list.length < 50) break;
      }
      if (blockedNote && retryWithNextFields && fields !== FIELD_SETS[FIELD_SETS.length - 1]) {
        logger.warn(`  TED rejected the field list, retrying with fewer fields. (${blockedNote.slice(0, 200)})`);
        continue;
      }
      break;
    }
  } catch (e) {
    const error = `TED fetch failed: ${String(e.message || e).slice(0, 200)}`;
    logger.warn(`  ${error}`);
    return { items: [], listed: notices.length, error };
  }

  if (blockedNote) {
    logger.warn(`::warning::TED source skipped — ${blockedNote} (request format may need adjusting)`);
    return { items: [], listed: 0, error: null, blocked: true };
  }

  logger.log(`  TED: ${notices.length} notice(s) parsed.`);
  const seen = new Set();
  const seenTitles = new Set();
  const items = [];
  let skippedExpired = 0;
  let skippedResults = 0;
  for (const n of notices) {
    const title = decodeEntities(pickText(n["notice-title"]));
    const pubNo = pickText(n["publication-number"]);
    if (!title || !pubNo || seen.has(pubNo)) continue;
    seen.add(pubNo);
    if (!isTextbookNotice(title)) continue;
    const open = isOpenCallType(n["notice-type"]);
    if (open === false) { skippedResults++; continue; } // award / modification / prior-information notice
    const dl = parseTedDeadline(
      n["deadline-receipt-tender-date-lot"] || n["deadline-receipt-tenders-date-lot"],
      n["deadline-receipt-tender-time-lot"]
    );
    // No submission deadline = not an open call (award notices have none); past deadline = closed.
    if (!dl) { skippedResults++; continue; }
    if (dl.ymd < todayYmd) { skippedExpired++; continue; }
    // e.g. dozens of identical "Dynamic Purchasing System for school books" notices, one per school
    const titleKey = title.toLowerCase().replace(/\s+/g, " ");
    if (seenTitles.has(titleKey)) continue;
    seenTitles.add(titleKey);
    items.push(tedToProject(n, todayYmd));
    if (items.length >= MAX_ITEMS) break;
  }
  if (skippedExpired || skippedResults) logger.log(`  skipped ${skippedExpired} closed and ${skippedResults} result/no-deadline textbook notice(s).`);
  logger.log(`  ${items.length} textbook/school-book notice(s) kept.`);
  return { items, listed: notices.length, error: null };
}

/**
 * One-off cleanup for rows an earlier, looser version of this source added: remove TED rows
 * that are untouched ("newly discovered") and are not textbook notices or are already expired.
 * Returns the number of rows removed (mutates the array).
 */
export function pruneTedRows(projects, todayYmd) {
  let removed = 0;
  for (let i = projects.length - 1; i >= 0; i--) {
    const p = projects[i];
    if (!/TED/.test(String(p.sourcePlatform || "")) || !/ted\.europa\.eu/.test(String(p.sourceUrl || ""))) continue;
    const st = p.status && typeof p.status === "object" ? `${p.status.zh} ${p.status.en}` : String(p.status || "");
    const untouched = /新发现|已过期|Newly discovered|Expired/i.test(st);
    const dl = String(p.deadlineBeijing || "").slice(0, 10);
    const expired = dl && dl < todayYmd;
    // no deadline = almost certainly a result (award) notice added by the earlier version
    if (untouched && (!isTextbookNotice(p.projectName) || expired || !/\d{4}-\d{2}-\d{2}/.test(String(p.deadlineBeijing || "")))) { projects.splice(i, 1); removed++; }
  }
  // Same notice repeated once per buyer (e.g. one DPS per Irish school): keep the first, drop untouched repeats.
  const seenTitle = new Set();
  for (let i = 0; i < projects.length; i++) {
    const p = projects[i];
    if (!/TED/.test(String(p.sourcePlatform || "")) || !/ted\.europa\.eu/.test(String(p.sourceUrl || ""))) continue;
    const key = String(p.projectName || "").toLowerCase().replace(/\s+/g, " ");
    const st = p.status && typeof p.status === "object" ? `${p.status.zh} ${p.status.en}` : String(p.status || "");
    if (seenTitle.has(key) && /新发现|Newly discovered/i.test(st)) { projects.splice(i, 1); i--; removed++; continue; }
    seenTitle.add(key);
  }
  return removed;
}
