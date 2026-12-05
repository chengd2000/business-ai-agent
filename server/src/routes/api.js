import { Router } from "express";
import db from "../db/database.js";
import { evaluateAndSaveLead } from "../tools/leadFilter.js";
import {
  getAvailableSlots,
  bookAppointment,
  findAppointments,
  rescheduleAppointment,
  cancelAppointment,
} from "../tools/calendar.js";
import {
  logSystemEvent,
  sendTelegramMessage,
  notifyAppointmentEvent,
  notifyCallSummary,
} from "../tools/telegramNotifier.js";
import { generateSmartCallSummary } from "../tools/callSummarizer.js";
import { generateWithGemini } from "../tools/geminiClient.js";

const router = Router();
const pendingCancellations = new Map();
const PENDING_CANCELLATION_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_CANCELLATIONS = 1000;

function cleanupPendingCancellations(now = Date.now()) {
  for (const [key, pending] of pendingCancellations) {
    if (pending.expiresAt <= now) pendingCancellations.delete(key);
  }
}

function storePendingCancellation(conversationId, appointmentId) {
  const key = String(conversationId);
  cleanupPendingCancellations();
  pendingCancellations.delete(key);
  while (pendingCancellations.size >= MAX_PENDING_CANCELLATIONS) {
    const oldestKey = pendingCancellations.keys().next().value;
    if (oldestKey === undefined) break;
    pendingCancellations.delete(oldestKey);
  }
  pendingCancellations.set(key, {
    appointmentId,
    expiresAt: Date.now() + PENDING_CANCELLATION_TTL_MS,
  });
}

function parseJsonArray(value, fallback) {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function isExplicitCancellationConfirmation(message) {
  const normalized = String(message || "")
    .trim()
    .toLowerCase()
    .replace(/[.,!?״׳]/g, " ")
    .replace(/\s+/g, " ");
  return /^(כן|מאשר(?:ת)?|אני מאשר(?:ת)?|בטלו|תבטלו|תבטלי|אפשר לבטל|אשר ביטול|yes|confirm|i confirm)(?:\s|$)/.test(
    normalized,
  );
}

function isExplicitCancellationRejection(message) {
  const normalized = String(message || "")
    .trim()
    .toLowerCase()
    .replace(/[.,!?״׳]/g, " ")
    .replace(/\s+/g, " ");
  return /^(לא|אל תבטלו|אל תבטלי|לא לאשר|no|cancel that)(?:\s|$)/.test(
    normalized,
  );
}

function getAppointmentForChat(appointmentId, callerPhone, sessionLeadId) {
  const appointment = db
    .prepare(
      `SELECT a.*, l.full_name, l.phone, l.city,
              COALESCE((
                SELECT GROUP_CONCAT(t.name, ', ')
                FROM appointment_technicians at
                JOIN technicians t ON t.id = at.technician_id
                WHERE at.appointment_id = a.id
              ), '') AS technician_name
       FROM appointments a
       JOIN leads l ON l.id = a.lead_id
       WHERE a.id = ? AND a.status = 'confirmed'`,
    )
    .get(Number(appointmentId));
  if (!appointment) return null;

  if (sessionLeadId && Number(appointment.lead_id) === Number(sessionLeadId)) {
    return appointment;
  }

  const normalizePhone = (value) => String(value || "").replace(/\D/g, "");
  const suppliedPhone = normalizePhone(callerPhone);
  if (
    suppliedPhone.length >= 7 &&
    suppliedPhone === normalizePhone(appointment.phone)
  ) {
    return appointment;
  }
  return null;
}

function csvEscape(value) {
  const str = value === null || value === undefined ? "" : String(value);
  const safe = /^[=+\-@]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

// שליפת מדדים כלליים לדשבורד
router.get("/stats", (req, res) => {
  const totalCalls = db
    .prepare("SELECT COUNT(*) AS count FROM calls")
    .get().count;
  const bookedCount = db
    .prepare(
      "SELECT COUNT(*) AS count FROM appointments WHERE status = 'confirmed'",
    )
    .get().count;
  const disqualifiedCount = db
    .prepare(
      "SELECT COUNT(*) AS count FROM leads WHERE status = 'disqualified'",
    )
    .get().count;
  const qualifiedCount = db
    .prepare(
      "SELECT COUNT(*) AS count FROM leads WHERE status IN ('qualified', 'booked')",
    )
    .get().count;

  res.json({
    totalCalls,
    bookedCount,
    disqualifiedCount,
    qualifiedCount,
  });
});

// מדדים עסקיים מתקדמים
router.get("/analytics", (req, res) => {
  const totalCalls = Number(
    db.prepare("SELECT COUNT(*) AS count FROM calls").get().count || 0,
  );
  const confirmedAppts = Number(
    db
      .prepare(
        "SELECT COUNT(*) AS count FROM appointments WHERE status = 'confirmed'",
      )
      .get().count || 0,
  );
  const completedAppts = Number(
    db
      .prepare(
        "SELECT COUNT(*) AS count FROM appointments WHERE status = 'completed'",
      )
      .get().count || 0,
  );
  const totalLeads = Number(
    db.prepare("SELECT COUNT(*) AS count FROM leads").get().count || 0,
  );
  const urgentLeads = Number(
    db
      .prepare("SELECT COUNT(*) AS count FROM leads WHERE urgency = 'urgent'")
      .get().count || 0,
  );

  const conversionRate =
    totalCalls > 0
      ? Number(
          (((confirmedAppts + completedAppts) / totalCalls) * 100).toFixed(1),
        )
      : 0;

  const rejectionReasons = db
    .prepare(
      `
    SELECT COALESCE(disqualification_reason, 'סיבה לא מפורטת') AS reason,
           COUNT(*) AS count
    FROM leads
    WHERE status = 'disqualified'
    GROUP BY reason
    ORDER BY count DESC
  `,
    )
    .all();

  const loadByDayAndTime = db
    .prepare(
      `
    SELECT scheduled_date, scheduled_time, COUNT(*) AS count
    FROM appointments
    WHERE status != 'cancelled'
    GROUP BY scheduled_date, scheduled_time
    ORDER BY scheduled_date ASC, scheduled_time ASC
  `,
    )
    .all();

  const outcomeBreakdown = db
    .prepare(
      `
    SELECT outcome, COUNT(*) AS count
    FROM calls
    GROUP BY outcome
    ORDER BY count DESC
  `,
    )
    .all();

  res.json({
    totalCalls,
    totalLeads,
    confirmedAppts,
    completedAppts,
    urgentLeads,
    conversionRate,
    rejectionReasons,
    loadByDayAndTime,
    outcomeBreakdown,
  });
});

// לוג ניטור תקינות ואירועי מערכת
router.get("/system-logs", (req, res) => {
  const rows = db
    .prepare("SELECT * FROM system_logs ORDER BY id DESC LIMIT 100")
    .all();
  res.json(rows);
});

// שליפת טכנאים פעילים
router.get("/technicians", (req, res) => {
  const rows = db
    .prepare("SELECT * FROM technicians WHERE active = 1 ORDER BY id ASC")
    .all();
  res.json(rows);
});

// שליפת שיחות
router.get("/calls", (req, res) => {
  const rows = db
    .prepare(
      `
    SELECT c.*, l.full_name, l.city, l.service_type, l.status AS lead_status
    FROM calls c
    LEFT JOIN leads l ON c.lead_id = l.id
    ORDER BY c.id DESC
  `,
    )
    .all();

  const formatted = rows.map((row) => {
    let parsedTranscript = [];
    try {
      parsedTranscript = JSON.parse(row.transcript || "[]");
    } catch (error) {
      parsedTranscript = [];
    }
    return {
      id: row.id,
      lead_id: row.lead_id,
      caller_phone: row.caller_phone,
      duration_seconds: row.duration_seconds,
      transcript: parsedTranscript,
      summary: row.summary,
      outcome: row.outcome,
      created_at: row.created_at,
      full_name: row.full_name,
      city: row.city,
      service_type: row.service_type,
      lead_status: row.lead_status,
    };
  });

  res.json(formatted);
});

// שליחת סיכום שיחה קיימת לטלגרם
router.post("/calls/:id/send-telegram", async (req, res) => {
  const callRow = db
    .prepare(
      `
    SELECT c.*, l.full_name, l.city, l.service_type
    FROM calls c
    LEFT JOIN leads l ON c.lead_id = l.id
    WHERE c.id = ?
  `,
    )
    .get(req.params.id);

  if (!callRow) {
    return res.status(404).json({ error: "שיחה לא נמצאה" });
  }

  const tgResult = await notifyCallSummary(
    {
      fullName: callRow.full_name,
      callerPhone: callRow.caller_phone,
      durationSeconds: callRow.duration_seconds,
      outcome: callRow.outcome,
      summary: callRow.summary,
    },
    { force: true },
  );

  if (!tgResult.sent) {
    return res.status(400).json({
      success: false,
      error: tgResult.reason || tgResult.error || "שליחה לטלגרם נכשלה",
    });
  }

  res.json({ success: true, telegram: tgResult });
});

// שליחת הודעה חופשית / אישור לטלגרם
router.post("/telegram/send", async (req, res) => {
  const { text, force = true } = req.body;
  if (!text || !String(text).trim()) {
    return res.status(400).json({ error: "חסר טקסט לשליחה" });
  }
  const result = await sendTelegramMessage(String(text).trim(), { force });
  if (!result.sent) {
    return res.status(400).json({
      success: false,
      error: result.reason || result.error || "שליחה לטלגרם נכשלה",
    });
  }
  res.json({ success: true, telegram: result });
});

// שליפת לידים
router.get("/leads", (req, res) => {
  const rows = db.prepare("SELECT * FROM leads ORDER BY id DESC").all();
  res.json(rows);
});

// עדכון ידני של סטטוס ליד ומעקב חוזר מהדשבורד
router.patch("/leads/:id", (req, res) => {
  const { status, urgency, followup_date, followup_notes } = req.body;
  const existing = db
    .prepare("SELECT * FROM leads WHERE id = ?")
    .get(req.params.id);

  if (!existing) {
    return res.status(404).json({ error: "ליד לא נמצא" });
  }

  const allowedStatuses = ["new", "qualified", "disqualified", "booked"];
  const nextStatus = status !== undefined ? status : existing.status;
  if (!allowedStatuses.includes(nextStatus)) {
    return res.status(400).json({ error: "סטטוס לא תקין" });
  }

  const allowedUrgencies = ["normal", "urgent"];
  const nextUrgency =
    urgency !== undefined && allowedUrgencies.includes(urgency)
      ? urgency
      : existing.urgency || "normal";

  const nextFollowupDate =
    followup_date !== undefined
      ? followup_date || null
      : existing.followup_date;
  const nextFollowupNotes =
    followup_notes !== undefined
      ? followup_notes || null
      : existing.followup_notes;

  db.prepare(
    `
    UPDATE leads
    SET status = ?,
        urgency = ?,
        followup_date = ?,
        followup_notes = ?
    WHERE id = ?
  `,
  ).run(
    nextStatus,
    nextUrgency,
    nextFollowupDate,
    nextFollowupNotes,
    req.params.id,
  );

  res.json({ success: true });
});

// שליפת פגישות שנקבעו
router.get("/appointments", (req, res) => {
  const rows = db
    .prepare(
      `
    SELECT a.*, l.full_name, l.phone, l.city, l.service_type,
           COALESCE((
             SELECT GROUP_CONCAT(t2.name, ', ')
             FROM appointment_technicians at
             JOIN technicians t2 ON t2.id = at.technician_id
             WHERE at.appointment_id = a.id
           ), t.name) AS technician_name,
           COALESCE((
             SELECT GROUP_CONCAT(at.technician_id, ',')
             FROM appointment_technicians at
             WHERE at.appointment_id = a.id
           ), CAST(a.technician_id AS TEXT)) AS technician_ids
    FROM appointments a
    JOIN leads l ON a.lead_id = l.id
    LEFT JOIN technicians t ON a.technician_id = t.id
    ORDER BY a.scheduled_date ASC, a.scheduled_time ASC
  `,
    )
    .all();
  res.json(rows);
});

// יצירת ביקור חדש ידנית (מהיומן)
router.post("/appointments", async (req, res) => {
  const {
    lead_id,
    full_name,
    phone,
    city,
    service_type,
    technician_id,
    technician_ids,
    scheduled_date,
    scheduled_time,
    address,
    urgency,
    technical_details,
    notes,
  } = req.body;

  if (!scheduled_date || !scheduled_time || !address) {
    return res
      .status(400)
      .json({ error: "חסרים תאריך, שעה או כתובת לקביעת ביקור" });
  }

  let resolvedLeadId =
    lead_id !== undefined && lead_id !== null && String(lead_id).trim() !== ""
      ? Number(lead_id)
      : null;
  if (
    resolvedLeadId !== null &&
    (!Number.isInteger(resolvedLeadId) || resolvedLeadId <= 0)
  ) {
    return res.status(400).json({ error: "מזהה הליד אינו תקין" });
  }
  let leadRecord = resolvedLeadId
    ? db.prepare("SELECT * FROM leads WHERE id = ?").get(resolvedLeadId)
    : null;

  if (resolvedLeadId && !leadRecord) {
    return res.status(404).json({ error: "ליד לא נמצא" });
  }

  if (leadRecord && leadRecord.status === "disqualified") {
    return res.status(409).json({
      error: "הליד סונן לפי כללי השירות ולא ניתן לקבוע עבורו ביקור",
      leadId: resolvedLeadId,
    });
  }

  const requestedTechnicianIds = Array.isArray(technician_ids)
    ? technician_ids.map(Number)
    : null;
  const availability = getAvailableSlots(
    scheduled_date,
    technician_id ? Number(technician_id) : null,
    leadRecord?.city || city || "חולון",
    null,
    requestedTechnicianIds,
  );
  if (!availability.slots.includes(scheduled_time)) {
    return res.status(409).json({
      error: `השעה ${scheduled_time} בתאריך ${scheduled_date} אינה פנויה (${availability.reason || "תפוס / חסום"}).`,
    });
  }

  if (!leadRecord) {
    const leadRes = evaluateAndSaveLead({
      fullName: full_name || "לקוח מתואם ידנית",
      phone: phone || "לא צוין",
      city: city || "חולון",
      serviceType: service_type || "שירות מיזוג אוויר",
      urgency: urgency || "normal",
      isSparePartsOnly: false,
    });
    resolvedLeadId = leadRes.leadId;
    leadRecord = db
      .prepare("SELECT * FROM leads WHERE id = ?")
      .get(resolvedLeadId);
    if (!leadRes.qualified) {
      return res.status(409).json({
        error: "הליד סונן לפי כללי השירות ולא ניתן לקבוע עבורו ביקור",
        leadId: resolvedLeadId,
      });
    }
  }

  if (leadRecord.status === "disqualified") {
    return res.status(409).json({
      error: "הליד סונן לפי כללי השירות ולא ניתן לקבוע עבורו ביקור",
      leadId: resolvedLeadId,
    });
  }

  const booking = bookAppointment({
    leadId: resolvedLeadId,
    technicianId: technician_id ? Number(technician_id) : null,
    technicianIds: requestedTechnicianIds,
    dateStr: scheduled_date,
    timeStr: scheduled_time,
    address,
    urgency: urgency || leadRecord?.urgency || "normal",
    technicalDetails: technical_details || "",
    notes: notes || "",
  });

  if (!booking.success) {
    return res.status(409).json({ error: booking.error });
  }

  await notifyAppointmentEvent("created", {
    fullName: leadRecord?.full_name || full_name,
    phone: leadRecord?.phone || phone,
    city: leadRecord?.city || city,
    date: scheduled_date,
    time: scheduled_time,
    address,
    technicianName: booking.technicianName,
    technicianNames: booking.technicianNames,
    urgency: booking.urgency,
    technicalDetails: booking.technicalDetails,
    notes,
  });

  res.status(201).json({ success: true, appointment: booking });
});

// עדכון ביקור ביומן (מועד, טכנאי, כתובת, הערות או סטטוס: מאושר / הושלם / בוטל)
router.patch("/appointments/:id", async (req, res) => {
  const {
    status,
    scheduled_date,
    scheduled_time,
    technician_id,
    technician_ids,
    address,
    notes,
    urgency,
    technical_details,
  } = req.body;

  const appointment = db
    .prepare(
      `
    SELECT a.*, l.full_name, l.phone, l.city,
           COALESCE((
             SELECT GROUP_CONCAT(at.technician_id, ',')
             FROM appointment_technicians at
             WHERE at.appointment_id = a.id
           ), CAST(a.technician_id AS TEXT)) AS technician_ids,
           COALESCE((
             SELECT GROUP_CONCAT(t2.name, ', ')
             FROM appointment_technicians at
             JOIN technicians t2 ON t2.id = at.technician_id
             WHERE at.appointment_id = a.id
           ), t.name) AS technician_name
    FROM appointments a
    LEFT JOIN leads l ON a.lead_id = l.id
    LEFT JOIN technicians t ON t.id = a.technician_id
    WHERE a.id = ?
  `,
    )
    .get(req.params.id);

  if (!appointment) {
    return res.status(404).json({ error: "ביקור לא נמצא" });
  }
  if (appointment.status === "cancelled") {
    return res.status(409).json({ error: "הביקור כבר בוטל ולא ניתן לשנותו" });
  }

  const allowedStatuses = ["confirmed", "completed", "cancelled"];
  if (status !== undefined && !allowedStatuses.includes(status)) {
    return res.status(400).json({ error: "סטטוס ביקור לא תקין" });
  }

  const dateChanged =
    scheduled_date && scheduled_date !== appointment.scheduled_date;
  const timeChanged =
    scheduled_time && scheduled_time !== appointment.scheduled_time;
  const techChanged =
    technician_id !== undefined &&
    Number(technician_id || 0) !== Number(appointment.technician_id || 0);
  const teamChanged =
    Array.isArray(technician_ids) &&
    technician_ids.map(Number).sort().join(",") !==
      String(appointment.technician_ids || "")
        .split(",")
        .filter(Boolean)
        .map(Number)
        .sort()
        .join(",");

  if (dateChanged || timeChanged || techChanged || teamChanged) {
    const resched = rescheduleAppointment({
      appointmentId: appointment.id,
      newDateStr: scheduled_date || appointment.scheduled_date,
      newTimeStr: scheduled_time || appointment.scheduled_time,
      technicianId:
        technician_ids !== undefined
          ? null
          : technician_id !== undefined
            ? Number(technician_id)
            : appointment.technician_id,
      technicianIds: Array.isArray(technician_ids)
        ? technician_ids.map(Number)
        : null,
      notes: notes !== undefined ? notes : appointment.notes,
    });

    if (!resched.success) {
      return res.status(409).json({ error: resched.error });
    }

    await notifyAppointmentEvent("rescheduled", {
      fullName: appointment.full_name,
      phone: appointment.phone,
      city: appointment.city,
      date: resched.date,
      time: resched.time,
      address: address || appointment.address,
      technicianName: resched.technicianName,
      technicianNames: resched.technicianNames,
      urgency: urgency || appointment.urgency,
      technicalDetails:
        technical_details !== undefined
          ? technical_details
          : appointment.technical_details,
      notes: notes !== undefined ? notes : appointment.notes,
    });
  }

  if (status !== undefined) {
    if (status === "cancelled") {
      const cancellation = cancelAppointment({ appointmentId: appointment.id });
      if (!cancellation.success) {
        return res.status(409).json({ error: cancellation.error });
      }
      await notifyAppointmentEvent("cancelled", {
        fullName: appointment.full_name,
        phone: appointment.phone,
        city: appointment.city,
        date: scheduled_date || appointment.scheduled_date,
        time: scheduled_time || appointment.scheduled_time,
        address: address || appointment.address,
        notes: notes !== undefined ? notes : appointment.notes,
      });
    } else {
      db.prepare(
        `
        UPDATE appointments
        SET status = ?,
            address = COALESCE(?, address),
            notes = COALESCE(?, notes),
            urgency = COALESCE(?, urgency),
            technical_details = COALESCE(?, technical_details),
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
      ).run(
        status,
        address !== undefined ? address : null,
        notes !== undefined ? notes : null,
        urgency !== undefined ? urgency : null,
        technical_details !== undefined ? technical_details : null,
        appointment.id,
      );
    }
  } else if (!dateChanged && !timeChanged && !techChanged) {
    db.prepare(
      `
      UPDATE appointments
      SET address = COALESCE(?, address),
          notes = COALESCE(?, notes),
          urgency = COALESCE(?, urgency),
          technical_details = COALESCE(?, technical_details),
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `,
    ).run(
      address !== undefined ? address : null,
      notes !== undefined ? notes : null,
      urgency !== undefined ? urgency : null,
      technical_details !== undefined ? technical_details : null,
      appointment.id,
    );
  }

  res.json({ success: true });
});

// ייצוא לידים ל-CSV
router.get("/export/leads.csv", (req, res) => {
  const rows = db.prepare("SELECT * FROM leads ORDER BY id DESC").all();
  const headers = [
    "id",
    "full_name",
    "phone",
    "city",
    "service_type",
    "urgency",
    "status",
    "disqualification_reason",
    "followup_date",
    "followup_notes",
    "created_at",
  ];
  const lines = [
    headers.map(csvEscape).join(","),
    ...rows.map((r) => headers.map((h) => csvEscape(r[h])).join(",")),
  ];
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="leads.csv"');
  res.send("\uFEFF" + lines.join("\n"));
});

// ייצוא ביקורים ל-CSV
router.get("/export/appointments.csv", (req, res) => {
  const rows = db
    .prepare(
      `
    SELECT a.*, l.full_name, l.phone, l.city, l.service_type,
           COALESCE((
             SELECT GROUP_CONCAT(t2.name, ', ')
             FROM appointment_technicians at
             JOIN technicians t2 ON t2.id = at.technician_id
             WHERE at.appointment_id = a.id
           ), t.name) AS technician_name
    FROM appointments a
    JOIN leads l ON a.lead_id = l.id
    LEFT JOIN technicians t ON a.technician_id = t.id
    ORDER BY a.scheduled_date ASC, a.scheduled_time ASC
  `,
    )
    .all();
  const headers = [
    "id",
    "scheduled_date",
    "scheduled_time",
    "status",
    "urgency",
    "full_name",
    "phone",
    "city",
    "address",
    "service_type",
    "technician_name",
    "technical_details",
    "notes",
  ];
  const lines = [
    headers.map(csvEscape).join(","),
    ...rows.map((r) => headers.map((h) => csvEscape(r[h])).join(",")),
  ];
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader(
    "Content-Disposition",
    'attachment; filename="appointments.csv"',
  );
  res.send("\uFEFF" + lines.join("\n"));
});

// שליפת ועדכון הגדרות העסק והסוכן
router.get("/config", (req, res) => {
  const config = db.prepare("SELECT * FROM business_config WHERE id = 1").get();
  const technicians = db
    .prepare("SELECT * FROM technicians WHERE active = 1 ORDER BY id ASC")
    .all();

  const serviceCities = parseJsonArray(config.service_cities, []);
  const workingDays = parseJsonArray(config.working_days, [0, 1, 2, 3, 4]);
  const closedDates = parseJsonArray(config.closed_dates, []);
  const urgentKeywords = parseJsonArray(config.urgent_keywords, []);

  res.json({
    id: config.id,
    business_name: config.business_name,
    agent_name: config.agent_name,
    service_cities: serviceCities,
    working_days: workingDays,
    work_start_hour: config.work_start_hour,
    work_end_hour: config.work_end_hour,
    slot_duration_minutes: config.slot_duration_minutes,
    qualification_notes: config.qualification_notes,
    travel_buffer_hours: Number(config.travel_buffer_hours || 0),
    closed_dates: closedDates,
    urgent_keywords: urgentKeywords,
    telegram_auto_notify: Boolean(config.telegram_auto_notify),
    technicians,
  });
});

router.put("/config", (req, res) => {
  const {
    business_name,
    agent_name,
    service_cities,
    working_days,
    work_start_hour,
    work_end_hour,
    slot_duration_minutes,
    qualification_notes,
    travel_buffer_hours,
    closed_dates,
    urgent_keywords,
    telegram_auto_notify,
    technicians,
  } =
    req.body && typeof req.body === "object" && !Array.isArray(req.body)
      ? req.body
      : {};

  const businessName = String(business_name || "").trim();
  const agentName = String(agent_name || "").trim();
  const parseHour = (value) => {
    if (typeof value === "number") return value;
    if (typeof value !== "string" || !value.trim()) return Number.NaN;
    return Number(value);
  };
  const startHour = parseHour(work_start_hour);
  const endHour = parseHour(work_end_hour);

  if (!businessName || !agentName) {
    return res.status(400).json({
      error: "שם העסק ושם הסוכן חייבים להכיל ערך.",
    });
  }
  if (
    !Number.isFinite(startHour) ||
    !Number.isFinite(endHour) ||
    startHour < 0 ||
    endHour > 24 ||
    startHour >= endHour
  ) {
    return res.status(400).json({
      error: "שעות העבודה חייבות להיות מספרים בין 0 ל-24, ושעת ההתחלה לפני שעת הסיום.",
    });
  }

  const citiesArray = Array.isArray(service_cities)
    ? service_cities
    : String(service_cities || "")
        .split(",")
        .map((c) => c.trim())
        .filter((c) => c.length > 0);

  const closedDatesArray = Array.isArray(closed_dates)
    ? closed_dates
    : String(closed_dates || "")
        .split(",")
        .map((d) => d.trim())
        .filter((d) => d.length > 0);

  const urgentKeywordsArray = Array.isArray(urgent_keywords)
    ? urgent_keywords
    : String(urgent_keywords || "")
        .split(",")
        .map((k) => k.trim())
        .filter((k) => k.length > 0);

  db.prepare(
    `
    UPDATE business_config
    SET business_name = ?,
        agent_name = ?,
        service_cities = ?,
        working_days = ?,
        work_start_hour = ?,
        work_end_hour = ?,
        slot_duration_minutes = ?,
        qualification_notes = ?,
        travel_buffer_hours = ?,
        closed_dates = ?,
        urgent_keywords = ?,
        telegram_auto_notify = ?
    WHERE id = 1
  `,
  ).run(
    businessName,
    agentName,
    JSON.stringify(citiesArray),
    JSON.stringify(working_days || [0, 1, 2, 3, 4]),
    startHour,
    endHour,
    Number(slot_duration_minutes || 60),
    qualification_notes || "",
    Number(travel_buffer_hours || 0),
    JSON.stringify(closedDatesArray),
    JSON.stringify(urgentKeywordsArray),
    telegram_auto_notify === false || telegram_auto_notify === 0 ? 0 : 1,
  );

  if (Array.isArray(technicians)) {
    for (const tech of technicians) {
      if (!tech || !String(tech.name || "").trim()) continue;
      if (tech.id) {
        db.prepare(
          `
          UPDATE technicians
          SET name = ?, specialty = ?, zone_group = ?, active = ?
          WHERE id = ?
        `,
        ).run(
          String(tech.name).trim(),
          String(tech.specialty || "כללי").trim(),
          String(tech.zone_group || "מרכז ושפלה").trim(),
          tech.active === false || tech.active === 0 ? 0 : 1,
          Number(tech.id),
        );
      } else {
        db.prepare(
          `
          INSERT INTO technicians (name, specialty, zone_group, active)
          VALUES (?, ?, ?, 1)
        `,
        ).run(
          String(tech.name).trim(),
          String(tech.specialty || "כללי").trim(),
          String(tech.zone_group || "מרכז ושפלה").trim(),
        );
      }
    }
  }

  res.json({ success: true });
});

// נקודת קצה להרצת תור שיחה עם הסוכן עם Function Calling מתקדם + Retry + Fallback מסודר
router.post("/chat-turn", async (req, res) => {
  try {
    const { message, history, callerPhone, sessionLeadId, conversationId } =
      req.body &&
      typeof req.body === "object" &&
      !Array.isArray(req.body)
        ? req.body
        : {};
    if (typeof message !== "string" || !message.trim()) {
      return res.status(400).json({ error: "יש לשלוח הודעה שאינה ריקה." });
    }
    if (history !== undefined && !Array.isArray(history)) {
      return res.status(400).json({ error: "היסטוריית השיחה חייבת להיות מערך." });
    }
    const apiKey = process.env.GEMINI_API_KEY;

    cleanupPendingCancellations();

    const pendingCancellation = conversationId
      ? pendingCancellations.get(String(conversationId))
      : null;
    if (pendingCancellation && isExplicitCancellationConfirmation(message)) {
      const appointment = getAppointmentForChat(
        pendingCancellation.appointmentId,
        callerPhone,
        sessionLeadId,
      );
      pendingCancellations.delete(String(conversationId));
      if (!appointment) {
        return res.status(409).json({
          error: "לא ניתן לאמת את הביקור או שהוא כבר אינו פעיל",
        });
      }

      const cancellation = cancelAppointment({
        appointmentId: appointment.id,
      });
      if (!cancellation.success) {
        return res.status(409).json({ error: cancellation.error });
      }

      await notifyAppointmentEvent("cancelled", {
        fullName: appointment.full_name,
        phone: appointment.phone,
        city: appointment.city,
        date: appointment.scheduled_date,
        time: appointment.scheduled_time,
        address: appointment.address,
        technicianName: appointment.technician_name,
      });

      const reply = `הביקור בתאריך ${appointment.scheduled_date} בשעה ${appointment.scheduled_time} בוטל.`;
      const updatedHistory = [
        ...(Array.isArray(history) ? history : []),
        { role: "user", parts: [{ text: message }] },
        { role: "model", parts: [{ text: reply }] },
      ];
      return res.json({
        reply,
        history: updatedHistory,
        leadId: sessionLeadId || appointment.lead_id,
        toolEvents: [{ tool: "cancel_appointment", result: cancellation }],
        fallbackUsed: false,
      });
    }
    if (pendingCancellation && isExplicitCancellationRejection(message)) {
      pendingCancellations.delete(String(conversationId));
    }

    if (!apiKey) {
      logSystemEvent("error", "chat-turn", "חסר מפתח GEMINI_API_KEY");
      return res
        .status(500)
        .json({ error: "חסר מפתח GEMINI_API_KEY בקובץ .env" });
    }

    const config = db
      .prepare("SELECT * FROM business_config WHERE id = 1")
      .get();
    const allowedCities = parseJsonArray(config.service_cities, []);
    const technicians = db
      .prepare("SELECT * FROM technicians WHERE active = 1 ORDER BY id ASC")
      .all();

    const todayStr = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jerusalem",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());

    const activeCallerPhone = callerPhone || "לא צוין";
    const techSummary = technicians
      .map((t) => `${t.name} (התמחות: ${t.specialty}, אזור: ${t.zone_group})`)
      .join(" | ");

    const systemInstruction = `
את ${config.agent_name}, נציגת מענה טלפוני עסקי עבור "${config.business_name}".
התאריך של היום הוא: ${todayStr} (פורמט YYYY-MM-DD). חשבי תאריכים יחסיים כמו "היום", "מחר" או ימי השבוע ביחס לתאריך הזה מבלי לשאול את הלקוח איזו שנה או מה התאריך המדויק של מחר.
דברי בעברית קצרה, ברורה, טבעית ואדיבה, כאילו בשיחה טלפונית.
הנחיות עסקיות:
- ערים באזור השירות: ${allowedCities.join(", ")}.
- שעות פעילות: ${config.work_start_hour}:00 עד ${config.work_end_hour}:00.
- טכנאים זמינים במערכת: ${techSummary || "טכנאי שטח כללי"}.
- ${config.qualification_notes}
- מספר הטלפון שממנו נרשמה הפנייה הוא: ${activeCallerPhone}. צייני ללקוח שתשתמשי במספר הזה כברירת מחדל לרישום הפנייה, אלא אם יבקש למסור מספר טלפון אחר.
- כשלקוח מוסר פרטים (שם, טלפון, עיר, סוג שירות), השתמשי בכלי qualify_lead כדי לבדוק התאמה ולשמור את הליד (אם לא ציין מספר אחר, העבירי את ${activeCallerPhone}).
- אם מדובר בתקלה, שאלי שאלה ממוקדת אחת (למשל: האם המזגן לא מקרר, נוזל או מקפיץ חשמל). אם מדובר בהתקנה, שאלי שאלה ממוקדת אחת (למשל: מה כוח הסוס המשוער ומה הקומה/גישה למדחס), ורשמי זאת בשדה technicalDetails.
- כשלקוח רלוונטי רוצה לקבוע ביקור, בדקי שעות פנויות עם get_available_slots ואז קבעי עם book_appointment (רק אחרי שיש שם, עיר/כתובת, תאריך ושעה).
- אם הלקוח שואל על ביקור קיים, מבקש להזיז/לדחות/להקדים שעה או לבטל תור: השתמשי ב-find_appointments לאיתור הביקור, ובצעי reschedule_appointment או cancel_appointment. לפני ביטול סופי — ודאי שיש אישור ברור מהלקוח אם לא אישר עדיין.
- לביטול, בקשי אישור מפורש בהודעה נפרדת ואל תאמרי שהביקור בוטל לפני שהלקוח אישר ואישור הביטול התקבל מהמערכת.
- אם לקוח מתלבט בין שתי שעות או עונה תשובה חלקית, סכמי בקצרה את מה שכבר סוכם ושאלי שאלה אחת ברורה לסגירה.
- אם הלקוח מחוץ לאזור השירות או לא רלוונטי, הסבירי בנימוס ואל תקבעי פגישה.
מזהה ליד נוכחי בשיחה (אם קיים): ${sessionLeadId || "טרם נוצר"}.
`;

    const tools = [
      {
        functionDeclarations: [
          {
            name: "qualify_lead",
            description:
              "בודק אם הלקוח מתאים לפי עיר וסוג שירות ושומר אותו כליד במערכת",
            parameters: {
              type: "OBJECT",
              properties: {
                fullName: { type: "STRING", description: "שם מלא של הלקוח" },
                phone: { type: "STRING", description: "מספר טלפון של הלקוח" },
                city: {
                  type: "STRING",
                  description: "עיר המגורים או מקום הביקור",
                },
                serviceType: {
                  type: "STRING",
                  description: "סוג השירות המבוקש",
                },
                urgency: {
                  type: "STRING",
                  description: "דחיפות: normal או urgent",
                },
                followupDate: {
                  type: "STRING",
                  description: "תאריך מעקב חוזר בפורמט YYYY-MM-DD אם רלוונטי",
                },
                followupNotes: {
                  type: "STRING",
                  description: "הערות למעקב חוזר",
                },
                isSparePartsOnly: {
                  type: "BOOLEAN",
                  description: "האם מבקש חלקי חילוף/שלט בלבד",
                },
              },
              required: ["city", "serviceType"],
            },
          },
          {
            name: "get_available_slots",
            description:
              "מחזיר שעות פנויות לביקור בתאריך נתון בפורמט YYYY-MM-DD",
            parameters: {
              type: "OBJECT",
              properties: {
                dateStr: {
                  type: "STRING",
                  description: "תאריך בפורמט YYYY-MM-DD",
                },
                city: {
                  type: "STRING",
                  description: "עיר הביקור לצורך בדיקת התאמה לאזור וטכנאי",
                },
              },
              required: ["dateStr"],
            },
          },
          {
            name: "book_appointment",
            description: "קובע ביקור ביומן עבור ליד קיים עם שיוך טכנאי",
            parameters: {
              type: "OBJECT",
              properties: {
                leadId: { type: "INTEGER", description: "מזהה הליד" },
                dateStr: {
                  type: "STRING",
                  description: "תאריך בפורמט YYYY-MM-DD",
                },
                timeStr: { type: "STRING", description: "שעה בפורמט HH:00" },
                address: { type: "STRING", description: "כתובת מלאה לביקור" },
                urgency: {
                  type: "STRING",
                  description: "דחיפות: normal או urgent",
                },
                technicalDetails: {
                  type: "STRING",
                  description:
                    "פרטים טכניים מותאמים (למשל כוח סוס/קומה/גישה בהתקנה או סוג תקלה בתקלה)",
                },
                notes: { type: "STRING", description: "הערות נוספות" },
              },
              required: ["leadId", "dateStr", "timeStr", "address"],
            },
          },
          {
            name: "find_appointments",
            description:
              "מאתר ביקורים קיימים לפי מזהה ליד, מספר טלפון או שם מלא",
            parameters: {
              type: "OBJECT",
              properties: {
                leadId: { type: "INTEGER", description: "מזהה הליד" },
                phone: { type: "STRING", description: "מספר טלפון של הלקוח" },
                fullName: { type: "STRING", description: "שם מלא של הלקוח" },
              },
            },
          },
          {
            name: "reschedule_appointment",
            description:
              "משנה תאריך או שעה של ביקור קיים ומשחרר את השעה הישנה אוטומטית",
            parameters: {
              type: "OBJECT",
              properties: {
                appointmentId: {
                  type: "INTEGER",
                  description: "מזהה הביקור לעדכון",
                },
                newDateStr: {
                  type: "STRING",
                  description: "תאריך חדש בפורמט YYYY-MM-DD",
                },
                newTimeStr: {
                  type: "STRING",
                  description: "שעה חדשה בפורמט HH:00",
                },
                notes: { type: "STRING", description: "הערות עדכון" },
              },
              required: ["appointmentId", "newDateStr", "newTimeStr"],
            },
          },
          {
            name: "cancel_appointment",
            description: "מבטל ביקור קיים ביומן ומעדכן את הליד בהתאם",
            parameters: {
              type: "OBJECT",
              properties: {
                appointmentId: {
                  type: "INTEGER",
                  description: "מזהה הביקור לביטול",
                },
                reason: { type: "STRING", description: "סיבת הביטול" },
              },
              required: ["appointmentId"],
            },
          },
        ],
      },
    ];

    const contents = Array.isArray(history) ? [...history] : [];
    contents.push({
      role: "user",
      parts: [{ text: message }],
    });

    let activeLeadId = sessionLeadId || null;
    let finalText = "";
    let fallbackUsed = false;
    const toolEvents = [];

    // לולאת Function Calling (עד 5 סבבים למקרה של כמה קריאות כלים ברצף)
    for (let step = 0; step < 5; step++) {
      const geminiRes = await generateWithGemini({
        apiKey,
        requestBody: {
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents,
          tools,
        },
        source: "chat-turn",
      });

      if (!geminiRes.ok) {
        if (geminiRes.networkError || geminiRes.retryable) {
          logSystemEvent(
            "warn",
            "chat-turn",
            "עומס או שגיאת רשת מול Gemini אחרי ניסיונות חוזרים — הופעל מנגנון גיבוי",
            { error: geminiRes.errorMessage },
          );
          fallbackUsed = true;
          finalText =
            "סליחה, יש כרגע עיכוב קצר מול שירות החיבור החכם. תוכלי לחזור על הבקשה או לנסות שוב בעוד רגע? הפרטים שנאמרו בשיחה נשמרו.";
          break;
        }

        console.error("Gemini API error:", geminiRes.errorMessage);
        logSystemEvent("error", "chat-turn", "שגיאה בתקשורת מול שירות Gemini", {
          error: geminiRes.errorMessage,
        });
        return res.status(502).json({
          error: "שגיאה בתקשורת מול שירות Gemini",
          details: geminiRes.errorMessage,
        });
      }

      const data = geminiRes.data;
      const candidate = data.candidates && data.candidates[0];
      if (!candidate || !Array.isArray(candidate.content?.parts)) {
        fallbackUsed = true;
        finalText = "מצטערת, הייתה תקלה זמנית. אפשר לנסות שוב?";
        break;
      }

      const parts = candidate.content.parts;
      contents.push({ role: "model", parts });

      const functionCallPart = parts.find((p) => p.functionCall);
      if (!functionCallPart) {
        finalText = parts
          .map((p) => p.text || "")
          .join("")
          .trim();
        break;
      }

      const call = functionCallPart.functionCall;
      let toolResult = {};

      if (call.name === "qualify_lead") {
        toolResult = evaluateAndSaveLead({
          ...call.args,
          phone: call.args.phone || callerPhone || "לא צוין",
        });
        activeLeadId = toolResult.leadId;
        toolEvents.push({ tool: call.name, result: toolResult });
      } else if (call.name === "get_available_slots") {
        const leadObj = activeLeadId
          ? db.prepare("SELECT city FROM leads WHERE id = ?").get(activeLeadId)
          : null;
        toolResult = getAvailableSlots(
          call.args.dateStr,
          null,
          call.args.city || (leadObj && leadObj.city) || "",
        );
        toolEvents.push({ tool: call.name, result: toolResult });
      } else if (call.name === "book_appointment") {
        const targetLeadId = call.args.leadId || activeLeadId;
        toolResult = bookAppointment({
          ...call.args,
          leadId: targetLeadId,
        });
        if (toolResult.success) {
          const leadInfo = targetLeadId
            ? db.prepare("SELECT * FROM leads WHERE id = ?").get(targetLeadId)
            : null;
          await notifyAppointmentEvent("created", {
            fullName: leadInfo?.full_name,
            phone: leadInfo?.phone || callerPhone,
            city: leadInfo?.city,
            date: toolResult.date,
            time: toolResult.time,
            address: toolResult.address,
            technicianName: toolResult.technicianName,
            urgency: toolResult.urgency,
            technicalDetails: toolResult.technicalDetails,
            notes: call.args.notes,
          });
        }
        toolEvents.push({ tool: call.name, result: toolResult });
      } else if (call.name === "find_appointments") {
        const found = findAppointments({
          leadId: call.args.leadId || activeLeadId,
          phone: call.args.phone || callerPhone,
          fullName: call.args.fullName,
        });
        toolResult = { count: found.length, appointments: found };
        toolEvents.push({ tool: call.name, result: toolResult });
      } else if (call.name === "reschedule_appointment") {
        const appointment = getAppointmentForChat(
          call.args.appointmentId,
          callerPhone,
          sessionLeadId || activeLeadId,
        );
        toolResult = appointment
          ? rescheduleAppointment(call.args)
          : {
              success: false,
              error: "לא ניתן לאמת ביקור פעיל עבור פרטי השיחה",
            };
        if (toolResult.success) {
          const leadInfo = toolResult.leadId
            ? db
                .prepare("SELECT * FROM leads WHERE id = ?")
                .get(toolResult.leadId)
            : null;
          await notifyAppointmentEvent("rescheduled", {
            fullName: leadInfo?.full_name,
            phone: leadInfo?.phone || callerPhone,
            city: leadInfo?.city,
            date: toolResult.date,
            time: toolResult.time,
            address: toolResult.address,
            technicianName: toolResult.technicianName,
            technicianNames: toolResult.technicianNames,
            notes: call.args.notes,
          });
        }
        toolEvents.push({ tool: call.name, result: toolResult });
      } else if (call.name === "cancel_appointment") {
        const appointment = getAppointmentForChat(
          call.args.appointmentId,
          callerPhone,
          sessionLeadId || activeLeadId,
        );
        if (!appointment) {
          toolResult = {
            success: false,
            error: "לא ניתן לאמת ביקור פעיל עבור פרטי השיחה",
          };
        } else {
          if (conversationId) {
            storePendingCancellation(conversationId, appointment.id);
          }
          toolResult = {
            success: false,
            confirmationRequired: true,
            appointment: {
              id: appointment.id,
              date: appointment.scheduled_date,
              time: appointment.scheduled_time,
              address: appointment.address,
              city: appointment.city,
            },
          };
        }
        toolEvents.push({ tool: call.name, result: toolResult });
      }

      contents.push({
        role: "user",
        parts: [
          {
            functionResponse: {
              name: call.name,
              response: toolResult,
            },
          },
        ],
      });
    }

    if (!finalText.trim()) {
      fallbackUsed = true;
      finalText =
        "אספתי את פרטי הבקשה, אך לא הצלחתי להשלים את הפעולה כעת. אפשר לנסות שוב או לפנות לבעל העסק.";
      logSystemEvent(
        "warn",
        "chat-turn",
        "הופעל גיבוי לאחר הגעה למגבלת סבבי הכלים",
      );
    }

    res.json({
      reply: finalText,
      history: contents,
      leadId: activeLeadId,
      toolEvents,
      fallbackUsed,
    });
  } catch (err) {
    console.error("chat-turn error:", err?.message || err);
    if (err?.stack) {
      console.error(err.stack);
    }
    logSystemEvent("error", "chat-turn", "שגיאה בעיבוד השיחה מול המודל", {
      details: err?.message || "Unknown error",
    });
    res.status(500).json({
      error: "שגיאה בעיבוד השיחה מול המודל",
      details: err?.message || "Unknown error",
    });
  }
});

// סיום שיחה, הפקת תקציר חכם ושמירה + שליחה לטלגרם לפי הגדרות
router.post("/calls/finish", async (req, res) => {
  const {
    leadId,
    callerPhone,
    durationSeconds,
    transcript,
    summary,
    outcome,
    sendTelegram = false,
    conversationId,
  } = req.body;

  if (conversationId) {
    pendingCancellations.delete(String(conversationId));
  }

  const lead = leadId
    ? db.prepare("SELECT * FROM leads WHERE id = ?").get(leadId)
    : null;
  const appts = leadId
    ? db.prepare("SELECT * FROM appointments WHERE lead_id = ?").all(leadId)
    : [];

  let finalSummary = summary;
  let usedFallback = false;

  if (!finalSummary || String(finalSummary).trim() === "") {
    const generated = await generateSmartCallSummary({
      apiKey: process.env.GEMINI_API_KEY,
      transcript,
      lead,
      appointments: appts,
      outcome: outcome || "completed",
    });
    finalSummary = generated.summary;
    usedFallback = generated.usedFallback;
  }

  const insertStmt = db.prepare(`
    INSERT INTO calls (lead_id, caller_phone, duration_seconds, transcript, summary, outcome)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const result = insertStmt.run(
    leadId || null,
    callerPhone || "לא מזוהה",
    Number(durationSeconds || 0),
    JSON.stringify(transcript || []),
    finalSummary,
    outcome || "completed",
  );

  let telegramResult;
  if (sendTelegram) {
    telegramResult = await notifyCallSummary(
      {
        fullName: lead?.full_name,
        callerPhone: callerPhone || "לא מזוהה",
        durationSeconds: Number(durationSeconds || 0),
        outcome: outcome || "completed",
        summary: finalSummary,
      },
      { force: true },
    );
  } else {
    telegramResult = {
      sent: false,
      skipped: true,
      reason: "שליחה לטלגרם לא נבחרה בסיום השיחה",
    };
  }

  res.json({
    callId: result.lastInsertRowid,
    summary: finalSummary,
    usedFallback,
    telegram: telegramResult,
  });
});

export default router;
