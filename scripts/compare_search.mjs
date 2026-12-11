/**
 * compare_search.mjs — 用同一批查询让几家搜索服务各搜一遍，输出对比报告。
 * 由工作流的 "compare_search" 选项触发；报告写到 Actions 运行页的 Summary，也打印在日志里。
 * 只用环境变量里有密钥的服务商；不修改 data.json。
 */
import { appendFileSync } from "node:fs";
import { SEARCH_QUERIES } from "./queries.mjs";
import { searchWith, SEARCH_KEY_ENV, PROVIDER_LABEL } from "./providers.mjs";

async function fetchWithTimeout(url, options = {}, ms = 30000) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try { return await fetch(url, { ...options, signal: c.signal }); } finally { clearTimeout(t); }
}

const OFFICIAL = /\.gov(\.|\/|$)|\.go\.[a-z]{2}|\.gob\.|\.gouv\.|\.edu(\.|\/|$)|\.ac\.[a-z]{2}|\.int(\/|$)|un\.org|ungm\.org|unicef\.org|worldbank\.org|adb\.org|afdb\.org|iadb\.org|ted\.europa\.eu|osce\.org|gpe|dgmarket|developmentaid|devex|ppra|ppa\.|zppa|ppip|nest\.go/i;
const TENDER = /tender|bid|rfq|rfp|itb|ifb|procure|invitation|call for|licita|convocatoria|appel d['’]offres|marché|aanbested|тендер|закуп|مناقصة|lelang|pengadaan|招标|采购/i;
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };

const providers = Object.keys(SEARCH_KEY_ENV).filter(p => process.env[SEARCH_KEY_ENV[p]]);
if (!providers.length) { console.error("::error::没有任何搜索服务商的密钥可用。"); process.exit(1); }
console.log(`Comparing providers: ${providers.join(", ")} on ${SEARCH_QUERIES.length} queries`);

const results = {};
for (const p of providers) {
  const perQuery = [];
  let firstError = null;
  for (let i = 0; i < SEARCH_QUERIES.length; i += 4) {
    const batch = SEARCH_QUERIES.slice(i, i + 4);
    const outs = await Promise.all(batch.map(q => searchWith(p, q, { fetchWithTimeout, env: process.env })));
    outs.forEach((o, j) => { if (o.error && !firstError) firstError = o.error; perQuery.push({ query: batch[j], hits: o.hits || [], error: o.error || null }); });
  }
  results[p] = { perQuery, firstError };
}

const urlSets = Object.fromEntries(providers.map(p => [p, new Set(results[p].perQuery.flatMap(q => q.hits.map(h => h.link)).filter(Boolean))]));
const md = [`# 搜索服务商对比（${new Date().toISOString().slice(0, 10)}）`, "", `查询 ${SEARCH_QUERIES.length} 条，每条最多 10 个结果。"官方站点"指政府/教育部/国际机构/采购平台域名；"像招标"指标题含 tender/bid/licitación/appel d'offres 等词。`, ""];
md.push("| 服务商 | 有结果的查询 | 结果总数 | 不重复链接 | 官方站点占比 | 像招标的占比 | 仅它独有的链接 | 错误 |", "|---|---|---|---|---|---|---|---|");
for (const p of providers) {
  const all = results[p].perQuery.flatMap(q => q.hits);
  const uniq = [...urlSets[p]];
  const official = uniq.filter(u => OFFICIAL.test(u)).length;
  const tenderish = all.filter(h => TENDER.test(String(h.title || ""))).length;
  const others = new Set(providers.filter(x => x !== p).flatMap(x => [...urlSets[x]]));
  const onlyMine = uniq.filter(u => !others.has(u)).length;
  const withHits = results[p].perQuery.filter(q => q.hits.length).length;
  const pct = (a, b) => (b ? Math.round(100 * a / b) + "%" : "-");
  md.push(`| ${PROVIDER_LABEL[p]} | ${withHits}/${SEARCH_QUERIES.length} | ${all.length} | ${uniq.length} | ${pct(official, uniq.length)} | ${pct(tenderish, all.length)} | ${providers.length > 1 ? onlyMine : "-"} | ${results[p].firstError ? results[p].firstError.slice(0, 80) : ""} |`);
}
for (const p of providers) {
  md.push("", `## ${PROVIDER_LABEL[p]}：标题像招标的结果（最多 40 条）`, "");
  const seen = new Set(); let n = 0;
  for (const q of results[p].perQuery) for (const h of q.hits) {
    if (n >= 40 || !h.link || seen.has(h.link) || !TENDER.test(String(h.title || ""))) continue;
    seen.add(h.link); n++;
    md.push(`- ${String(h.title).replace(/\s+/g, " ").slice(0, 110)} — ${host(h.link)} — ${h.link}`);
  }
  if (!n) md.push("（没有）");
}
const report = md.join("\n");
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) { try { appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + "\n"); } catch { /* ignore */ } }
