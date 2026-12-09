const { appendFile, open } = require("node:fs/promises");
const { createInterface } = require("node:readline");
const { localPath } = require("../config/localPaths");
const { tokenPrices } = require("../config/aiPricing");
const { localDate } = require("../utils/localDate.mjs");

const LOG_FILE = ".ai-usage.jsonl";
const PAGE_SIZE = 25;
let writeFailures = 0;

const HTTP_FAILURES = {
  400: "The provider rejected the request parameters.",
  401: "The provider rejected the API key or credentials.",
  403: "The API key or account lacks access to this request.",
  404: "The requested model or API endpoint was unavailable.",
  408: "The provider timed out waiting for the request.",
  429: "The provider reported a rate or quota limit.",
  500: "The provider reported an internal error.",
  502: "The provider gateway received an invalid response.",
  503: "The provider was temporarily unavailable.",
  504: "The provider gateway timed out."
};

const NETWORK_FAILURES = {
  UND_ERR_CONNECT_TIMEOUT: "Connecting to the provider timed out.",
  UND_ERR_HEADERS_TIMEOUT: "Waiting for response headers timed out.",
  UND_ERR_BODY_TIMEOUT: "Waiting for the response body timed out.",
  ETIMEDOUT: "The network connection timed out.",
  ENOTFOUND: "Could not resolve the provider’s hostname.",
  EAI_AGAIN: "The DNS lookup for the provider temporarily failed.",
  ECONNREFUSED: "The network connection was refused.",
  ECONNRESET: "The network connection was reset.",
  UND_ERR_SOCKET: "The network connection closed before the response finished.",
  CERT_HAS_EXPIRED: "The provider connection used an expired TLS certificate.",
  ERR_TLS_CERT_ALTNAME_INVALID: "The TLS certificate did not match the provider’s hostname."
};

const TIMEOUT_CODES = new Set(["UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "ETIMEDOUT"]);

function failureFromError(error) {
  const httpStatus = error?.upstreamStatus ?? error?.status ?? null;
  const code = error?.cause?.code ?? error?.code;
  const details = error?.errorDetails;
  if (error?.code === "billing_limit") return { reason: "The provider reported a billing or API quota limit.", httpStatus };
  if (error?.code === "context_length_exceeded") return { reason: "The request exceeded the model’s context window.", httpStatus };
  if (Array.isArray(details) && details.some((detail) => detail?.reason === "API_KEY_INVALID")) {
    return { reason: HTTP_FAILURES[401], httpStatus };
  }
  if (Number.isInteger(httpStatus)) return { reason: HTTP_FAILURES[error.status ?? httpStatus] ?? "The provider returned an HTTP error.", httpStatus };
  if (TIMEOUT_CODES.has(code)) return { outcome: "timeout", reason: NETWORK_FAILURES[code] };
  if (error?.name === "TimeoutError") return { outcome: "timeout", reason: "The request reached its time limit." };
  if (error?.name === "AbortError" || error?.constructor?.name === "GoogleGenerativeAIAbortError") {
    return { outcome: "cancelled", reason: "The request was interrupted before it completed." };
  }
  if (Object.hasOwn(NETWORK_FAILURES, code)) return { reason: NETWORK_FAILURES[code] };
  if (error instanceof SyntaxError) return { reason: "The provider returned invalid JSON." };
  if (error?.message === "fetch failed" || error?.message?.startsWith("[GoogleGenerativeAI Error]: Error fetching from ")) {
    return { reason: "A network error prevented the request from completing." };
  }
  return { reason: "The request failed without a specific error from the provider." };
}

function failureFromResponse(provider, data) {
  if (provider === "openai" && ["incomplete", "failed", "cancelled"].includes(data?.status)) {
    const reason = {
      max_output_tokens: "The response reached the model’s output token limit.",
      content_filter: "The provider’s content filter stopped the response.",
      max_messages: "The response reached the provider’s message limit."
    };
    const code = data.incomplete_details?.reason;
    return {
      outcome: data.status,
      reason: Object.hasOwn(reason, code) ? reason[code] : {
        incomplete: "The provider returned an incomplete response.",
        failed: "The provider reported that generation failed.",
        cancelled: "The provider reported that generation was cancelled."
      }[data.status]
    };
  }
  if (provider === "gemini") {
    const finish = data?.candidates?.[0]?.finishReason;
    const block = data?.promptFeedback?.blockReason;
    if (finish === "MAX_TOKENS") return { outcome: "incomplete", reason: "The response reached the model’s output token limit." };
    if ((block && block !== "BLOCK_REASON_UNSPECIFIED") || ["SAFETY", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "RECITATION"].includes(finish)) {
      return { outcome: "failed", reason: "The provider blocked the request or response." };
    }
  }
  return null;
}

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
  let failureReason;
  try {
    const response = await request();
    const data = getData(response);
    if (!modelLookup) tokens = readTokens(context.provider, data);
    const failure = failureFromResponse(context.provider, data);
    if (failure) {
      outcome = failure.outcome;
      failureReason = failure.reason;
    }
    return response;
  } catch (error) {
    const failure = failureFromError(error);
    outcome = failure.outcome ?? "failed";
    httpStatus = failure.httpStatus ?? null;
    failureReason = failure.reason;
    throw error;
  } finally {
    await recordUsage({
      timestamp: new Date().toISOString(),
      ...context,
      outcome,
      failureReason,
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

function estimateCost({ provider, model, date, tokens, modelLookup }) {
  if (modelLookup) return null;
  const prices = tokenPrices(provider, model, date);
  const input = tokenCount(tokens?.input);
  const output = tokenCount(tokens?.output);
  const cached = tokenCount(tokens?.cached) ?? 0;
  if (!prices || input === null || output === null || cached > input) return null;
  return ((input - cached) * prices.input + cached * prices.cached + output * prices.output) / 1_000_000;
}

function addUsage(summary, tokens, modelLookup, estimatedCostUsd) {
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
  if (estimatedCostUsd !== null) summary.estimatedCostUsd = (summary.estimatedCostUsd ?? 0) + estimatedCostUsd;
  else if (!modelLookup) summary.unestimatedRequests++;
}

function emptySummary() {
  return {
    requests: 0, input: 0, output: 0, total: 0, inputReported: 0, outputReported: 0, reported: 0, unreported: 0,
    estimatedCostUsd: null, unestimatedRequests: 0
  };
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
    const estimatedCostUsd = estimateCost(entry);
    addUsage(summary, tokens, modelLookup, estimatedCostUsd);
    const key = JSON.stringify([provider, model]);
    if (!models.has(key)) models.set(key, { provider, model, ...emptySummary() });
    addUsage(models.get(key), tokens, modelLookup, estimatedCostUsd);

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
      requests.push({ ...request, estimatedCostUsd });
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
