const { appendFile, open } = require("node:fs/promises");
const { createInterface } = require("node:readline");
const { localPath } = require("../config/localPaths");
const { localDate } = require("../utils/localDate.mjs");

const LOG_FILE = ".ai-usage.jsonl";
const PAGE_SIZE = 25;
let writeFailures = 0;

function tokenCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function readTokens(provider, data) {
  if (provider === "openai" && data?.usage) {
    return {
      input: tokenCount(data.usage.input_tokens),
      output: tokenCount(data.usage.output_tokens),
      total: tokenCount(data.usage.total_tokens),
      cached: tokenCount(data.usage.input_tokens_details?.cached_tokens),
      reasoning: tokenCount(data.usage.output_tokens_details?.reasoning_tokens)
    };
  }

  if (provider === "gemini" && data?.usageMetadata) {
    const metadata = data.usageMetadata;
    const prompt = tokenCount(metadata.promptTokenCount);
    const candidate = tokenCount(metadata.candidatesTokenCount);
    const reasoning = tokenCount(metadata.thoughtsTokenCount);
    return {
      input: prompt === null ? null : prompt + (tokenCount(metadata.toolUsePromptTokenCount) ?? 0),
      output: candidate === null ? null : candidate + (reasoning ?? 0),
      total: tokenCount(metadata.totalTokenCount),
      cached: tokenCount(metadata.cachedContentTokenCount),
      reasoning
    };
  }

  return null;
}

async function trackAiRequest(recordUsage, context, request, getData = (result) => result) {
  if (!recordUsage) return request();

  const start = performance.now();
  const modelLookup = context.provider === "gemini" && context.feature === "key_test";
  let tokens = null;
  let outcome = "completed";
  let httpStatus = null;
  try {
    const response = await request();
    const data = getData(response);
    if (!modelLookup) tokens = readTokens(context.provider, data);
    if (context.provider === "openai" && ["incomplete", "failed", "cancelled"].includes(data?.status)) {
      outcome = data.status;
    }
    return response;
  } catch (error) {
    if (error.name === "TimeoutError") outcome = "timeout";
    else if (error.name === "AbortError") outcome = "cancelled";
    else outcome = "failed";
    httpStatus = error.upstreamStatus ?? error.status ?? null;
    throw error;
  } finally {
    await recordUsage({
      timestamp: new Date().toISOString(),
      ...context,
      outcome,
      httpStatus: Number.isInteger(httpStatus) ? httpStatus : null,
      durationMs: Math.round(performance.now() - start),
      modelLookup,
      tokens
    });
  }
}

async function appendAiUsage(entry) {
  try {
    // Each append starts a fresh line, so an interrupted write cannot damage the next entry.
    await appendFile(localPath(LOG_FILE), `\n${JSON.stringify(entry)}\n`, { mode: 0o600 });
  } catch {
    writeFailures++;
    console.error("Could not save an AI usage log entry.");
  }
}

async function* usageEntries() {
  let file;
  try {
    file = await open(localPath(LOG_FILE), "r");
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }

  const lines = createInterface({ input: file.createReadStream(), crlfDelay: Infinity });
  let id = 0;
  for await (const line of lines) {
    if (!line.trim()) continue;
    id++;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      yield null;
      continue;
    }
    const date = new Date(entry?.timestamp);
    if (typeof entry?.model !== "string" || !["openai", "gemini"].includes(entry.provider) || !Number.isFinite(date.getTime())) {
      yield null;
      continue;
    }
    yield { ...entry, id, date };
  }
}

function addUsage(summary, tokens, modelLookup) {
  summary.requests++;
  const input = tokenCount(tokens?.input);
  const output = tokenCount(tokens?.output);
  summary.input += input ?? 0;
  summary.output += output ?? 0;
  summary.total += tokenCount(tokens?.total) ?? 0;
  if (input !== null) summary.inputReported++;
  if (output !== null) summary.outputReported++;
  if (tokenCount(tokens?.total) !== null) summary.reported++;
  else if (!modelLookup) summary.unreported++;
}

function emptySummary() {
  return { requests: 0, input: 0, output: 0, total: 0, inputReported: 0, outputReported: 0, reported: 0, unreported: 0 };
}

async function readAiUsage({ days, before, now = new Date() }) {
  const daily = new Map();
  const chartDays = days ?? 7;
  for (let offset = chartDays - 1; offset >= 0; offset--) {
    const date = new Date(now);
    date.setDate(date.getDate() - offset);
    const key = localDate(date);
    daily.set(key, { date: key, total: 0, reported: 0, unreported: 0 });
  }
  const firstDate = daily.keys().next().value;
  const summary = emptySummary();
  const models = new Map();
  const requests = [];
  let unreadableEntries = 0;
  for await (const entry of usageEntries()) {
    if (!entry) {
      unreadableEntries++;
      continue;
    }
    const { date, ...request } = entry;
    const dayKey = localDate(date);
    if (days !== null && dayKey < firstDate) continue;

    const { provider, model, tokens, modelLookup } = request;
    addUsage(summary, tokens, modelLookup);
    const key = JSON.stringify([provider, model]);
    if (!models.has(key)) models.set(key, { provider, model, ...emptySummary() });
    addUsage(models.get(key), tokens, modelLookup);

    const day = daily.get(dayKey);
    if (day) {
      const total = tokenCount(tokens?.total);
      if (total !== null) {
        day.total += total;
        day.reported++;
      } else if (!modelLookup) {
        day.unreported++;
      }
    }

    if (before === null || request.id < before) {
      requests.push(request);
      if (requests.length > PAGE_SIZE + 1) requests.shift();
    }
  }
  requests.reverse();
  const hasOlder = requests.length > PAGE_SIZE;
  if (hasOlder) requests.pop();
  return {
    summary,
    models: [...models.values()].sort((a, b) => b.total - a.total || b.requests - a.requests),
    daily: [...daily.values()],
    requests,
    nextBefore: hasOlder ? requests.at(-1).id : null,
    unreadableEntries,
    writeFailures
  };
}

module.exports = { appendAiUsage, readAiUsage, trackAiRequest };
