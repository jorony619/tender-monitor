/**
 * providers.mjs — 可切换的搜索 / 模型服务商（博查之外的选择）
 *
 * 搜索：tavily | serper | zhipu     （博查仍在 update_tenders.mjs 里，provider = "bocha"）
 * 模型：zhipu  | deepseek           （任何 OpenAI 兼容接口都可以，见 CHAT_ENDPOINTS）
 *
 * 通过环境变量选择（工作流里读 GitHub 的 Variables，改一下变量就能切换，不用改代码）：
 *   SEARCH_PROVIDER = bocha(默认) | tavily | serper | zhipu
 *   MODEL_PROVIDER  = bocha(默认) | zhipu | deepseek
 *   密钥（放在 GitHub Secrets）：TAVILY_API_KEY / SERPER_API_KEY / ZHIPU_API_KEY / DEEPSEEK_API_KEY
 *   MODEL_NAME      可选，覆盖默认模型名
 *
 * 注意：这些接口的请求格式是按各家公开文档写的，开发环境无法联网验证，
 * 所以所有函数都不抛异常，失败时返回 { hits: [], status, error }，由主脚本计入"搜索健康度"。
 */

export const SEARCH_KEY_ENV = { bocha: "BOCHA_API_KEY", tavily: "TAVILY_API_KEY", serper: "SERPER_API_KEY", zhipu: "ZHIPU_API_KEY" };
export const MODEL_KEY_ENV = { bocha: "BOCHA_API_KEY", zhipu: "ZHIPU_API_KEY", deepseek: "DEEPSEEK_API_KEY" };
export const PROVIDER_LABEL = { bocha: "博查", tavily: "Tavily", serper: "Serper", zhipu: "智谱", deepseek: "DeepSeek" };

const CHAT_ENDPOINTS = {
  zhipu: { url: "https://open.bigmodel.cn/api/paas/v4/chat/completions", model: "glm-4.7-flash", extra: { thinking: { type: "disabled" } } },
  deepseek: { url: "https://api.deepseek.com/chat/completions", model: "deepseek-chat", extra: {} }
};

// 把统一的"最近一个月"翻译成各家的参数
function recency(freshness) {
  const f = String(freshness || "oneMonth");
  return {
    tavily: { oneDay: "day", oneWeek: "week", oneMonth: "month", oneYear: "year" }[f],
    serper: { oneDay: "qdr:d", oneWeek: "qdr:w", oneMonth: "qdr:m", oneYear: "qdr:y" }[f],
    zhipu: { oneDay: "oneDay", oneWeek: "oneWeek", oneMonth: "oneMonth", oneYear: "oneYear" }[f] || "noLimit"
  };
}

async function postJson(fetchWithTimeout, url, headers, body, timeoutMs) {
  let res;
  try {
    res = await fetchWithTimeout(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) }, timeoutMs);
  } catch (e) {
    return { ok: false, status: 0, error: String(e.message || e) };
  }
  if (res.status === 429) {
    await new Promise(r => setTimeout(r, 3000));
    try { res = await fetchWithTimeout(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) }, timeoutMs); }
    catch (e) { return { ok: false, status: 0, error: String(e.message || e) }; }
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    return { ok: false, status: res.status, error: `${res.status} ${String(text).slice(0, 300)}` };
  }
  try { return { ok: true, status: res.status, json: await res.json() }; }
  catch (e) { return { ok: false, status: res.status, error: `invalid JSON: ${e.message}` }; }
}

/**
 * @returns {Promise<{hits:{query,title,link,content,publish_date}[], status?:number, error?:string}>}
 */
export async function searchWith(provider, query, { fetchWithTimeout, env = process.env, freshness = "oneMonth", count = 10 } = {}) {
  const key = env[SEARCH_KEY_ENV[provider]];
  if (!key) return { hits: [], status: 401, error: `missing ${SEARCH_KEY_ENV[provider]}` };
  const rec = recency(freshness);

  if (provider === "bocha") {
    const r = await postJson(fetchWithTimeout, "https://api.bochaai.com/v1/web-search", { Authorization: `Bearer ${key}` },
      { query, freshness: freshness || "oneMonth", summary: true, count }, 30000);
    if (!r.ok) return { hits: [], status: r.status, error: r.error };
    const list = r.json?.data?.webPages?.value || r.json?.webPages?.value || [];
    return { hits: list.map(x => ({ query, title: x.name, link: x.url, content: x.summary || x.snippet, publish_date: x.datePublished })) };
  }
  if (provider === "tavily") {
    const r = await postJson(fetchWithTimeout, "https://api.tavily.com/search", { Authorization: `Bearer ${key}` },
      { query, search_depth: "basic", max_results: count, topic: "general", ...(rec.tavily ? { time_range: rec.tavily } : {}), include_answer: false }, 30000);
    if (!r.ok) return { hits: [], status: r.status, error: r.error };
    const list = Array.isArray(r.json?.results) ? r.json.results : [];
    return { hits: list.map(x => ({ query, title: x.title, link: x.url, content: x.content, publish_date: x.published_date })) };
  }
  if (provider === "serper") {
    const r = await postJson(fetchWithTimeout, "https://google.serper.dev/search", { "X-API-KEY": key },
      { q: query, num: count, ...(rec.serper ? { tbs: rec.serper } : {}) }, 30000);
    if (!r.ok) return { hits: [], status: r.status, error: r.error };
    const list = Array.isArray(r.json?.organic) ? r.json.organic : [];
    return { hits: list.map(x => ({ query, title: x.title, link: x.link, content: x.snippet, publish_date: x.date })) };
  }
  if (provider === "zhipu") {
    const r = await postJson(fetchWithTimeout, "https://open.bigmodel.cn/api/paas/v4/web_search", { Authorization: `Bearer ${key}` },
      { search_query: query.slice(0, 70), search_engine: env.ZHIPU_SEARCH_ENGINE || "search_std", search_intent: false, count, search_recency_filter: rec.zhipu, content_size: "medium" }, 30000);
    if (!r.ok) return { hits: [], status: r.status, error: r.error };
    const list = Array.isArray(r.json?.search_result) ? r.json.search_result : [];
    return { hits: list.map(x => ({ query, title: x.title, link: x.link, content: x.content, publish_date: x.publish_date })) };
  }
  return { hits: [], status: 0, error: `unknown search provider "${provider}"` };
}

/**
 * OpenAI 兼容的对话接口（智谱 / DeepSeek）。失败时抛出带状态码的 Error（和博查版本一致，主脚本会 catch）。
 */
export async function chatWith(provider, prompt, { fetchWithTimeout, env = process.env } = {}) {
  const cfg = CHAT_ENDPOINTS[provider];
  if (!cfg) throw new Error(`unknown model provider "${provider}"`);
  const key = env[MODEL_KEY_ENV[provider]];
  if (!key) throw new Error(`Model API error: 401 missing ${MODEL_KEY_ENV[provider]}`);
  let lastErr = "";
  const MAX = 5; // 智谱免费模型高峰期常报 429/1305（访问量过大），多等一会再试
  for (let attempt = 1; attempt <= MAX; attempt++) {
    const r = await postJson(fetchWithTimeout, cfg.url, { Authorization: `Bearer ${key}` },
      { model: env.MODEL_NAME || cfg.model, messages: [{ role: "user", content: prompt }], stream: false, ...cfg.extra }, 180000);
    if (r.ok) return r.json?.choices?.[0]?.message?.content || "";
    lastErr = r.error;
    const retryable = r.status === 0 || r.status === 429 || r.status >= 500;
    if (!retryable || attempt === MAX) break;
    await new Promise(res => setTimeout(res, (env.CHAT_RETRY_BASE_MS ? Number(env.CHAT_RETRY_BASE_MS) : 15000) * attempt));
  }
  throw new Error(`${PROVIDER_LABEL[provider]} Model API error: ${lastErr}`);
}
