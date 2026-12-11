import { test } from "node:test";
import assert from "node:assert/strict";
import { searchWith, chatWith } from "./providers.mjs";

const mk = (status, body, calls = []) => async (url, opts) => {
  calls.push({ url, opts });
  return { ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) };
};

test("tavily: maps results and sends bearer key", async () => {
  const calls = [];
  const r = await searchWith("tavily", "textbook tender", { fetchWithTimeout: mk(200, { results: [{ title: "T", url: "https://a.gov/x", content: "c", published_date: "2026-12-01" }] }, calls), env: { TAVILY_API_KEY: "k" } });
  assert.equal(r.hits.length, 1);
  assert.equal(r.hits[0].link, "https://a.gov/x");
  assert.match(calls[0].opts.headers.Authorization, /Bearer k/);
});

test("serper: maps organic results", async () => {
  const r = await searchWith("serper", "q", { fetchWithTimeout: mk(200, { organic: [{ title: "T", link: "https://b.org", snippet: "s" }] }), env: { SERPER_API_KEY: "k" } });
  assert.equal(r.hits[0].link, "https://b.org");
});

test("zhipu: maps search_result and truncates long query", async () => {
  const calls = [];
  const r = await searchWith("zhipu", "x".repeat(200), { fetchWithTimeout: mk(200, { search_result: [{ title: "T", link: "https://c.cn", content: "c" }] }, calls), env: { ZHIPU_API_KEY: "k" } });
  assert.equal(r.hits[0].link, "https://c.cn");
  assert.ok(JSON.parse(calls[0].opts.body).search_query.length <= 70);
});

test("search failure never throws and reports status", async () => {
  const r = await searchWith("tavily", "q", { fetchWithTimeout: mk(432, { detail: "usage limit exceeded" }), env: { TAVILY_API_KEY: "k" } });
  assert.deepEqual(r.hits, []);
  assert.equal(r.status, 432);
  assert.ok(r.error);
});

test("missing key is an error, not a throw", async () => {
  const r = await searchWith("serper", "q", { fetchWithTimeout: mk(200, {}), env: {} });
  assert.ok(r.error);
  assert.deepEqual(r.hits, []);
});

test("chatWith returns content", async () => {
  const out = await chatWith("zhipu", "hi", { fetchWithTimeout: mk(200, { choices: [{ message: { content: "[]" } }] }), env: { ZHIPU_API_KEY: "k" } });
  assert.equal(out, "[]");
});

test("chatWith throws after failures", async () => {
  await assert.rejects(chatWith("deepseek", "hi", { fetchWithTimeout: mk(401, { error: "bad" }), env: { DEEPSEEK_API_KEY: "k", CHAT_RETRY_BASE_MS: "1" } }), /DeepSeek Model API error: 401/);
});
