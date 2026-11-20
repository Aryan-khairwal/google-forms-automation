import { useEffect, useState } from "react";
import { suggestionTaskLimit } from "../config/dayPlan.json";

const unavailable = { message: "Couldn’t reach the check-in suggestion service.", action: "retry" };

export default function useCheckinSuggestions({ enabled, provider, model, date, history }) {
  const [result, setResult] = useState(null);
  const body = enabled && history.length > 0 ? JSON.stringify({
    provider,
    model,
    history: history.map(({ projects }) => ({
      projects: projects.map(({ name, tasks }) => ({
        name: name.trim(),
        tasks: tasks.trim().slice(0, suggestionTaskLimit).trimEnd()
      }))
    }))
  }) : null;
  const key = body ? `${date}:${body}` : null;
  const current = result?.key === key ? result : null;

  useEffect(() => {
    if (!body || current) return;
    const controller = new AbortController();

    fetch("/api/checkin/suggestions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      signal: controller.signal
    }).then(async (response) => {
      const data = await response.json();
      return response.ok ? { suggestions: data } : {
        error: typeof data?.error === "string" ? { message: data.error, action: data.action ?? "retry" } : unavailable
      };
    }).catch(() => ({ error: unavailable })).then((next) => {
      if (!controller.signal.aborted) setResult({ key, ...next });
    });

    return () => controller.abort();
  }, [body, key, current]);

  return {
    suggestions: current?.suggestions,
    loading: Boolean(body && !current),
    error: current?.error,
    retry: () => setResult(null)
  };
}
