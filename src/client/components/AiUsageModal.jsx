import React, { useEffect, useRef, useState } from "react";
import { RefreshCw, X } from "lucide-react";
import formTemplates from "../../config/formTemplates.json";

const providerNames = { gemini: "Gemini", openai: "ChatGPT" };
const outcomeNames = {
  completed: "Completed",
  incomplete: "Incomplete",
  failed: "Failed",
  timeout: "Timed out",
  cancelled: "Cancelled"
};
const number = new Intl.NumberFormat();
const usd = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 4 });
const requestTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const chartDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const control = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-45";
const cell = "px-3 py-2.5";

function usageLabel({ feature, formId, modelLookup }) {
  if (modelLookup) return "API key test (model lookup)";
  if (feature === "key_test") return "API key test";
  if (feature === "suggestions") return "Check-in suggestions";
  return formTemplates[formId]?.label ?? "Form chat";
}

function formatCost(value) {
  if (value == null) return "—";
  if (value > 0 && value < 0.0001) return `<${usd.format(0.0001)}`;
  return usd.format(value);
}

function DailyTokens({ daily }) {
  const peak = Math.max(1, ...daily.map((day) => day.total));
  const labelDate = (date) => chartDate.format(new Date(`${date}T00:00:00`));
  return (
    <figure className="rounded-xl border border-slate-200 p-4">
      <figcaption className="text-sm font-semibold text-slate-800">Daily reported tokens</figcaption>
      <ol className="mt-4 flex h-24 items-end gap-1 border-b border-slate-200" aria-label="Daily token counts">
        {daily.map(({ date, total, reported, unreported }) => {
          const label = `${labelDate(date)}, ${number.format(total)} reported tokens${unreported ? `, ${number.format(unreported)} requests without a token total` : ""}`;
          return (
            <li key={date} className="flex h-full min-w-0 flex-1 items-end" title={label}>
              <span className="sr-only">{label}</span>
              <span aria-hidden="true"
                className={`w-full rounded-t ${reported ? "bg-brand-600" : unreported ? "bg-amber-300" : "bg-slate-200"}`}
                style={{ height: `max(2px, ${total / peak * 100}%)` }}
              />
            </li>
          );
        })}
      </ol>
      <div className="mt-1 flex justify-between text-xs text-slate-500" aria-hidden="true">
        <span>{labelDate(daily[0].date)}</span>
        <span>{labelDate(daily.at(-1).date)}</span>
      </div>
    </figure>
  );
}

function TokenCell({ value, subset, subsetLabel, modelLookup }) {
  return (
    <td className={`${cell} whitespace-nowrap text-right tabular-nums`}>
      {modelLookup ? "N/A" : value == null ? "—" : number.format(value)}
      {subset > 0 && <span className="block text-xs text-slate-500">{number.format(subset)} {subsetLabel}</span>}
    </td>
  );
}

export default function AiUsageModal({ onClose }) {
  const dialog = useRef(null);
  const [days, setDays] = useState("7");
  const [pages, setPages] = useState([null]);
  const [revision, setRevision] = useState(0);
  const [report, setReport] = useState(null);
  const [error, setError] = useState(null);
  const before = pages.at(-1);

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ days });
    if (before !== null) query.set("before", before);
    fetch(`/api/ai-usage?${query}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load AI usage.");
        const data = await response.json();
        if (!Array.isArray(data.daily) || data.daily.length === 0) throw new Error("Could not load AI usage.");
        if (!controller.signal.aborted) setReport(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("Could not load AI usage. Select Refresh to try again.");
      });
    return () => controller.abort();
  }, [days, before, revision]);

  const reset = (nextDays) => {
    setReport(null);
    setError(null);
    setPages([null]);
    setDays(nextDays);
    setRevision((value) => value + 1);
  };

  const changePage = (nextPages) => {
    setReport(null);
    setPages(nextPages);
  };

  const close = () => {
    dialog.current.close();
    onClose();
  };

  const summary = report?.summary;
  return (
    <dialog
      ref={dialog}
      aria-labelledby="ai-usage-title"
      onCancel={(event) => { event.preventDefault(); close(); }}
      className="m-auto max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-5xl rounded-2xl border border-slate-200 bg-white p-0 text-slate-800 shadow-xl backdrop:bg-slate-900/40"
    >
      <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
        <h2 id="ai-usage-title" className="text-lg font-semibold">AI usage</h2>
        <div className="flex items-center gap-2">
          <select value={days} aria-label="Usage date range" onChange={(event) => reset(event.target.value)} className={control}>
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            <option value="all">All time</option>
          </select>
          <button type="button" onClick={() => reset(days)} className={`inline-flex items-center gap-1.5 ${control}`}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </button>
          <button type="button" onClick={close} aria-label="Close AI usage" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      </header>

      <div className="space-y-5 p-4 sm:p-6" aria-busy={!report && !error}>
        {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
        {!report && !error && <p role="status" className="text-sm text-slate-600">Loading AI usage…</p>}
        {report && summary.requests === 0 && <p className="text-sm text-slate-600">No AI requests logged in this date range.</p>}
        {report && (report.unreadableEntries > 0 || report.writeFailures > 0) && (
          <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Some usage entries could not be saved or read. Totals may be incomplete.</p>
        )}
        {summary?.requests > 0 && (
          <>
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-5">
              {[
                ["API requests", summary.requests],
                ["Reported tokens", summary.reported ? summary.total : null],
                ["Input tokens", summary.inputReported ? summary.input : null],
                ["Output tokens", summary.outputReported ? summary.output : null]
              ].map(([label, value]) => (
                <div key={label} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <dt className="text-xs font-medium text-slate-600">{label}</dt>
                  <dd className="mt-1 text-lg font-semibold tabular-nums">{value === null ? "—" : number.format(value)}</dd>
                </div>
              ))}
              <div className="col-span-2 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:col-span-1">
                <dt className="text-xs font-medium text-slate-600">Estimated cost (USD)</dt>
                <dd className="mt-1 text-lg font-semibold tabular-nums">{formatCost(summary.estimatedCostUsd)}</dd>
              </div>
            </dl>
            <p className="text-xs text-slate-600">
              {number.format(summary.reported)} {summary.reported === 1 ? "request" : "requests"} reported a token total.
              {summary.unreported > 0 && ` ${number.format(summary.unreported)} ${summary.unreported === 1 ? "request had" : "requests had"} no token total.`}
              {" "}Output includes reported reasoning tokens. Gemini model lookups do not generate tokens.
            </p>
            <p className="text-xs text-slate-600">
              Estimates use standard paid text rates.
              {summary.unestimatedRequests > 0 && ` ${number.format(summary.unestimatedRequests)} ${summary.unestimatedRequests === 1 ? "request is" : "requests are"} excluded from the cost estimate because token counts or pricing were unavailable.`}
            </p>

            <div className="grid gap-4 lg:grid-cols-2">
              <DailyTokens daily={report.daily} />
              <div className="overflow-x-auto rounded-xl border border-slate-200 px-4 py-3">
                <table className="w-full text-sm">
                  <caption className="pb-2 text-left font-semibold">Usage by model</caption>
                  <thead className="text-xs text-slate-600">
                    <tr>
                      <th scope="col" className="py-1 text-left font-medium">Provider and model</th>
                      <th scope="col" className="px-2 text-right font-medium">Requests</th>
                      <th scope="col" className="text-right font-medium">Reported tokens</th>
                      <th scope="col" className="whitespace-nowrap pl-2 text-right font-medium">Est. cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.models.map((model) => (
                      <tr key={`${model.provider}/${model.model}`} className="border-t border-slate-100">
                        <th scope="row" className="break-all py-1.5 text-left text-xs font-medium">{providerNames[model.provider]} <span className="text-slate-600">{model.model}</span></th>
                        <td className="px-2 text-right tabular-nums">{number.format(model.requests)}</td>
                        <td className="text-right tabular-nums">{model.reported ? number.format(model.total) : "—"}</td>
                        <td className="whitespace-nowrap pl-2 text-right tabular-nums">{formatCost(model.estimatedCostUsd)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-200" tabIndex={0} role="region" aria-label="Scrollable AI request log">
              <table className="w-full text-left text-sm">
                <caption className="px-3 py-2.5 text-left font-semibold">Request log</caption>
                <thead className="whitespace-nowrap bg-slate-50 text-xs text-slate-600">
                  <tr>
                    {["Time", "Provider and model", "Activity", "Result", "Input", "Output", "Total", "Est. cost"].map((label, index) => (
                      <th key={label} scope="col" className={`${cell} font-medium ${index >= 4 ? "text-right" : ""}`}>{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {report.requests.map((request) => (
                    <tr key={request.id} className="border-t border-slate-100 align-top">
                      <td className={`${cell} whitespace-nowrap text-xs`}><time dateTime={request.timestamp}>{requestTime.format(new Date(request.timestamp))}</time></td>
                      <td className={cell}>
                        <span className="block font-medium">{providerNames[request.provider]}</span>
                        <span className="block break-all text-xs text-slate-500">{request.model}</span>
                      </td>
                      <td className={cell}>{usageLabel(request)}</td>
                      <td className={`${cell} ${request.outcome === "completed" ? "text-emerald-700" : "text-amber-800"}`}>
                        {outcomeNames[request.outcome]}{request.httpStatus ? ` (${request.httpStatus})` : ""}
                        {request.outcome !== "completed" && (
                          <span className="block min-w-40 max-w-64 text-xs text-slate-700">
                            {request.failureReason || "Reason unavailable for this entry."}
                          </span>
                        )}
                        <span className="block whitespace-nowrap text-xs text-slate-500">{number.format(request.durationMs)} ms</span>
                      </td>
                      <TokenCell value={request.tokens?.input} subset={request.tokens?.cached} subsetLabel="cached" modelLookup={request.modelLookup} />
                      <TokenCell value={request.tokens?.output} subset={request.tokens?.reasoning} subsetLabel="reasoning" modelLookup={request.modelLookup} />
                      <TokenCell value={request.tokens?.total} modelLookup={request.modelLookup} />
                      <td className={`${cell} whitespace-nowrap text-right tabular-nums`}>
                        {request.modelLookup ? "N/A" : formatCost(request.estimatedCostUsd)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {(before !== null || report.nextBefore !== null) && (
              <nav aria-label="AI request log pages" className="flex items-center justify-end gap-2">
                <button type="button" className={control} disabled={before === null} onClick={() => changePage(pages.slice(0, -1))}>Newer</button>
                <button type="button" className={control} disabled={report.nextBefore === null} onClick={() => changePage([...pages, report.nextBefore])}>Older</button>
              </nav>
            )}
          </>
        )}
      </div>
    </dialog>
  );
}
