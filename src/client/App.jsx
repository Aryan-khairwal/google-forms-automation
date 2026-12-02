import React, { useState, useEffect, useRef } from "react";
import { Settings, CheckCircle2, AlertCircle, PanelLeft, ChartNoAxesColumnIncreasing } from "lucide-react";
import ChatPanel from "./components/ChatPanel";
import ConversationHistory from "./components/ConversationHistory";
import FormPreview from "./components/FormPreview";
import OtherFormPreview from "./components/OtherFormPreview";
import SettingsModal from "./components/SettingsModal";
import AiUsageModal from "./components/AiUsageModal";
import useConversationHistory from "./useConversationHistory";
import useCheckinSuggestions from "./useCheckinSuggestions";
import formTemplates from "../config/formTemplates.json";
import { maxProjects, suggestionHistoryLimit } from "../config/dayPlan.json";
import { localDate } from "../utils/localDate.mjs";
import { normalizeTaskText } from "../utils/normalizeTaskText.mjs";
import { durationSeconds } from "../utils/statusHours.mjs";
import { statusProjectsFromCheckin } from "../utils/statusFromCheckin.mjs";
import evolvanLogo from "../../assets/branding/evolvan-logo-dark.svg?no-inline";

const DESKTOP_HISTORY = "(min-width: 1280px)";
const EMPTY_MESSAGES = [];
const EMPTY_STATUS = { projects: [{}] };
const EMPTY_LEAVE = {};
const LEGACY_PROMPTS = new Set([
  "File AI 5:30 UI enhancements, AI Bid 3 hrs EB MCP integration",
  "File AI 5h frontend tasks, Learning 3:30 NB explore AI workflows"
]);

function asksForCheckinSuggestion(text) {
  const request = text.trim().replace(/[.!?]+$/, "").toLowerCase();
  return /^(?:hi|hello|hey|good morning|good afternoon|good evening)$/.test(request) ||
    /^(?:please\s+)?(?:suggest|show me|recommend)\s+(?:(?:a|my|today's)\s+)?(?:day plan|plan|daily check-?in)(?:\s+for today)?$/.test(request) ||
    /^same as (?:yesterday|(?:my |the )?last (?:daily )?check-?in)$/.test(request);
}

function hasCheckinProjects(projects) {
  return Array.isArray(projects) && projects.length > 0 && projects.length <= maxProjects && projects.every((project) => (
    typeof project?.name === "string" && project.name.trim() &&
    typeof project.tasks === "string" && project.tasks.trim() && durationSeconds(project.planned) !== null
  ));
}

function checkinDraft(defaults, { totalWork, projects }, suggestedTasks) {
  return {
    ...defaults,
    totalWork: durationSeconds(totalWork) === null ? defaults?.totalWork : totalWork,
    projects: projects.map(({ name, planned, billable, ebhEquivalent, tasks }, index) => ({
      name: name.trim(), planned, billable: billable === "" || durationSeconds(billable) !== null ? billable : null,
      ebhEquivalent: Boolean(ebhEquivalent), tasks: normalizeTaskText(suggestedTasks?.[index] ?? tasks.trim())
    }))
  };
}

function checkinPrompt({ totalWork, projects }) {
  const lines = durationSeconds(totalWork) === null ? [] : [`Total work ${totalWork}.`];
  for (const [index, { name, planned, billable, ebhEquivalent, tasks }] of projects.entries()) {
    const billing = durationSeconds(billable) === null ? "" : `, ${billable} billable`;
    const blankBilling = billable === "" ? " Leave billable hours blank." : "";
    const equivalentBilling = ebhEquivalent ? " Mark as equivalent billable (EB)." : "";
    lines.push(`Project ${index + 1}: ${name}, ${planned} planned${billing}.${blankBilling}${equivalentBilling}\n${tasks}`);
  }
  return lines.join("\n");
}

export default function App() {
  const [config, setConfig] = useState(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isUsageOpen, setIsUsageOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(() => window.matchMedia(DESKTOP_HISTORY).matches);
  const activeProvider = config?.providers[config.provider];
  const history = useConversationHistory();
  const { activeId, activeChat } = history;
  const [draftFormId, setDraftFormId] = useState("checkin");
  const [messageDraft, setMessageDraft] = useState("");
  const savedFormId = activeChat?.formId ?? "checkin";
  const formId = activeChat ? (Object.hasOwn(formTemplates, savedFormId) ? savedFormId : "checkin") : draftFormId;
  const Preview = formId === "checkin" ? FormPreview : OtherFormPreview;
  const messages = activeChat?.messages ?? EMPTY_MESSAGES;

  const [quickPrompts, setQuickPrompts] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("checkin-quick-prompts"));
      return Array.isArray(saved) ? saved.filter((prompt) => typeof prompt === "string" && prompt.trim() && !LEGACY_PROMPTS.has(prompt)) : [];
    } catch {
      return [];
    }
  });

  const [pendingChats, setPendingChats] = useState([]);
  const pendingRequests = useRef(new Set());
  const loadingChat = pendingChats.includes(activeId);
  const [defaultFormData, setDefaultFormData] = useState(null);
  const [checkinReceipt, setCheckinReceipt] = useState(null);
  const [autoSubmit, setAutoSubmit] = useState(false);
  const [runningAutomation, setRunningAutomation] = useState(false);
  const [automation, setAutomation] = useState({ chatId: null, logs: [] });
  const [toast, setToast] = useState(null);
  const today = localDate(new Date());
  const savedCheckins = history.conversations.filter((chat) => (
    chat.id !== activeId && (chat.formId ?? "checkin") === "checkin" && hasCheckinProjects(chat.formData?.projects)
  ));
  const newStatus = formId === "status" && !activeChat?.formData && messages.length === 0;
  const todayReceipt = checkinReceipt?.chatId === activeId && checkinReceipt.date === today ? checkinReceipt : null;
  const todayCheckin = newStatus ? savedCheckins.find((chat) => (
    (chat.checkinDate ?? localDate(new Date(chat.updatedAt))) === today
  )) : null;
  const statusSource = hasCheckinProjects(todayReceipt?.projects) ? todayReceipt.projects : todayCheckin?.formData.projects;
  const suggestedStatus = newStatus && statusSource
    ? { date: today, projects: statusProjectsFromCheckin(statusSource), sourceCheckinDate: today }
    : null;
  const formData = activeChat?.formData ?? (
    formId === "checkin" ? defaultFormData : formId === "status" ? suggestedStatus ?? EMPTY_STATUS : EMPTY_LEAVE
  );
  const showCheckinSuggestions = formId === "checkin" && !activeChat?.formData && !loadingChat &&
    messages.every((message) => message.role === "user" && message.localOnly);
  const recentCheckins = showCheckinSuggestions
    ? savedCheckins.slice(0, suggestionHistoryLimit).map((chat) => chat.formData)
    : [];
  const checkinSuggestions = useCheckinSuggestions({
    enabled: showCheckinSuggestions && activeProvider?.hasApiKey,
    provider: config?.provider,
    model: activeProvider?.model,
    date: today,
    history: recentCheckins
  });
  const lastCheckin = recentCheckins[0];
  const suggestedPlan = checkinSuggestions.suggestions;
  const starterDraft = lastCheckin ? checkinDraft(defaultFormData, lastCheckin, suggestedPlan?.planTasks) : null;
  const starterPrompt = starterDraft ? checkinPrompt(starterDraft) : null;
  const starterOptions = suggestedPlan
    ? suggestedPlan.quickPrompts.map(({ label, tasks }) => ({ label, draft: checkinDraft(defaultFormData, lastCheckin, tasks) }))
    : quickPrompts.map((prompt) => ({ label: prompt, prompt }));

  // Fetch initial config
  const fetchConfig = async () => {
    try {
      const res = await fetch("/api/config");
      if (!res.ok) throw new Error("Could not load AI settings.");
      const data = await res.json();
      setConfig(data);

      if (data.defaultConfig) {
        setDefaultFormData({ ...data.defaultConfig, projects: [] });
      }

      if (!data.hasApiKey) {
        setIsSettingsOpen(true);
      }
    } catch (err) {
      showToast("error", err.message);
    }
  };

  useEffect(() => {
    fetchConfig();
  }, []);

  useEffect(() => {
    if (!newStatus) return;
    const controller = new AbortController();
    fetch("/api/checkin/today", { signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .catch(() => null)
      .then((receipt) => {
        if (!controller.signal.aborted) setCheckinReceipt({ ...receipt, chatId: activeId });
      });
    return () => controller.abort();
  }, [activeId, newStatus]);

  useEffect(() => {
    try {
      localStorage.setItem("checkin-quick-prompts", JSON.stringify(quickPrompts));
    } catch {
      // Hints can still be used when storage is unavailable.
    }
  }, [quickPrompts]);

  const showToast = (type, text) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4000);
  };

  const changeConversation = (select) => {
    select();
    setAutoSubmit(false);
    if (!window.matchMedia(DESKTOP_HISTORY).matches) setHistoryOpen(false);
  };

  const startConversation = (nextFormId) => {
    setDraftFormId(nextFormId);
    changeConversation(history.newConversation);
  };

  const applyCheckinDraft = (draft) => {
    history.updateConversation(activeId, (chat) => chat.formData ? chat : {
      ...chat,
      formId: "checkin",
      formData: draft,
      messages: [...chat.messages, {
        role: "assistant",
        localOnly: true,
        content: "Your draft is ready in the preview. Edit it there or tell me what changed."
      }]
    }, true);
  };

  const savePreview = (updated) => {
    let next = updated;
    if (formId === "status" && formData.sourceCheckinDate && updated.date !== formData.date) {
      next = suggestedStatus ? { ...EMPTY_STATUS, date: updated.date } : { ...updated, sourceCheckinDate: undefined };
    }
    history.updateConversation(activeId, (chat) => ({ ...chat, formId, formData: next }), true);
  };

  const handleSendMessage = async (userText) => {
    const chatId = activeId;
    if (!activeProvider || pendingRequests.current.has(chatId)) return;

    const userMessage = { role: "user", content: userText };
    if (lastCheckin && asksForCheckinSuggestion(userText)) {
      history.updateConversation(chatId, (previous) => ({
        ...previous,
        formId,
        messages: [...previous.messages, { ...userMessage, localOnly: true }]
      }), true);
      return;
    }

    if (!activeProvider.hasApiKey) {
      setIsSettingsOpen(true);
      return;
    }

    pendingRequests.current.add(chatId);
    setPendingChats((previous) => [...previous, chatId]);
    const chat = history.updateConversation(chatId, (previous) => ({
      ...previous,
      formId,
      formData: previous.formData ?? suggestedStatus,
      messages: [...previous.messages, userMessage]
    }), true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: chat.messages.filter((message) => !message.isError && !message.localOnly),
          provider: config.provider,
          model: activeProvider.model,
          formId,
          currentPlan: chat.formData
        })
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Failed to process message with AI.");
      }

      history.updateConversation(chatId, (previous) => ({
        ...previous,
        formData: data.formData?.date && data.formData.date === previous.formData?.sourceCheckinDate
          ? { ...data.formData, sourceCheckinDate: previous.formData.sourceCheckinDate }
          : data.formData || previous.formData,
        messages: [...previous.messages, {
          role: "assistant",
          content: (data.needsClarification && data.clarificationQuestion) || data.message || "Form preview updated.",
          needsClarification: Boolean(data.needsClarification)
        }]
      }));
    } catch (err) {
      history.updateConversation(chatId, (previous) => ({
        ...previous,
        messages: [...previous.messages, {
          role: "assistant",
          content: err.message,
          isError: true
        }]
      }));
    } finally {
      pendingRequests.current.delete(chatId);
      setPendingChats((previous) => previous.filter((pendingId) => pendingId !== chatId));
    }
  };

  // Handle running Playwright automation
  const handleRunAutomation = async () => {
    if (!formData || runningAutomation) return;
    if (suggestedStatus) savePreview(suggestedStatus);
    const chatId = activeId;
    setRunningAutomation(true);
    setAutomation({ chatId, logs: ["[Triggered] Launching Playwright automation..."] });

    let finished = false;
    // Start log polling
    const pollInterval = setInterval(async () => {
      try {
        const res = await fetch("/api/logs");
        const logData = await res.json();
        if (finished) return;
        if (Array.isArray(logData.logs)) {
          setAutomation({ chatId, logs: logData.logs });
        }
        if (!logData.isRunning) {
          clearInterval(pollInterval);
        }
      } catch (e) {}
    }, 1000);

    try {
      const res = await fetch("/api/fill-form", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          formData,
          formId,
          autoSubmit
        })
      });

      const data = await res.json();
      if (Array.isArray(data.logs)) {
        setAutomation({ chatId, logs: data.logs });
      }

      if (!res.ok) {
        throw new Error(data.error || "Form automation failed.");
      }

      showToast("success", data.message || "Form filled successfully!");
    } catch (err) {
      showToast("error", err.message);
    } finally {
      finished = true;
      clearInterval(pollInterval);
      setRunningAutomation(false);
    }
  };

  return (
    <div className="flex h-[100dvh] flex-col bg-slate-100 text-slate-800">
      {/* Top Navbar */}
      <header className="min-h-16 bg-white border-b border-slate-200/80 px-4 py-3 sm:px-6 flex items-center justify-between shrink-0">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <button
            type="button"
            title="Conversation history"
            aria-label="Conversation history"
            aria-expanded={historyOpen}
            aria-controls={historyOpen ? "conversation-history" : undefined}
            onClick={() => setHistoryOpen(!historyOpen)}
            className="shrink-0 rounded-lg p-2 text-slate-600 hover:bg-slate-100"
          >
            <PanelLeft className="h-5 w-5" />
          </button>
          <h1 className="flex items-center gap-2.5 text-xl font-bold tracking-tight text-brand-600 sm:text-2xl">
            <img src={evolvanLogo} alt="" width="36" height="36" className="h-9 w-9 shrink-0" />
            AutoForm
          </h1>
        </div>

        {/* Status & Settings */}
        <div className="flex items-center gap-2 sm:gap-3">
          {activeProvider && (
            <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-full bg-slate-50 border border-slate-200 text-xs text-slate-600">
              <span className={`w-2 h-2 rounded-full ${activeProvider.hasApiKey ? "bg-emerald-500" : "bg-amber-500"}`}></span>
              <span className="font-medium">{activeProvider.label} · {activeProvider.hasApiKey ? activeProvider.model : "API key needed"}</span>
            </div>
          )}

          <button
            type="button"
            onClick={() => setIsUsageOpen(true)}
            aria-label="AI usage"
            title="AI usage"
            className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition"
          >
            <ChartNoAxesColumnIncreasing className="w-4 h-4 text-slate-500" aria-hidden="true" />
            <span className="hidden sm:inline">AI usage</span>
          </button>
          <button
            onClick={() => setIsSettingsOpen(true)}
            disabled={!config}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition cursor-pointer shadow-2xs disabled:opacity-50"
          >
            <Settings className="w-4 h-4 text-slate-500" />
            <span>Settings</span>
          </button>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1">
        {historyOpen && (
          <>
            <button
              type="button"
              aria-label="Close conversation history"
              onClick={() => setHistoryOpen(false)}
              className="absolute inset-0 z-10 bg-slate-900/25 xl:hidden"
            />
            <ConversationHistory
              conversations={history.conversations}
              activeId={activeId}
              storageError={history.storageError}
              onSelect={(id) => changeConversation(() => history.selectConversation(id))}
              onNew={() => startConversation(formId)}
              onDelete={(id) => {
                history.deleteConversation(id);
                if (id === activeId) setAutoSubmit(false);
              }}
            />
          </>
        )}

        <main className="flex-1 min-w-0 max-w-7xl mx-auto overflow-y-auto p-3 sm:p-5 lg:min-h-0 lg:overflow-hidden grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-5">
          <section className="h-[520px] lg:col-span-5 lg:h-full lg:min-h-0 overflow-hidden">
            <ChatPanel
              key={activeId}
              formId={formId}
              messages={messages}
              input={messageDraft}
              onInputChange={setMessageDraft}
              onSendMessage={handleSendMessage}
              loading={loadingChat}
              ready={Boolean(activeProvider?.hasApiKey)}
              statusDate={formId === "status" ? formData.date : undefined}
              statusFromCheckin={formId === "status" && Boolean(formData.sourceCheckinDate)}
              showCheckinSuggestions={showCheckinSuggestions}
              checkinPrompt={starterPrompt}
              checkinDraft={starterDraft}
              onApplyCheckinDraft={applyCheckinDraft}
              checkinOptions={starterOptions}
              generatedCheckin={Boolean(suggestedPlan)}
              checkinSuggestions={checkinSuggestions}
              onOpenSettings={() => setIsSettingsOpen(true)}
              formSelector={
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  <span className="sr-only">Form to fill</span>
                  <select
                    value={formId}
                    onChange={(event) => startConversation(event.target.value)}
                    className="max-w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-brand-500"
                  >
                    {Object.entries(formTemplates).map(([id, template]) => (
                      <option key={id} value={id}>{template.label}</option>
                    ))}
                  </select>
                </label>
              }
            />
          </section>

          <section className="min-h-[620px] lg:col-span-7 lg:h-full lg:min-h-0 overflow-hidden">
            <Preview
              formId={formId}
              formData={formData}
              onUpdateFormData={savePreview}
              onStartBlankStatus={suggestedStatus ? () => savePreview(EMPTY_STATUS) : undefined}
              onRunAutomation={handleRunAutomation}
              running={runningAutomation}
              autoSubmit={autoSubmit}
              onToggleAutoSubmit={() => setAutoSubmit(!autoSubmit)}
              logs={automation.chatId === activeId ? automation.logs : []}
              availableProjects={config?.availableProjects || []}
            />
          </section>
        </main>
      </div>

      {/* Settings Modal */}
      {isSettingsOpen && config && (
        <SettingsModal
          onClose={() => setIsSettingsOpen(false)}
          activeProvider={config.provider}
          providers={config.providers}
          quickPrompts={quickPrompts}
          onQuickPromptsChange={setQuickPrompts}
          onSave={({ provider, providers }) => {
            setConfig((prev) => ({ ...prev, provider, providers }));
            if (checkinSuggestions.error) checkinSuggestions.retry();
            setIsSettingsOpen(false);
            showToast("success", `${providers[provider].label} is active.`);
          }}
        />
      )}

      {isUsageOpen && <AiUsageModal onClose={() => setIsUsageOpen(false)} />}

      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-6 right-6 z-50 flex items-center gap-2.5 px-4 py-3 rounded-xl shadow-lg border text-sm font-medium animate-in slide-in-from-bottom-5 duration-200 ${
            toast.type === "success"
              ? "bg-emerald-600 text-white border-emerald-500"
              : "bg-rose-600 text-white border-rose-500"
          }`}
        >
          {toast.type === "success" ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
          <span>{toast.text}</span>
        </div>
      )}
    </div>
  );
}

