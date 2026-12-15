/**
 * Data-quality helpers shared by the updater and its tests.
 *
 * These are deliberately independent of network access and the AI model so the
 * same rules can be tested against real -- and deliberately bad -- rows.
 */

const PRINTING_TERM = /print(?:ing|ed)?|re-?print|imprim|impres(?:i[oó]n|o|ao|ão)|impress(?:ao|ão|ione)|cetak|kuchapisha|печат|типограф|طباع|印刷|印制|印务|胶印|打印/i;
const LEARNING_MATERIAL_TERM = /text\s*books?|work\s*books?|teacher['’]?s?\s*guides?|learner['’]?s?\s*books?|course\s*books?|school\s+(?:text\s*)?books?|exercise\s+books?|learning\s+materials?|instructional\s+materials?|teaching\s+materials?|教材|教科书|课本|教辅|作业册|教师用书|学习材料|教学资源|教学材料/i;

const NON_TENDER_PAGE = /招标采购分析|采购分析|综合分析|汇总分析|summary analysis|not a specific tender|非具体招标公告/i;
// B2B sites commonly have profile pages for a buyer (not a tender). A row whose
// source is such a profile is never an individually identifiable opportunity.
const PROFILE_PATH = /\/(?:purchaser|supplier|company|buyer)\/\d+(?:\/|\.html?)?$/i;

function text(value) {
  if (!value) return "";
  if (typeof value === "object") return [value.zh, value.en].filter(Boolean).join(" ");
  return String(value);
}

function decodeEntities(value) {
  return String(value || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
}

/**
 * Canonical title used for duplicate checks. Aggregators decorate the same
 * notice with "Tender, ID 123", "[招标公告]", or inject the bid-opening sentence
 * into the title. Those decorations must not turn one notice into two rows.
 */
export function normalizeTitleForCompare(name) {
  let t = decodeEntities(name).replace(/<[^>]*>/g, " ").normalize("NFKC").trim();
  for (let i = 0; i < 3; i++) {
    const next = t.replace(/^\s*(?:【[^】]{1,12}】|\[[^\]]{1,12}\]|［[^］]{1,12}］|（[^）]{1,12}）|\([^)]{1,12}\))\s*/, "");
    if (next === t) break;
    t = next;
  }
  // "There will be a public bid opening..." is an extra sentence, not the title.
  t = t.replace(/[\s.,;:–—-]*(?:there\s+will\s+be\s+)?(?:a\s+)?public\s+bid\s+opening\b[\s\S]*$/i, "");
  // Trailing reference numbers supplied by an aggregator, e.g. "Tender, ID 153361331".
  t = t.replace(/[\s,;:()\-–—]*(?:tender\s+)?(?:id|ref(?:erence)?|notice|bid|project)\s*(?:no\.?|number|#)?\s*[:#-]?\s*\d{3,}\s*$/i, "");
  // A trailing generic notice-type word does not identify a different tender.
  if (/\s/.test(t)) t = t.replace(/\s+(?:tender|itb|ifb|rfq|rfp|notice)\s*$/i, "");
  return t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/**
 * Keep textbook learning-material tenders and printing work. We intentionally
 * accept the latter too: domestic print buyers sometimes tender a general
 * printing service without repeating "textbook" in the row title.
 */
export function hasRelevantScope(item, sourceText = "") {
  const haystack = [
    item && item.projectName,
    text(item && item.projectType),
    text(item && item.summary),
    sourceText
  ].filter(Boolean).join(" ");
  return PRINTING_TERM.test(haystack) || LEARNING_MATERIAL_TERM.test(haystack);
}

/** Detect listing/analysis/profile pages that are not an individual tender. */
export function isGenericNonTenderPage(item) {
  const label = [text(item && item.projectName), text(item && item.summary), text(item && item.notes)].join(" ");
  if (NON_TENDER_PAGE.test(label)) return true;
  try {
    const pathname = new URL(String(item && item.sourceUrl || "")).pathname;
    if (PROFILE_PATH.test(pathname)) return true;
  } catch {
    // No valid URL is handled by the sourceUrl check in the updater.
  }
  return false;
}

function countryLabel(item) {
  return text(item && item.country).toLowerCase().replace(/\s+/g, " ").trim();
}

function sourceHost(item) {
  try {
    return new URL(String(item && item.sourceUrl || "")).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function issuerLabel(item) {
  return text(item && item.issuer).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function deadlineYmd(item) {
  const m = String(item && item.deadlineBeijing || "").match(/(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : "";
}

/**
 * True only when a parseable deadline is already before the Beijing date.
 * A missing/unknown deadline is not considered expired (the caller grades that
 * separately), so this is safe to use as a pre-insertion filter.
 */
export function isAlreadyExpired(item, todayYmd) {
  const deadline = deadlineYmd(item);
  return Boolean(deadline && deadline < todayYmd);
}

/**
 * Catch the same notice re-listed under a new aggregator ID or with the
 * bid-opening sentence appended. This is intentionally stricter than title
 * equality: it requires the same buyer country, compatible deadlines, and
 * either the same source host or a matching issuer, so separate phases/lots
 * with similar names are not collapsed.
 */
export function isNearDuplicateTender(a, b) {
  if (!a || !b) return false;
  const ta = normalizeTitleForCompare(a.projectName);
  const tb = normalizeTitleForCompare(b.projectName);
  if (!ta || !tb || ta === tb) return false;

  const ca = countryLabel(a);
  const cb = countryLabel(b);
  if (ca && cb && ca !== cb) return false;

  const short = ta.length <= tb.length ? ta : tb;
  const long = ta.length <= tb.length ? tb : ta;
  if (short.length < 25 || short.split(" ").length < 4 || !long.includes(short)) return false;

  // A phase/year difference in the title is a different procurement.
  const nums = (s) => (s.match(/\b\d+\b/g) || []).sort().join(",");
  if (nums(ta) !== nums(tb)) return false;

  const da = deadlineYmd(a);
  const db = deadlineYmd(b);
  if (da && db) {
    const diffDays = Math.abs(Date.parse(`${da}T00:00:00Z`) - Date.parse(`${db}T00:00:00Z`)) / 86400000;
    if (diffDays > 3) return false;
  }

  const sameHost = sourceHost(a) && sourceHost(a) === sourceHost(b);
  const ia = issuerLabel(a);
  const ib = issuerLabel(b);
  const sameIssuer = ia && ib && (ia === ib || ia.includes(ib) || ib.includes(ia));
  return Boolean(sameHost || sameIssuer);
}

/**
 * Repair contradictions that a previous model update may have written to an
 * existing row. A future deadline means the row cannot already be expired;
 * it also cannot still be "deadline not confirmed". Only automatic-looking
 * statuses are touched, so statuses such as 已投标 / Submitted are preserved.
 *
 * Returns the number of rows changed.
 */
export function repairStatusInconsistencies(projects, todayYmd) {
  let changed = 0;
  for (const p of projects) {
    const m = String(p.deadlineBeijing || "").match(/(\d{4})-(\d{2})-(\d{2})/);
    if (!m || `${m[1]}-${m[2]}-${m[3]}` < todayYmd) continue; // past/missing deadlines belong to expireStaleProjects

    const statusText = text(p.status);
    const labelText = text(p.gradeLabel);
    const manualStatus = /已投标|投标中|已提交|跟进中|已关闭|已中标|submitted|bid submitted|following up|closed|won/i.test(statusText);
    if (manualStatus) continue;

    // A future deadline can be a local-supplier-only / low-priority D row, but
    // "D — missed/expired" paired with a future deadline is a data error.
    const looksAutomaticallyExpired = p.grade === "D"
      && /已过期|已错过|expired|missed/i.test(`${statusText} ${labelText}`)
      && /错过|归档|过期|missed|archived|expired/i.test(labelText);
    if (looksAutomaticallyExpired) {
      p.grade = "C";
      p.gradeLabel = { zh: "C-状态已自动校正，需核实", en: "C — Status corrected, needs verification" };
      p.status = { zh: "开放（截止日期需核实）", en: "Open (verify deadline)" };
      const addZh = " [自动校正：截止日期仍在未来，但原状态误标为已过期；已改为 C 类，需人工确认]";
      const addEn = " [Auto-corrected: the deadline is still in the future but the row was marked expired; changed to grade C for manual review]";
      p.notes = {
        zh: (text(p.notes) ? `${text(p.notes)}${addZh}` : addZh.trim()),
        en: `${(p.notes && typeof p.notes === "object" && p.notes.en) || ""}${addEn}`.trim()
      };
      changed++;
      continue;
    }

    // A/B with a confirmed future deadline must not tell the reader that the
    // deadline could not be confirmed.
    if ((p.grade === "A" || p.grade === "B") && /截止日期未确认|截止时间未确认|deadline not confirmed|deadline could not be confirmed/i.test(statusText)) {
      p.status = { zh: "开放", en: "Open" };
      changed++;
    }
  }
  return changed;
}
