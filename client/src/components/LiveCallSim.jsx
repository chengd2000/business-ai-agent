import React, { useState, useRef } from "react";
import { API_BASE, fetchJson } from "../api";

function createConversationId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export default function LiveCallSim({ onCallFinished }) {
  const [callerPhone, setCallerPhone] = useState("");
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [messages, setMessages] = useState([
    {
      speaker: "agent",
      text: "שלום, הגעתם לקלין-אייר מיזוג אוויר, מדברת נועה. במה אוכל לעזור?",
    },
  ]);
  const [history, setHistory] = useState([]);
  const [sessionLeadId, setSessionLeadId] = useState(null);
  const [toolLog, setToolLog] = useState([]);
  const [inputText, setInputText] = useState("");
  const [sending, setSending] = useState(false);
  const [savingCall, setSavingCall] = useState(false);
  const [sendTelegramOnFinish, setSendTelegramOnFinish] = useState(true);
  const [conversationId, setConversationId] = useState(createConversationId);
  const [finishResult, setFinishResult] = useState(null);
  const [finishError, setFinishError] = useState("");
  const startTimeRef = useRef(Date.now());

  function speakHebrew(text) {
    if (
      !voiceEnabled ||
      typeof window === "undefined" ||
      !window.speechSynthesis
    ) {
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = "he-IL";
      window.speechSynthesis.speak(utter);
    } catch (err) {
      // התעלמות משגיאות דיבור בדפדפן
    }
  }

  async function handleSendMessage(e) {
    e.preventDefault();
    const trimmed = inputText.trim();
    if (!trimmed || sending) return;

    setInputText("");
    setFinishResult(null);
    setMessages((prev) => [...prev, { speaker: "user", text: trimmed }]);
    setSending(true);

    try {
      const { ok, data } = await fetchJson(`${API_BASE}/chat-turn`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: trimmed,
          history,
          callerPhone,
          sessionLeadId,
          conversationId,
        }),
      });

      if (!ok) {
        const errMsg = data.details || data.error || "שגיאה בתקשורת מול השרת";
        setMessages((prev) => [
          ...prev,
          { speaker: "agent", text: `מצטערת, אירעה שגיאה: ${errMsg}` },
        ]);
        return;
      }

      if (data.leadId) {
        setSessionLeadId(data.leadId);
      }
      if (Array.isArray(data.history)) {
        setHistory(data.history);
      }
      if (Array.isArray(data.toolEvents) && data.toolEvents.length > 0) {
        setToolLog((prev) => [...prev, ...data.toolEvents]);
      }

      const replyText = data.reply || "הבנתי, המשך בבקשה.";
      setMessages((prev) => [...prev, { speaker: "agent", text: replyText }]);
      speakHebrew(replyText);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          speaker: "agent",
          text: "יש כרגע בעיית תקשורת זמנית מול השרת. נסי שוב בעוד רגע.",
        },
      ]);
    } finally {
      setSending(false);
    }
  }

  async function handleFinishCall() {
    if (savingCall) return;
    setSavingCall(true);
    const durationSeconds = Math.max(
      1,
      Math.round((Date.now() - startTimeRef.current) / 1000),
    );

    const hasBooked = toolLog.some(
      (ev) => ev.tool === "book_appointment" && ev.result && ev.result.success,
    );
    const hasDisqualified = toolLog.some(
      (ev) =>
        ev.tool === "qualify_lead" &&
        ev.result &&
        ev.result.qualified === false,
    );
    const hasQualified = toolLog.some(
      (ev) => ev.tool === "qualify_lead" && ev.result && ev.result.qualified,
    );
    const hasRescheduled = toolLog.some(
      (ev) =>
        ev.tool === "reschedule_appointment" &&
        ev.result &&
        ev.result.success,
    );
    const hasCancelled = toolLog.some(
      (ev) =>
        ev.tool === "cancel_appointment" &&
        ev.result &&
        ev.result.success,
    );

    const outcome = hasCancelled
      ? "appointment_cancelled"
      : hasRescheduled
        ? "appointment_rescheduled"
        : hasBooked
          ? "appointment_booked"
          : hasDisqualified
            ? "disqualified"
            : hasQualified
              ? "qualified"
              : "completed";

    try {
      setFinishError("");
      const { ok, data } = await fetchJson(`${API_BASE}/calls/finish`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          leadId: sessionLeadId,
          callerPhone,
          durationSeconds,
          transcript: messages,
          outcome,
          sendTelegram: sendTelegramOnFinish,
          conversationId,
        }),
      });
      if (!ok) {
        setFinishError(data.details || data.error || "שמירת השיחה נכשלה");
        return;
      }

      setFinishResult(data);
      setMessages([
        {
          speaker: "agent",
          text: "שלום, הגעתם לקלין-אייר מיזוג אוויר, מדברת נועה. במה אוכל לעזור?",
        },
      ]);
      setHistory([]);
      setSessionLeadId(null);
      setToolLog([]);
      setConversationId(createConversationId());
      startTimeRef.current = Date.now();

      if (typeof onCallFinished === "function") {
        await onCallFinished();
      }
    } catch (err) {
      setFinishError(err?.message || "שמירת השיחה נכשלה עקב שגיאת תקשורת");
    } finally {
      setSavingCall(false);
    }
  }

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <h3 className="font-semibold text-slate-800 text-base">
            סימולטור שיחה עם הסוכן
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            בודק סינון עיר/שירות, תיאום/שינוי/ביטול ביקורים וזמינות יומן בזמן
            אמת
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-1.5 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={sendTelegramOnFinish}
              onChange={(e) => setSendTelegramOnFinish(e.target.checked)}
            />
            שלח סיכום לטלגרם בסיום
          </label>

          <label className="flex items-center gap-1.5 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={voiceEnabled}
              onChange={(e) => setVoiceEnabled(e.target.checked)}
            />
            הקראה קולית (עברית)
          </label>

          <button
            type="button"
            onClick={handleFinishCall}
            disabled={savingCall}
            className="bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium px-3.5 py-2 rounded-lg"
          >
            {savingCall ? "שומר..." : "סיים ושמור שיחה"}
          </button>
        </div>
      </div>

      {finishError && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-900"
        >
          {finishError}
        </div>
      )}

      {finishResult && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
          <div className="font-semibold text-sm text-emerald-950">
            השיחה נשמרה — כרטיס סיכום
          </div>
          <p className="mt-1 text-sm text-emerald-900">
            {finishResult.summary}
          </p>
          {finishResult.usedFallback && (
            <p className="mt-1 text-xs text-amber-800">
              התקציר נוצר מקומית כי שירות הסיכום אינו זמין כרגע.
            </p>
          )}
          {finishResult.telegram?.sent && (
            <p className="mt-1 text-xs text-emerald-800">
              התקציר נשלח לטלגרם.
            </p>
          )}
          {finishResult.telegram?.error && (
            <p className="mt-1 text-xs text-rose-800">
              השיחה נשמרה, אך שליחת הטלגרם נכשלה:{" "}
              {finishResult.telegram.error}
            </p>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <label className="text-slate-600">מספר מתקשר:</label>
          <input
            type="text"
            value={callerPhone}
            onChange={(e) => setCallerPhone(e.target.value)}
            className="border border-slate-300 rounded-lg px-2.5 py-1 text-slate-800"
          />
        </div>
        {sessionLeadId && (
          <span className="text-sky-800 bg-sky-50 border border-sky-200 px-2.5 py-1 rounded-full">
            מזהה ליד בשיחה: #{sessionLeadId}
          </span>
        )}
      </div>

      {toolLog.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {toolLog.map((ev, i) => (
            <span
              key={i}
              className="text-[11px] bg-emerald-50 text-emerald-900 border border-emerald-200 px-2.5 py-1 rounded-full"
            >
              כלי הופעל: {ev.tool}
            </span>
          ))}
        </div>
      )}

      <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/50 space-y-2.5 max-h-80 overflow-y-auto">
        {messages.map((msg, idx) => (
          <div
            key={idx}
            className={`max-w-[82%] rounded-xl px-3.5 py-2.5 text-sm ${
              msg.speaker === "agent"
                ? "bg-white border border-slate-200 text-slate-900"
                : "bg-sky-600 text-white mr-auto"
            }`}
          >
            {msg.text}
          </div>
        ))}
      </div>

      <form onSubmit={handleSendMessage} className="flex items-center gap-2">
        <input
          type="text"
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          placeholder="למשל: היי, אני מחולון וצריך התקנת מזגן מחר בבוקר..."
          className="flex-1 border border-slate-300 rounded-lg px-3.5 py-2 text-sm"
          disabled={sending}
        />
        <button
          type="submit"
          disabled={sending}
          className="bg-sky-600 hover:bg-sky-700 text-white text-sm font-medium px-5 py-2 rounded-lg"
        >
          {sending ? "שולח..." : "שלח"}
        </button>
      </form>
    </div>
  );
}
