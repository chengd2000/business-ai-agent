import React from "react";
import { API_BASE } from "../api";

export default function AnalyticsAndSystemPanel({
  analytics,
  systemLogs = [],
  apiBase = API_BASE,
}) {
  const data = analytics && typeof analytics === "object" ? analytics : {};
  const rejectionReasons = Array.isArray(data.rejectionReasons)
    ? data.rejectionReasons
    : [];
  const loadByDayAndTime = Array.isArray(data.loadByDayAndTime)
    ? data.loadByDayAndTime
    : [];
  const logs = Array.isArray(systemLogs) ? systemLogs : [];
  const confirmedAndCompleted =
    (Number(data.confirmedAppts) || 0) + (Number(data.completedAppts) || 0);

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="font-semibold text-slate-800 text-base">
            מדדים עסקיים, ייצוא נתונים וניטור מערכת
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            שיעור המרה, סיבות סינון, עומס ביומן, ייצוא CSV ולוג שגיאות/גיבוי
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={`${apiBase}/export/leads.csv`}
            className="text-xs bg-slate-800 hover:bg-slate-900 text-white px-3.5 py-2 rounded-lg font-medium"
          >
            ייצוא לידים (CSV)
          </a>
          <a
            href={`${apiBase}/export/appointments.csv`}
            className="text-xs bg-emerald-700 hover:bg-emerald-800 text-white px-3.5 py-2 rounded-lg font-medium"
          >
            ייצוא ביקורים (CSV)
          </a>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="text-xs text-slate-500">אחוז המרה משיחה לביקור</div>
          <div className="text-2xl font-bold text-sky-700 mt-1">
            {Number(data.conversionRate) || 0}%
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="text-xs text-slate-500">פניות מסווגות כדחופות</div>
          <div className="text-2xl font-bold text-rose-700 mt-1">
            {Number(data.urgentLeads) || 0}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="text-xs text-slate-500">ביקורים שאושרו / הושלמו</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1">
            {confirmedAndCompleted}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="text-xs text-slate-500">סה״כ לידים במערכת</div>
          <div className="text-2xl font-bold text-slate-800 mt-1">
            {Number(data.totalLeads) || 0}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
          <h4 className="font-semibold text-slate-800 text-sm mb-3">
            סיבות סינון נפוצות
          </h4>
          {rejectionReasons.length === 0 ? (
            <p className="text-xs text-slate-500">אין עדיין לידים מסוננים.</p>
          ) : (
            <div className="space-y-2">
              {rejectionReasons.map((item, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between text-xs bg-amber-50 border border-amber-200 rounded-lg px-3 py-2"
                >
                  <span className="font-medium text-amber-950">
                    {item?.reason || "לא צוין"}
                  </span>
                  <span className="font-bold text-amber-900">
                    {Number(item?.count) || 0}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
          <h4 className="font-semibold text-slate-800 text-sm mb-3">
            עומס ביקורים לפי תאריך ושעה
          </h4>
          {loadByDayAndTime.length === 0 ? (
            <p className="text-xs text-slate-500">אין עדיין ביקורים ביומן.</p>
          ) : (
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {loadByDayAndTime.map((slot, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2"
                >
                  <span className="text-slate-800">
                    {slot?.scheduled_date || "תאריך לא ידוע"} — שעה{" "}
                    {slot?.scheduled_time || "לא צוינה"}
                  </span>
                  <span className="font-semibold text-sky-800">
                    {Number(slot?.count) || 0} ביקורים
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
        <h4 className="font-semibold text-slate-800 text-sm mb-3">
          לוג ניטור, שגיאות ו-Fallback מערכתי
        </h4>
        {logs.length === 0 ? (
          <p className="text-xs text-slate-500">אין אירועים מתועדים עדיין.</p>
        ) : (
          <div className="space-y-2 max-h-72 overflow-y-auto">
            {logs.map((log, index) => {
              const level = ["error", "warn"].includes(log?.level)
                ? log.level
                : "info";
              return (
                <div
                  key={log?.id ?? index}
                  className={`text-xs rounded-lg p-2.5 border ${
                    level === "error"
                      ? "bg-rose-50 border-rose-200 text-rose-950"
                      : level === "warn"
                        ? "bg-amber-50 border-amber-200 text-amber-950"
                        : "bg-slate-50 border-slate-200 text-slate-800"
                  }`}
                >
                  <div className="flex items-center justify-between font-semibold">
                    <span>
                      [{level.toUpperCase()}] {log?.source || "מערכת"} —{" "}
                      {log?.message || "אירוע מערכת"}
                    </span>
                    <span className="text-[11px] opacity-75">
                      {log?.created_at || ""}
                    </span>
                  </div>
                  {log?.details && (
                    <div className="text-[11px] mt-1 opacity-85 break-all">
                      {log.details}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
