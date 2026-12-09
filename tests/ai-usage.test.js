const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

async function useDataDirectory(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "autoform-ai-usage-"));
  const previous = process.env.FORMS_DATA_DIR;
  process.env.FORMS_DATA_DIR = directory;
  t.after(async () => {
    if (previous === undefined) delete process.env.FORMS_DATA_DIR;
    else process.env.FORMS_DATA_DIR = previous;
    await fs.rm(directory, { recursive: true, force: true });
  });
  return path.join(directory, ".ai-usage.jsonl");
}

test("logs provider attempts and reported tokens without exposing credentials or chat content", async (t) => {
  const log = await useDataDirectory(t);
  const originalKey = process.env.GEMINI_API_KEY;
  const key = "test_private_credential";
  process.env.GEMINI_API_KEY = key;
  t.after(() => {
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
  });

  const { startServer } = require("../src/server");
  const server = await startServer({ port: 0 });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const endpoint = `http://127.0.0.1:${server.address().port}/api`;
  const localFetch = globalThis.fetch;
  const post = (route, payload) => localFetch(`${endpoint}/${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });

  const model = "fixture-model";
  const privatePrompt = "private form prompt";
  const privateReply = "private generated reply";
  const privateError = "private provider error";
  const chat = { provider: "openai", model, apiKey: key, messages: [{ role: "user", content: privatePrompt }] };
  const openAiUsage = {
    input_tokens: 100, output_tokens: 30, total_tokens: 130,
    input_tokens_details: { cached_tokens: 20 }, output_tokens_details: { reasoning_tokens: 15 }
  };
  let openAiCalls = 0;
  let geminiGenerations = 0;
  let geminiLookups = 0;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url === "https://api.openai.com/v1/responses") {
      openAiCalls++;
      if (openAiCalls === 2) return Response.json({ error: { message: privateError } }, { status: 401 });
      if (openAiCalls === 3) throw new DOMException(privateError, "TimeoutError");
      return Response.json({
        status: "completed",
        usage: openAiUsage,
        output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ message: privateReply }) }] }]
      });
    }

    assert.equal(new URL(url).origin, "https://generativelanguage.googleapis.com");
    if (options.method === "GET") {
      geminiLookups++;
      return Response.json({ name: `models/${model}` });
    }
    geminiGenerations++;
    if (geminiGenerations === 1) return Response.json({ error: { message: privateError } }, { status: 503 });
    const text = JSON.stringify({ planTasks: [privateReply], quickPrompts: [] });
    return Response.json({
      candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: "STOP" }],
      usageMetadata: {
        promptTokenCount: 200, cachedContentTokenCount: 40, toolUsePromptTokenCount: 5,
        candidatesTokenCount: 10, thoughtsTokenCount: 25, totalTokenCount: 240
      }
    });
  });

  const empty = await localFetch(`${endpoint}/ai-usage`);
  assert.equal(empty.headers.get("cache-control"), "no-store");
  assert.equal((await empty.json()).summary.requests, 0);
  assert.equal((await post("chat", { ...chat, messages: [] })).status, 400);
  assert.equal((await post("chat", chat)).status, 200);
  assert.equal((await post("chat", chat)).status, 502);
  assert.equal((await post("chat", chat)).status, 502);
  assert.equal((await post("test-key", { provider: "openai", model, apiKey: key })).status, 200);
  assert.equal((await post("test-key", { provider: "gemini", model, apiKey: key })).status, 200);
  assert.equal((await post("checkin/suggestions", {
    provider: "gemini", model, history: [{ projects: [{ name: "File AI", tasks: privatePrompt }] }]
  })).status, 200);
  assert.deepEqual([openAiCalls, geminiGenerations, geminiLookups], [4, 2, 1]);

  const report = await (await localFetch(`${endpoint}/ai-usage?days=all`)).json();
  assert.deepEqual(report.summary, {
    requests: 7, input: 405, output: 95, total: 500,
    inputReported: 3, outputReported: 3, reported: 3, unreported: 3,
    estimatedCostUsd: null, unestimatedRequests: 6
  });
  const [suggestions, retry, lookup, keyTest, timeout, rejected, drafted] = report.requests;
  assert.deepEqual(suggestions.tokens, { input: 205, output: 35, total: 240, cached: 40, reasoning: 25 });
  assert.equal(suggestions.feature, "suggestions");
  assert.equal(retry.outcome, "failed");
  assert.equal(retry.httpStatus, 503);
  assert.match(retry.failureReason, /temporarily unavailable/);
  assert.equal(lookup.modelLookup, true);
  assert.equal(lookup.tokens, null);
  assert.equal(lookup.estimatedCostUsd, null);
  assert.equal(keyTest.feature, "key_test");
  assert.equal(keyTest.tokens.total, 130);
  assert.equal(timeout.outcome, "timeout");
  assert.match(timeout.failureReason, /time limit/);
  assert.equal(rejected.httpStatus, 401);
  assert.match(rejected.failureReason, /rejected the API key/);
  assert.equal(drafted.feature, "chat");
  assert.equal(drafted.formId, "checkin");
  assert.equal(drafted.failureReason, undefined);
  const savedLog = await fs.readFile(log, "utf8");
  for (const secret of [privatePrompt, privateReply, privateError, key]) assert.ok(!savedLog.includes(secret));
});

test("records safe reasons for transport errors and incomplete provider responses", async () => {
  const { trackAiRequest } = require("../src/agent/aiUsage");
  const context = { provider: "openai", model: "fixture", feature: "chat" };
  const entries = [];
  const save = (entry) => entries.push(entry);
  const connectionTimeout = new TypeError("fetch failed", {
    cause: Object.assign(new Error("Private upstream connection details"), { code: "UND_ERR_CONNECT_TIMEOUT" })
  });
  const billingLimit = Object.assign(new Error("Private billing details"), { code: "billing_limit", status: 429 });
  for (const error of [connectionTimeout, billingLimit]) {
    await assert.rejects(trackAiRequest(save, context, async () => { throw error; }), (caught) => caught === error);
  }
  await trackAiRequest(save, context, async () => ({
    status: "incomplete",
    incomplete_details: { reason: "max_output_tokens" },
    usage: { input_tokens: 12, output_tokens: 3, total_tokens: 15 }
  }));
  await trackAiRequest(save, { ...context, provider: "gemini" }, async () => ({
    promptFeedback: { blockReason: "SAFETY" }
  }));

  assert.deepEqual(entries.map(({ outcome, failureReason }) => ({ outcome, failureReason })), [
    { outcome: "timeout", failureReason: "Connecting to the provider timed out." },
    { outcome: "failed", failureReason: "The provider reported a billing or API quota limit." },
    { outcome: "incomplete", failureReason: "The response reached the model’s output token limit." },
    { outcome: "failed", failureReason: "The provider blocked the request or response." }
  ]);
  assert.equal(entries[2].tokens.total, 15);
  assert.ok(!JSON.stringify(entries).includes("Private"));
});

test("reports date ranges, survives interrupted writes, and pages without changing totals", async (t) => {
  const log = await useDataDirectory(t);
  const { appendAiUsage, readAiUsage } = require("../src/agent/aiUsage");
  const now = new Date(2026, 11, 2, 12);
  const old = new Date(2026, 10, 10, 12);
  const entry = {
    timestamp: now.toISOString(), provider: "openai", model: "gpt-5-mini", feature: "chat",
    formId: "status", outcome: "completed", modelLookup: false,
    tokens: { input: 100, cached: 20, output: 30, reasoning: 15, total: 130 }
  };
  await appendAiUsage({ ...entry, timestamp: old.toISOString() });
  await fs.appendFile(log, '{"timestamp":');
  for (let index = 0; index < 26; index++) await appendAiUsage(entry);
  const latest = await readAiUsage({ days: 7, before: null, now });
  assert.equal(latest.summary.requests, 26);
  assert.equal(latest.summary.reported, 26);
  assert.equal(latest.summary.total, 26 * 130);
  assert.equal(latest.requests[0].estimatedCostUsd, 0.0000805);
  assert.equal(Math.round(latest.summary.estimatedCostUsd * 1e9), 26 * 80_500);
  assert.equal(latest.models[0].estimatedCostUsd, latest.summary.estimatedCostUsd);
  assert.equal(latest.summary.unestimatedRequests, 0);
  assert.equal(latest.unreadableEntries, 1);
  assert.equal(latest.daily.length, 7);
  assert.equal(latest.daily.at(-1).reported, 26);
  assert.equal(latest.requests.length, 25);

  const older = await readAiUsage({ days: 7, before: latest.nextBefore, now });
  assert.deepEqual(older.summary, latest.summary);
  assert.equal(older.requests.length, 1);
  assert.ok(older.requests[0].id < latest.requests.at(-1).id);
  assert.equal(older.nextBefore, null);
  const month = await readAiUsage({ days: 30, before: null, now });
  assert.equal(month.summary.requests, 27);
  assert.equal(Math.round(month.summary.estimatedCostUsd * 1e9), 27 * 80_500);
  assert.equal(month.daily.length, 30);
  const all = await readAiUsage({ days: null, before: null, now });
  assert.equal(all.summary.requests, 27);
});

test("uses the Gemini rate for the request date and excludes usage without verifiable pricing", async (t) => {
  await useDataDirectory(t);
  const { appendAiUsage, readAiUsage } = require("../src/agent/aiUsage");
  const entry = {
    timestamp: "2026-12-31T23:59:59.000Z", provider: "gemini", model: "gemini-3.8-flash",
    tokens: { input: 100, cached: 20, output: 30, reasoning: 15, total: 130 }
  };
  await appendAiUsage(entry);
  await appendAiUsage({ ...entry, timestamp: "2027-01-01T00:00:00.000Z" });
  await appendAiUsage({ ...entry, model: "gemini-flash-latest" });
  await appendAiUsage({ ...entry, tokens: null });

  const report = await readAiUsage({ days: null, before: null });
  assert.deepEqual(report.requests.map(({ estimatedCostUsd }) => estimatedCostUsd), [null, null, 0.000348, 0.000174]);
  assert.equal(report.summary.unestimatedRequests, 2);
  assert.equal(report.summary.estimatedCostUsd, 0.000522);
});
