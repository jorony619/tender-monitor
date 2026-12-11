// Search queries shared by update_tenders.mjs and compare_search.mjs
export const INTL_QUERIES = [
  "UNGM tender printing textbooks workbooks",
  "UNICEF supply printing workbooks teacher guide tender",
  "World Bank procurement notice printing textbooks",
  "ADB invitation for bids printing textbooks learning materials",
  "UNESCO UNHCR UNRWA printing textbooks tender",
  "GPE ECW education printing materials tender",
  "dgMarket Devex printing textbooks tender",
  "TED europa printing textbooks tender",
  "site:bidsinfo.com printing textbooks tender"
];

// National ministries of education / national e-procurement portals, in the
// languages those portals publish in. Search engines cover these thinly, so this
// is a broad net, not a guarantee of full coverage.
export const MINISTRY_QUERIES = [
  "Ministry of Education invitation to bid printing and delivery of textbooks 2026",
  "Ministry of Education tender printing teachers guides learners books Africa",
  "Ministry of Education tender printing textbooks Asia Pacific Caribbean",
  "appel d'offres Ministère de l'Éducation impression manuels scolaires 2026",
  "licitación Ministerio de Educación impresión libros de texto 2026",
  "licitação Ministério da Educação impressão livros didáticos 2026",
  "مناقصة وزارة التربية والتعليم طباعة الكتب المدرسية 2026",
  "тендер Министерство образования печать учебников 2026",
  "lelang Kementerian Pendidikan pencetakan buku teks 2026",
  "e-procurement textbooks printing tender site:go.ke OR site:gov.zm OR site:gov.ng OR site:go.tz OR site:gov.gh OR site:go.ug"
];

export const DOMESTIC_QUERIES = [
  "教材印刷 公开招标 招标公告 预算金额 万元 site:gov.cn",
  "教辅资料印刷服务 招标公告 预算金额 万元 site:gov.cn",
  "学校 教材 教辅 印刷 采购公告 预算金额 万元 site:gov.cn"
];

export const SEARCH_QUERIES = [...INTL_QUERIES, ...MINISTRY_QUERIES, ...DOMESTIC_QUERIES];
