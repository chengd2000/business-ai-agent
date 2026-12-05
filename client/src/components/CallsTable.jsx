import React, { useState, useEffect } from "react";

const outcomeLabels = {
  appointment_booked: "נקבע ביקור",
  appointment_rescheduled: "שונה מועד ביקור",
  appointment_cancelled: "בוטל ביקור",
  disqualified: "סונן",
  qualified: "ליד רלוונטי",
  completed: "הושלמה",
};

export default function CallsTable({ calls: incomingCalls, onSendTelegram }) {
  const calls = Array.isArray(incomingCalls)
    ? incomingCalls.filter((call) => call && typeof call === "object")
    : [];
  const [selectedCall, setSelectedCall] = useState(
    calls && calls.length > 0 ? calls[0] : null,
  );

  useEffect(() => {
    if (!selectedCall && calls && calls.length > 0) {
      setSelectedCall(calls[0]);
    }
  }, [calls, selectedCall]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 font-semibold text-slate-800">
          יומן שיחות אחרונות
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-right text-sm">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="py-3 px-4">מתקשר</th>
                <th className="py-3 px-4">עיר</th>
                <th className="py-3 px-4">תוצאה</th>
                <th className="py-3 px-4">תקציר</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {calls.map((call) => (
                <tr
                  key={call.id}
                  onClick={() => setSelectedCall(call)}
                  className={`cursor-pointer hover:bg-slate-50 ${
                    selectedCall && selectedCall.id === call.id
                      ? "bg-sky-50/70"
                      : ""
                  }`}
                >
                  <td className="py-3 px-4 font-medium text-slate-900">
                    {call.full_name || call.caller_phone}
                  </td>
                  <td className="py-3 px-4 text-slate-600">
                    {call.city || "—"}
                  </td>
                  <td className="py-3 px-4">
                    <span className="inline-block px-2.5 py-1 rounded-full text-xs font-medium bg-slate-100 text-slate-800">
                      {outcomeLabels[call.outcome] || call.outcome}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-slate-700">{call.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="font-semibold text-slate-800">
            סיכום ותמלול שיחה נבחרת
          </div>
          {selectedCall && typeof onSendTelegram === "function" && (
            <button
              type="button"
              onClick={() => onSendTelegram(selectedCall.id)}
              className="text-xs bg-sky-600 hover:bg-sky-700 text-white px-3 py-1.5 rounded-lg font-medium"
            >
              שלח לטלגרם
            </button>
          )}
        </div>

        {!selectedCall ? (
          <p className="text-sm text-slate-500">
            בחרי שיחה מהטבלה כדי לצפות בתמלול.
          </p>
        ) : (
          <div className="space-y-3">
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs text-slate-700">
              <div className="font-semibold text-slate-900 mb-1">
                כרטיס סיכום לבעל העסק
              </div>
              <div>{selectedCall.summary}</div>
            </div>
            <div className="text-xs text-slate-500">
              טלפון: {selectedCall.caller_phone} | משך:{" "}
              {selectedCall.duration_seconds} שניות
            </div>
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {(Array.isArray(selectedCall.transcript)
                ? selectedCall.transcript
                : []
              )
                .filter((line) => line && typeof line === "object")
                .map((line, index) => (
                <div
                  key={index}
                  className={`p-3 rounded-lg text-sm ${
                    line.speaker === "agent"
                      ? "bg-sky-50 text-slate-900 border border-sky-100"
                      : "bg-slate-100 text-slate-800"
                  }`}
                >
                  <div className="text-xs font-semibold mb-1 opacity-70">
                    {line.speaker === "agent" ? "סוכן AI" : "לקוח"}
                  </div>
                  <div>{line.text}</div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
