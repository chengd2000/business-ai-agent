import React, { useState, useMemo } from "react";

const statusLabels = {
  new: "חדש",
  qualified: "רלוונטי",
  disqualified: "סונן",
  booked: "נקבע ביקור",
};

const appointmentStatusLabels = {
  confirmed: "מאושר",
  completed: "הושלם",
  cancelled: "בוטל",
};

const urgencyLabels = {
  normal: "רגיל",
  urgent: "דחוף ⚡",
};

const hebrewDayNames = [
  "ראשון",
  "שני",
  "שלישי",
  "רביעי",
  "חמישי",
  "שישי",
  "שבת",
];

function formatDateYMD(dateObj) {
  const year = dateObj.getFullYear();
  const month = String(dateObj.getMonth() + 1).padStart(2, "0");
  const day = String(dateObj.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseDateYMD(dateStr) {
  if (!dateStr) {
    return new Date();
  }
  const parts = dateStr.split("-");
  if (parts.length !== 3) {
    return new Date();
  }
  return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
}

function getStartOfWeekSunday(dateObj) {
  const copy = new Date(
    dateObj.getFullYear(),
    dateObj.getMonth(),
    dateObj.getDate(),
  );
  const dayOfWeek = copy.getDay();
  copy.setDate(copy.getDate() - dayOfWeek);
  return copy;
}

export default function LeadsPanel({
  leads: incomingLeads,
  appointments: incomingAppointments,
  technicians: incomingTechnicians = [],
  config,
  onStatusChange,
  onLeadUpdate,
  onAppointmentStatusChange,
  onAppointmentUpdate,
  onCreateAppointment,
}) {
  const leads = Array.isArray(incomingLeads)
    ? incomingLeads.filter((lead) => lead && typeof lead === "object")
    : [];
  const appointments = Array.isArray(incomingAppointments)
    ? incomingAppointments.filter(
        (appointment) => appointment && typeof appointment === "object",
      )
    : [];
  const technicians = Array.isArray(incomingTechnicians)
    ? incomingTechnicians.filter(
        (technician) => technician && typeof technician === "object",
      )
    : [];
  const [viewMode, setViewMode] = useState("list");
  const [calendarScope, setCalendarScope] = useState("week");
  const [selectedTechFilter, setSelectedTechFilter] = useState("all");
  const [selectedDateStr, setSelectedDateStr] = useState(() => {
    if (
      appointments &&
      appointments.length > 0 &&
      appointments[0].scheduled_date
    ) {
      return appointments[0].scheduled_date;
    }
    return formatDateYMD(new Date());
  });

  // טופס יצירת ביקור מהיר מתא פנוי
  const [quickSlot, setQuickSlot] = useState(null);
  const [quickForm, setQuickForm] = useState({
    lead_id: "",
    full_name: "",
    phone: "",
    city: "",
    service_type: "התקנת מזגן",
    technician_ids: [],
    address: "",
    urgency: "normal",
    technical_details: "",
    notes: "",
  });

  // טופס עריכה/דחייה של ביקור קיים
  const [editingAppt, setEditingAppt] = useState(null);
  const [editForm, setEditForm] = useState({
    scheduled_date: "",
    scheduled_time: "",
    technician_ids: [],
    address: "",
    notes: "",
  });

  // מעקב חוזר ללידים
  const [followupDrafts, setFollowupDrafts] = useState({});

  const startHour =
    config && typeof config.work_start_hour === "number"
      ? config.work_start_hour
      : 9;
  const endHour =
    config && typeof config.work_end_hour === "number"
      ? config.work_end_hour
      : 18;
  const workingDays =
    config &&
    Array.isArray(config.working_days) &&
    config.working_days.length > 0
      ? config.working_days
      : [0, 1, 2, 3, 4];

  const closedDates = useMemo(() => {
    if (!config || !Array.isArray(config.closed_dates)) return [];
    return config.closed_dates;
  }, [config]);

  const hoursList = useMemo(() => {
    const list = [];
    for (let h = startHour; h < endHour; h++) {
      list.push(`${String(h).padStart(2, "0")}:00`);
    }
    return list;
  }, [startHour, endHour]);

  const visibleDays = useMemo(() => {
    const baseDate = parseDateYMD(selectedDateStr);
    if (calendarScope === "day") {
      const ds = formatDateYMD(baseDate);
      return [
        {
          dateStr: ds,
          dayName: hebrewDayNames[baseDate.getDay()],
          dayNum: baseDate.getDate(),
          monthNum: baseDate.getMonth() + 1,
          isWorkingDay:
            workingDays.includes(baseDate.getDay()) &&
            !closedDates.includes(ds),
        },
      ];
    }

    const weekStart = getStartOfWeekSunday(baseDate);
    const days = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(
        weekStart.getFullYear(),
        weekStart.getMonth(),
        weekStart.getDate() + i,
      );
      const ds = formatDateYMD(d);
      days.push({
        dateStr: ds,
        dayName: hebrewDayNames[d.getDay()],
        dayNum: d.getDate(),
        monthNum: d.getMonth() + 1,
        isWorkingDay:
          workingDays.includes(d.getDay()) && !closedDates.includes(ds),
      });
    }
    return days;
  }, [selectedDateStr, calendarScope, workingDays, closedDates]);

  const filteredAppointments = useMemo(() => {
    const list = appointments || [];
    if (selectedTechFilter === "all") return list;
    return list.filter((appointment) =>
      String(
        appointment.technician_ids || appointment.technician_id || "",
      )
        .split(",")
        .includes(String(selectedTechFilter)),
    );
  }, [appointments, selectedTechFilter]);

  const appointmentsMap = useMemo(() => {
    const map = new Map();
    for (const appt of filteredAppointments) {
      if (appt.status !== "confirmed") continue;
      const key = `${appt.scheduled_date}__${appt.scheduled_time}`;
      if (!map.has(key)) {
        map.set(key, []);
      }
      map.get(key).push(appt);
    }
    return map;
  }, [filteredAppointments]);

  function handleShiftDate(deltaDays) {
    const current = parseDateYMD(selectedDateStr);
    current.setDate(current.getDate() + deltaDays);
    setSelectedDateStr(formatDateYMD(current));
  }

  function openQuickBook(dateStr, timeSlot) {
    setEditingAppt(null);
    setQuickSlot({ dateStr, timeSlot });
    const firstLead =
      (leads || []).find(
        (l) => l.status === "qualified" || l.status === "new",
      ) || null;
    setQuickForm({
      lead_id: firstLead ? String(firstLead.id) : "",
      full_name: firstLead ? firstLead.full_name || "" : "",
      phone: firstLead ? firstLead.phone || "" : "",
      city: firstLead ? firstLead.city || "" : "חולון",
      service_type: firstLead
        ? firstLead.service_type || "התקנת מזגן"
        : "התקנת מזגן",
      technician_ids:
        selectedTechFilter !== "all" ? [String(selectedTechFilter)] : [],
      address: "",
      urgency: firstLead ? firstLead.urgency || "normal" : "normal",
      technical_details: "",
      notes: "",
    });
  }

  async function submitQuickBook(e) {
    e.preventDefault();
    if (!quickSlot || typeof onCreateAppointment !== "function") return;
    const res = await onCreateAppointment({
      ...quickForm,
      lead_id: quickForm.lead_id ? Number(quickForm.lead_id) : null,
      technician_ids: quickForm.technician_ids.map(Number),
      scheduled_date: quickSlot.dateStr,
      scheduled_time: quickSlot.timeSlot,
    });
    if (res && res.ok) {
      setQuickSlot(null);
    }
  }

  function openEditAppt(appt) {
    setQuickSlot(null);
    setEditingAppt(appt);
    setEditForm({
      scheduled_date: appt.scheduled_date || "",
      scheduled_time: appt.scheduled_time || "",
      technician_ids: String(
        appt.technician_ids || appt.technician_id || "",
      )
        .split(",")
        .filter(Boolean),
      address: appt.address || "",
      notes: appt.notes || "",
    });
  }

  async function submitEditAppt(e) {
    e.preventDefault();
    if (!editingAppt || typeof onAppointmentUpdate !== "function") return;
    const res = await onAppointmentUpdate(editingAppt.id, {
      ...editForm,
      technician_ids: editForm.technician_ids.map(Number),
    });
    if (res && res.ok) {
      setEditingAppt(null);
    }
  }

  function getFollowupDraft(lead) {
    return (
      followupDrafts[lead.id] || {
        followup_date: lead.followup_date || "",
        followup_notes: lead.followup_notes || "",
        urgency: lead.urgency || "normal",
      }
    );
  }

  function updateFollowupDraft(lead, patch) {
    const current = getFollowupDraft(lead);
    setFollowupDrafts({
      ...followupDrafts,
      [lead.id]: { ...current, ...patch },
    });
  }

  async function saveFollowup(lead) {
    if (typeof onLeadUpdate !== "function") return;
    const draft = getFollowupDraft(lead);
    await onLeadUpdate(lead.id, draft);
  }

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold text-slate-800">לידים ויומן ביקורים</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            רשימת לידים ומעקב חוזר, לצד לוח יומן שטח עם טכנאים, קביעה מהירה
            ועדכון מועד
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedTechFilter}
            onChange={(e) => setSelectedTechFilter(e.target.value)}
            className="text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white text-slate-800"
          >
            <option value="all">כל הטכנאים / הצוותים</option>
            {(technicians || []).map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setViewMode("list")}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
              viewMode === "list"
                ? "bg-sky-600 text-white"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200"
            }`}
          >
            תצוגת רשימה
          </button>
          <button
            type="button"
            onClick={() => setViewMode("calendar")}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
              viewMode === "calendar"
                ? "bg-sky-600 text-white"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200"
            }`}
          >
            תצוגת יומן
          </button>
        </div>
      </div>

      {viewMode === "list" ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
            <h3 className="font-semibold text-slate-800 mb-4">
              לידים שנקלטו וסוננו (כולל מעקב חוזר)
            </h3>
            <div className="space-y-3">
              {leads.map((lead) => {
                const draft = getFollowupDraft(lead);
                return (
                  <div
                    key={lead.id}
                    className="border border-slate-200 rounded-lg p-3.5 flex flex-col gap-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold text-slate-900">
                          {lead.full_name}
                        </span>
                        <span className="text-xs text-slate-500 mr-2">
                          {lead.phone}
                        </span>
                        <span
                          className={`mr-2 inline-block px-2 py-0.5 rounded-full text-[11px] font-medium ${
                            lead.urgency === "urgent"
                              ? "bg-rose-100 text-rose-800"
                              : "bg-slate-100 text-slate-700"
                          }`}
                        >
                          {urgencyLabels[lead.urgency] || "רגיל"}
                        </span>
                      </div>
                      <select
                        value={lead.status}
                        onChange={(e) =>
                          onStatusChange(lead.id, e.target.value)
                        }
                        className="text-xs border border-slate-300 rounded-md px-2 py-1 bg-white text-slate-800"
                      >
                        {Object.entries(statusLabels).map(([key, label]) => (
                          <option key={key} value={key}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="text-xs text-slate-600">
                      עיר: <strong>{lead.city || "לא צוינה"}</strong> | שירות:{" "}
                      <strong>{lead.service_type || "—"}</strong>
                    </div>
                    {lead.disqualification_reason && (
                      <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1">
                        סיבת סינון: {lead.disqualification_reason}
                      </div>
                    )}

                    {typeof onLeadUpdate === "function" && (
                      <div className="mt-1 pt-2 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-2 items-center">
                        <input
                          type="date"
                          value={draft.followup_date}
                          onChange={(e) =>
                            updateFollowupDraft(lead, {
                              followup_date: e.target.value,
                            })
                          }
                          className="text-xs border border-slate-300 rounded px-2 py-1 bg-white"
                        />
                        <input
                          type="text"
                          placeholder="הערת מעקב חוזר..."
                          value={draft.followup_notes}
                          onChange={(e) =>
                            updateFollowupDraft(lead, {
                              followup_notes: e.target.value,
                            })
                          }
                          className="text-xs border border-slate-300 rounded px-2 py-1 bg-white"
                        />
                        <button
                          type="button"
                          onClick={() => saveFollowup(lead)}
                          className="text-xs bg-slate-800 hover:bg-slate-900 text-white rounded px-2.5 py-1"
                        >
                          שמור מעקב
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
            <h3 className="font-semibold text-slate-800 mb-4">
              ביקורים שנקבעו ביומן
            </h3>
            {filteredAppointments.length === 0 ? (
              <p className="text-sm text-slate-500">
                אין עדיין ביקורים מתוזמנים.
              </p>
            ) : (
              <div className="space-y-3">
                {filteredAppointments.map((appt) => (
                  <div
                    key={appt.id}
                    className={`border rounded-lg p-3.5 ${
                      appt.status === "cancelled"
                        ? "border-rose-200 bg-rose-50/50 opacity-75"
                        : "border-emerald-200 bg-emerald-50/50"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="font-semibold text-slate-900">
                          {appt.full_name} — {appt.scheduled_date} בשעה{" "}
                          {appt.scheduled_time}
                        </span>
                        <span className="mr-2 inline-block px-2 py-0.5 rounded bg-white border border-slate-200 text-[11px] font-medium text-slate-700">
                          {appt.city || "אזור שירות"}
                        </span>
                        {appt.urgency === "urgent" && (
                          <span className="mr-1 inline-block px-2 py-0.5 rounded bg-rose-100 text-rose-800 text-[11px] font-medium">
                            דחוף ⚡
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {typeof onAppointmentUpdate === "function" && (
                          <button
                            type="button"
                            onClick={() => openEditAppt(appt)}
                            className="text-[11px] border border-slate-300 bg-white hover:bg-slate-50 rounded px-2 py-1 text-slate-700"
                          >
                            שנה מועד
                          </button>
                        )}
                        {typeof onAppointmentStatusChange === "function" && (
                          <select
                            value={appt.status || "confirmed"}
                            onChange={(e) =>
                              onAppointmentStatusChange(appt.id, e.target.value)
                            }
                            className="text-xs border border-slate-300 rounded-md px-2 py-1 bg-white text-slate-800"
                          >
                            {Object.entries(appointmentStatusLabels).map(
                              ([key, label]) => (
                                <option key={key} value={key}>
                                  {label}
                                </option>
                              ),
                            )}
                          </select>
                        )}
                      </div>
                    </div>
                    <div className="text-xs text-slate-700 mt-1">
                      כתובת: {appt.address} ({appt.city}) | טלפון: {appt.phone}
                    </div>
                    {appt.technician_name && (
                      <div className="text-xs text-sky-900 mt-0.5 font-medium">
                        טכנאי: {appt.technician_name}
                      </div>
                    )}
                    {appt.technical_details && (
                      <div className="text-xs text-slate-700 mt-0.5">
                        פרטים טכניים: {appt.technical_details}
                      </div>
                    )}
                    {appt.notes && (
                      <div className="text-xs text-slate-600 mt-0.5">
                        הערות: {appt.notes}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  handleShiftDate(calendarScope === "week" ? -7 : -1)
                }
                className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700"
              >
                הקודם
              </button>
              <input
                type="date"
                value={selectedDateStr}
                onChange={(e) => {
                  if (e.target.value) {
                    setSelectedDateStr(e.target.value);
                  }
                }}
                className="px-2.5 py-1 text-xs rounded-lg border border-slate-300 bg-white text-slate-800"
              />
              <button
                type="button"
                onClick={() =>
                  handleShiftDate(calendarScope === "week" ? 7 : 1)
                }
                className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700"
              >
                הבא
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCalendarScope("day")}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
                  calendarScope === "day"
                    ? "bg-slate-800 text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                יומי
              </button>
              <button
                type="button"
                onClick={() => setCalendarScope("week")}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
                  calendarScope === "week"
                    ? "bg-slate-800 text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                שבועי
              </button>
            </div>
          </div>

          {quickSlot && (
            <form
              onSubmit={submitQuickBook}
              className="bg-sky-50 border border-sky-200 rounded-xl p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <div className="font-semibold text-sm text-sky-950">
                  קביעת ביקור מהירה — {quickSlot.dateStr} בשעה{" "}
                  {quickSlot.timeSlot}
                </div>
                <button
                  type="button"
                  onClick={() => setQuickSlot(null)}
                  className="text-xs text-slate-600 hover:text-slate-900"
                >
                  ביטול
                </button>
              </div>
              <p className="text-[11px] text-sky-900">
                ניתן לבחור כמה טכנאים/צוותים; בלי בחירה תתבצע התאמה אוטומטית.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <select
                  value={quickForm.lead_id}
                  onChange={(e) => {
                    const chosen = (leads || []).find(
                      (l) => String(l.id) === String(e.target.value),
                    );
                    setQuickForm({
                      ...quickForm,
                      lead_id: e.target.value,
                      full_name: chosen
                        ? chosen.full_name || ""
                        : quickForm.full_name,
                      phone: chosen ? chosen.phone || "" : quickForm.phone,
                      city: chosen ? chosen.city || "" : quickForm.city,
                      service_type: chosen
                        ? chosen.service_type || "התקנת מזגן"
                        : quickForm.service_type,
                    });
                  }}
                  className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                >
                  <option value="">ליד חדש / הזנה ידנית</option>
                  {(leads || [])
                    .filter((l) => l.status !== "disqualified")
                    .map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.full_name} ({l.city || "—"})
                    </option>
                    ))}
                </select>
                <input
                  type="text"
                  placeholder="שם מלא"
                  value={quickForm.full_name}
                  onChange={(e) =>
                    setQuickForm({ ...quickForm, full_name: e.target.value })
                  }
                  className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                  required
                />
                <input
                  type="text"
                  placeholder="טלפון"
                  value={quickForm.phone}
                  onChange={(e) =>
                    setQuickForm({ ...quickForm, phone: e.target.value })
                  }
                  className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                />
                <input
                  type="text"
                  placeholder="עיר"
                  value={quickForm.city}
                  onChange={(e) =>
                    setQuickForm({ ...quickForm, city: e.target.value })
                  }
                  className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                  required
                />
                <input
                  type="text"
                  placeholder="כתובת מלאה"
                  value={quickForm.address}
                  onChange={(e) =>
                    setQuickForm({ ...quickForm, address: e.target.value })
                  }
                  className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                  required
                />
                <select
                  multiple
                  value={quickForm.technician_ids}
                  aria-label="טכנאים או צוותים לביקור"
                  onChange={(e) =>
                    setQuickForm({
                      ...quickForm,
                      technician_ids: Array.from(
                        e.target.selectedOptions,
                        (option) => option.value,
                      ),
                    })
                  }
                  className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white min-h-20"
                >
                  {(technicians || []).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="פרטים טכניים (כוח סוס / קומה / תקלה)"
                  value={quickForm.technical_details}
                  onChange={(e) =>
                    setQuickForm({
                      ...quickForm,
                      technical_details: e.target.value,
                    })
                  }
                  className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                />
                <select
                  value={quickForm.urgency}
                  onChange={(e) =>
                    setQuickForm({ ...quickForm, urgency: e.target.value })
                  }
                  className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                >
                  <option value="normal">דחיפות: רגיל</option>
                  <option value="urgent">דחיפות: דחוף ⚡</option>
                </select>
                <button
                  type="submit"
                  className="bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium rounded-lg px-4 py-2"
                >
                  אשר ביקור
                </button>
              </div>
            </form>
          )}

          {editingAppt && (
            <form
              onSubmit={submitEditAppt}
              className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <div className="font-semibold text-sm text-amber-950">
                  שינוי מועד או טכנאי — {editingAppt.full_name}
                </div>
                <button
                  type="button"
                  onClick={() => setEditingAppt(null)}
                  className="text-xs text-slate-600 hover:text-slate-900"
                >
                  סגור
                </button>
              </div>
              <p className="text-[11px] text-amber-900">
                אפשר לשנות צוות; כל הטכנאים שנבחרו חייבים להיות פנויים במועד.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="date"
                  value={editForm.scheduled_date}
                  onChange={(e) =>
                    setEditForm({ ...editForm, scheduled_date: e.target.value })
                  }
                  className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                  required
                />
                <select
                  value={editForm.scheduled_time}
                  onChange={(e) =>
                    setEditForm({ ...editForm, scheduled_time: e.target.value })
                  }
                  className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                  required
                >
                  {hoursList.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
                <select
                  multiple
                  value={editForm.technician_ids}
                  aria-label="טכנאים או צוותים לביקור"
                  onChange={(e) =>
                    setEditForm({
                      ...editForm,
                      technician_ids: Array.from(
                        e.target.selectedOptions,
                        (option) => option.value,
                      ),
                    })
                  }
                  className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white min-h-20"
                >
                  {(technicians || []).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={editForm.address}
                  onChange={(e) =>
                    setEditForm({ ...editForm, address: e.target.value })
                  }
                  className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                  required
                />
                <input
                  type="text"
                  placeholder="הערות"
                  value={editForm.notes}
                  onChange={(e) =>
                    setEditForm({ ...editForm, notes: e.target.value })
                  }
                  className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
                />
                <button
                  type="submit"
                  className="bg-amber-700 hover:bg-amber-800 text-white text-xs font-medium rounded-lg px-4 py-2"
                >
                  עדכן ביקור
                </button>
              </div>
            </form>
          )}

          <div className="overflow-x-auto">
            <div className="min-w-[680px] border border-slate-200 rounded-xl overflow-hidden">
              <div
                className="grid bg-slate-50 border-b border-slate-200"
                style={{
                  gridTemplateColumns: `80px repeat(${visibleDays.length}, minmax(0, 1fr))`,
                }}
              >
                <div className="p-2.5 text-xs font-semibold text-slate-500 border-l border-slate-200 flex items-center justify-center">
                  שעה
                </div>
                {visibleDays.map((day) => (
                  <div
                    key={day.dateStr}
                    className={`p-2.5 text-center border-l last:border-l-0 border-slate-200 ${
                      day.isWorkingDay ? "bg-slate-50" : "bg-slate-100/80"
                    }`}
                  >
                    <div className="text-xs font-semibold text-slate-800">
                      יום {day.dayName}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {day.dayNum}/{day.monthNum} ({day.dateStr})
                    </div>
                  </div>
                ))}
              </div>

              {hoursList.map((timeSlot) => (
                <div
                  key={timeSlot}
                  className="grid border-b last:border-b-0 border-slate-200 min-h-[84px]"
                  style={{
                    gridTemplateColumns: `80px repeat(${visibleDays.length}, minmax(0, 1fr))`,
                  }}
                >
                  <div className="p-2 text-xs font-medium text-slate-600 border-l border-slate-200 bg-slate-50/60 flex items-start justify-center pt-2.5">
                    {timeSlot}
                  </div>

                  {visibleDays.map((day) => {
                    const cellAppts =
                      appointmentsMap.get(`${day.dateStr}__${timeSlot}`) || [];

                    return (
                      <div
                        key={`${day.dateStr}_${timeSlot}`}
                        className={`p-1.5 border-l last:border-l-0 border-slate-200 ${
                          !day.isWorkingDay ? "bg-slate-100/70" : "bg-white"
                        }`}
                      >
                        {cellAppts.length === 0 ? (
                          day.isWorkingDay ? (
                            <button
                              type="button"
                              onClick={() =>
                                openQuickBook(day.dateStr, timeSlot)
                              }
                              className="w-full h-full rounded-md border border-dashed border-slate-200 hover:border-sky-300 hover:bg-sky-50/40 flex items-center justify-center text-[11px] text-slate-400 hover:text-sky-700 transition"
                            >
                              + קביעה
                            </button>
                          ) : (
                            <div className="h-full flex items-center justify-center text-[11px] text-slate-400">
                              סגור
                            </div>
                          )
                        ) : (
                          <div className="space-y-1.5">
                            {cellAppts.map((appt) => (
                              <div
                                key={appt.id}
                                className={`rounded-lg p-2 border text-xs ${
                                  appt.status === "cancelled"
                                    ? "bg-rose-50 border-rose-200 text-rose-900 opacity-75"
                                    : appt.status === "completed"
                                      ? "bg-sky-50 border-sky-200 text-sky-950"
                                      : "bg-emerald-50 border-emerald-200 text-emerald-950"
                                }`}
                              >
                                <div className="flex items-center justify-between gap-1 font-semibold">
                                  <span className="truncate">
                                    {appt.full_name}
                                  </span>
                                  {typeof onAppointmentStatusChange ===
                                    "function" && (
                                    <select
                                      value={appt.status || "confirmed"}
                                      onChange={(e) =>
                                        onAppointmentStatusChange(
                                          appt.id,
                                          e.target.value,
                                        )
                                      }
                                      className="text-[11px] border border-slate-300 rounded px-1 py-0.5 bg-white text-slate-800"
                                    >
                                      {Object.entries(
                                        appointmentStatusLabels,
                                      ).map(([key, label]) => (
                                        <option key={key} value={key}>
                                          {label}
                                        </option>
                                      ))}
                                    </select>
                                  )}
                                </div>
                                <div className="text-[11px] font-medium text-slate-800 mt-0.5">
                                  {appt.city || "—"}{" "}
                                  {appt.urgency === "urgent" ? "• דחוף ⚡" : ""}
                                </div>
                                <div className="text-[11px] text-slate-700 mt-0.5 truncate">
                                  {appt.address}
                                </div>
                                {appt.technician_name && (
                                  <div className="text-[11px] text-sky-900 mt-0.5 truncate">
                                    {appt.technician_name}
                                  </div>
                                )}
                                <div className="flex items-center justify-between mt-1 pt-1 border-t border-black/5">
                                  <span className="text-[10px] text-slate-600">
                                    {appt.phone}
                                  </span>
                                  {typeof onAppointmentUpdate ===
                                    "function" && (
                                    <button
                                      type="button"
                                      onClick={() => openEditAppt(appt)}
                                      className="text-[10px] underline text-slate-700 hover:text-slate-950"
                                    >
                                      ערוך מועד
                                    </button>
                                  )}
                                </div>
                              </div>
                            ))}
                            {day.isWorkingDay && (
                              <button
                                type="button"
                                onClick={() =>
                                  openQuickBook(day.dateStr, timeSlot)
                                }
                                className="w-full rounded-md border border-dashed border-slate-200 hover:border-sky-300 hover:bg-sky-50/40 py-1 text-[10px] text-slate-500 hover:text-sky-700 transition"
                              >
                                + שיבוץ נוסף
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
