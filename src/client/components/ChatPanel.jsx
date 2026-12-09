import React, { useRef, useEffect } from "react";
import { Send, Bot, User, Sparkles, HelpCircle } from "lucide-react";
import formTemplates from "../../config/formTemplates.json";

export default function ChatPanel({
  formId,
  formSelector,
  messages,
  input,
  onInputChange,
  onSendMessage,
  loading,
  ready,
  statusDate,
  statusFromCheckin,
  showCheckinSuggestions,
  checkinPrompt,
  checkinDraft,
  onApplyCheckinDraft,
  checkinOptions,
  generatedCheckin,
  checkinSuggestions,
  onOpenSettings
}) {
  const inputRef = useRef(null);
  const messageListRef = useRef(null);
  const checkinPromptLabel = generatedCheckin ? "Use AI-suggested plan" : "Use last Daily Check-in";

  useEffect(() => {
    const messageList = messageListRef.current;
    let cancelled = false;
    document.fonts.ready.then(() => {
      if (!cancelled && messageList) {
        messageList.scrollTo({ top: messageList.scrollHeight, behavior: "smooth" });
      }
    });
    return () => { cancelled = true; };
  }, [messages, loading]);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!input.trim() || loading || !ready) return;
    onSendMessage(input.trim());
    onInputChange("");
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.nativeEvent.isComposing) {
      handleSubmit(e);
    }
  };

  const draftPrompt = (prompt) => {
    onInputChange(prompt);
    inputRef.current?.focus();
  };

  return (
    <div className="flex flex-col h-full bg-white rounded-2xl shadow-sm border border-slate-200/80 overflow-hidden">
      {/* Panel Header */}
      <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-brand-500/10 text-brand-600 flex items-center justify-center font-semibold text-sm">
            <Sparkles className="w-4 h-4 text-brand-600" />
          </div>
          <div>
            {formSelector}
            <p className="text-xs text-slate-500">{formTemplates[formId].description}</p>
          </div>
        </div>
      </div>

      {/* Messages Scroll Area */}
      <div ref={messageListRef} className="flex-1 overflow-y-auto p-4 space-y-4">
        {messages.length === 0 && !loading && formId !== "checkin" && (
          <div className="pt-4 sm:pt-8 max-w-md mx-auto">
            <h3 aria-live="polite" className="text-lg font-semibold text-slate-800">
              {formId === "status" ? statusFromCheckin ? "Review today’s Daily Status" : "Start your Daily Status" : "What name should I put on the leave application?"}
            </h3>
            <p className="mt-1 text-sm leading-6 text-slate-500">
              {formId === "status"
                ? statusFromCheckin
                  ? "I copied today’s planned work into the preview. Confirm the tasks you completed and the hours you spent and billed."
                  : "Enter the date, completed work, and actual hours in the preview or chat."
                : "Share what you have. I’ll ask for any missing details."}
            </p>
          </div>
        )}
        {messages.map((msg, index) => {
          const isUser = msg.role === "user";
          return (
            <div
              key={index}
              className={`flex gap-3 ${isUser ? "justify-end" : "justify-start"}`}
            >
              {!isUser && (
                <div className="w-8 h-8 rounded-full bg-brand-100 text-brand-700 flex items-center justify-center flex-shrink-0 text-xs font-semibold shadow-xs">
                  <Bot className="w-4 h-4" />
                </div>
              )}
              <div
                className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm shadow-xs ${
                  isUser
                    ? "bg-brand-600 text-white rounded-br-xs"
                    : msg.isError
                    ? "bg-rose-50 text-rose-800 border border-rose-200 rounded-bl-xs"
                    : msg.needsClarification
                    ? "bg-amber-50 text-amber-900 border border-amber-200 rounded-bl-xs"
                    : "bg-slate-100 text-slate-800 rounded-bl-xs"
                }`}
              >
                {msg.needsClarification && (
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 mb-1">
                    <HelpCircle className="w-3.5 h-3.5" />
                    <span>Next question</span>
                  </div>
                )}
                <div className="whitespace-pre-wrap leading-relaxed">
                  {typeof msg.content === "string" ? msg.content : JSON.stringify(msg.content)}
                </div>
              </div>
              {isUser && (
                <div className="w-8 h-8 rounded-full bg-slate-200 text-slate-600 flex items-center justify-center flex-shrink-0 text-xs font-semibold">
                  <User className="w-4 h-4" />
                </div>
              )}
            </div>
          );
        })}

        {showCheckinSuggestions && (
          <div className="pt-4 sm:pt-8 max-w-md mx-auto">
            <h3 className="text-lg font-semibold text-slate-800">
              {checkinPrompt ? "Suggested Daily Check-in" : "Start your Daily Check-in"}
            </h3>
            <p className="mt-1 text-sm leading-6 text-slate-500">
              {checkinPrompt ? "Choose a plan to load it into the editable preview." : "Enter your projects and tasks to get started."}{" "}
              Billable hours default to planned hours (use <span className="font-mono text-brand-700 bg-brand-50 px-1 py-0.5 rounded">NB</span> or <span className="font-mono text-brand-700 bg-brand-50 px-1 py-0.5 rounded">billable 0</span> for non-billable, or <span className="font-mono text-brand-700 bg-brand-50 px-1 py-0.5 rounded">EB</span> for equivalent billable).
            </p>
            {checkinSuggestions.loading && (
              <p className="mt-3 text-xs text-slate-500" role="status">Generating suggestions from your recent Daily Check-ins…</p>
            )}
            {checkinSuggestions.error && (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                <p role="status">{checkinSuggestions.error.message}</p>
                {checkinSuggestions.error.action === "retry" && (
                  <button type="button" onClick={checkinSuggestions.retry} className="font-semibold text-brand-700 hover:underline">Try again</button>
                )}
                {checkinSuggestions.error.action === "settings" && (
                  <button type="button" onClick={onOpenSettings} className="font-semibold text-brand-700 hover:underline">Open AI settings</button>
                )}
              </div>
            )}
            {!checkinPrompt && (
              <p className="mt-3 text-xs text-slate-500">AI suggestions appear after you save a Daily Check-in.</p>
            )}
            {checkinPrompt && (
              <button
                type="button"
                aria-label={checkinPromptLabel}
                onClick={() => onApplyCheckinDraft(checkinDraft)}
                className="mt-4 w-full rounded-xl border border-brand-200 bg-brand-50 p-3 text-left text-xs text-brand-900 transition hover:bg-brand-100"
              >
                <span className="block font-semibold">{checkinPromptLabel}</span>
                <span className="mt-1 block whitespace-pre-wrap break-words leading-relaxed">{checkinPrompt}</span>
              </button>
            )}
            {checkinOptions.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-2">
                {checkinOptions.map(({ label, prompt, draft }, index) => (
                  <button
                    type="button"
                    key={`${label}-${index}`}
                    onClick={() => draft ? onApplyCheckinDraft(draft) : draftPrompt(prompt)}
                    className="max-w-full rounded-full border border-brand-200 bg-brand-50 px-3 py-1.5 text-left text-xs text-brand-800 transition hover:bg-brand-100"
                  >
                    <span className="line-clamp-2">{label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {loading && (
          <div className="flex gap-3 justify-start">
            <div className="w-8 h-8 rounded-full bg-brand-100 text-brand-700 flex items-center justify-center flex-shrink-0">
              <Bot className="w-4 h-4 animate-pulse" />
            </div>
            <div className="bg-slate-100 rounded-2xl px-4 py-3 rounded-bl-xs text-sm text-slate-500 flex items-center gap-2">
              <div className="w-2 h-2 rounded-full bg-brand-500 animate-bounce" style={{ animationDelay: "0ms" }}></div>
              <div className="w-2 h-2 rounded-full bg-brand-500 animate-bounce" style={{ animationDelay: "150ms" }}></div>
              <div className="w-2 h-2 rounded-full bg-brand-500 animate-bounce" style={{ animationDelay: "300ms" }}></div>
              <span className="text-xs text-slate-400 ml-1">Analyzing instructions...</span>
            </div>
          </div>
        )}
      </div>

      {/* Input Form */}
      <form onSubmit={handleSubmit} className="p-3 border-t border-slate-200 bg-white flex gap-2 items-end">
        <textarea
          ref={inputRef}
          rows={3}
          aria-label="Message"
          enterKeyHint="send"
          value={input}
          onChange={(e) => onInputChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={formId === "checkin"
            ? "Enter your projects, tasks, and planned hours…"
            : formId === "status"
              ? statusDate ? "Enter your completed work and hours…" : "Enter the status date, completed work, and hours…"
              : "Enter the leave request details…"}
          className="min-w-0 max-h-48 flex-1 resize-y px-4 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500 transition"
        />
        <button
          type="submit"
          aria-label="Send message"
          title="Enter to send. Shift+Enter for a new line."
          disabled={!input.trim() || loading || !ready}
          className="p-2.5 rounded-xl bg-brand-600 text-white hover:bg-brand-700 disabled:opacity-40 transition shadow-xs flex items-center justify-center shrink-0"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
}

