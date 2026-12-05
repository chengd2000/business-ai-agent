import db from "../db/database.js";

function hourToMinutes(timeStr) {
  const match = String(timeStr || "").match(/^(\d{1,2}):(\d{2})$/);
  if (!match) {
    return null;
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

function getZoneGroupForCity(city, technicians) {
  const normalizedCity = String(city || "").trim();
  if (!normalizedCity) {
    return null;
  }
  for (const tech of technicians) {
    const zones = String(tech.zone_group || "");
    if (
      zones.includes(normalizedCity) ||
      (normalizedCity.includes("חולון") && zones.includes("חולון")) ||
      (normalizedCity.includes("בת ים") && zones.includes("בת ים")) ||
      (normalizedCity.includes("ראשון") && zones.includes("ראשל")) ||
      (normalizedCity.includes("תל אביב") && zones.includes("ת״א")) ||
      (normalizedCity.includes("רמת גן") && zones.includes("רמת גן")) ||
      (normalizedCity.includes("גבעתיים") && zones.includes("גבעתיים"))
    ) {
      return tech.id;
    }
  }
  return null;
}

export function pickBestTechnician({
  technicianId,
  serviceType,
  city,
  dateStr,
  timeStr,
  excludeAppointmentId,
}) {
  const technicians = db
    .prepare("SELECT * FROM technicians WHERE active = 1 ORDER BY id ASC")
    .all();

  if (!technicians || technicians.length === 0) {
    return { technician: null, error: "אין טכנאים פעילים במערכת" };
  }

  const config = db.prepare("SELECT * FROM business_config WHERE id = 1").get();
  const bufferMinutes = Number(config?.travel_buffer_hours || 0) * 60;
  const targetMinutes = hourToMinutes(timeStr);

  const dayAppts = db
    .prepare(
      `
    SELECT a.*, l.city AS lead_city, assigned.technician_id AS assigned_technician_id
    FROM appointments a
    LEFT JOIN leads l ON a.lead_id = l.id
    LEFT JOIN (
      SELECT appointment_id, technician_id
      FROM appointment_technicians
      UNION
      SELECT a.id AS appointment_id, a.technician_id
      FROM appointments a
      WHERE a.technician_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1
          FROM appointment_technicians at
          WHERE at.appointment_id = a.id
        )
    ) assigned ON assigned.appointment_id = a.id
    WHERE a.scheduled_date = ? AND a.status = 'confirmed'
  `,
    )
    .all(dateStr)
    .filter((row) => Number(row.id) !== Number(excludeAppointmentId || -1));

  const preferredTechId = technicianId
    ? Number(technicianId)
    : pickSpecialtyOrZoneTechId(technicians, serviceType, city);

  const orderedTechs = [...technicians].sort((a, b) => {
    if (a.id === preferredTechId) return -1;
    if (b.id === preferredTechId) return 1;
    return a.id - b.id;
  });

  for (const tech of orderedTechs) {
    const techAppts = dayAppts.filter(
      (appt) => Number(appt.assigned_technician_id) === Number(tech.id),
    );

    let hasConflict = false;
    for (const appt of techAppts) {
      if (appt.scheduled_time === timeStr) {
        hasConflict = true;
        break;
      }
      const existingMins = hourToMinutes(appt.scheduled_time);
      if (
        targetMinutes !== null &&
        existingMins !== null &&
        bufferMinutes > 0
      ) {
        const diffMins = Math.abs(targetMinutes - existingMins);
        const existingCity = String(appt.lead_city || appt.address || "");
        const sameZone =
          city && existingCity && existingCity.includes(String(city).trim());
        if (diffMins < bufferMinutes && !sameZone) {
          hasConflict = true;
          break;
        }
      }
    }

    if (!hasConflict) {
      return { technician: tech };
    }
  }

  return {
    technician: null,
    conflictReason:
      "כל הטכנאים תפוסים בשעה זו או קיימת מגבלת זמן נסיעה בין אזורים סמוכים",
  };
}

function pickTechnicians({
  technicianIds,
  technicianId,
  serviceType,
  city,
  dateStr,
  timeStr,
  excludeAppointmentId,
}) {
  const requestedIds = Array.isArray(technicianIds)
    ? [...new Set(technicianIds.map(Number).filter(Number.isInteger))]
    : technicianId
      ? [Number(technicianId)]
      : [];

  if (requestedIds.length === 0) {
    const result = pickBestTechnician({
      serviceType,
      city,
      dateStr,
      timeStr,
      excludeAppointmentId,
    });
    return result.technician
      ? { technicians: [result.technician] }
      : { error: result.conflictReason || result.error };
  }

  const selected = [];
  for (const id of requestedIds) {
    const result = pickBestTechnician({
      technicianId: id,
      serviceType,
      city,
      dateStr,
      timeStr,
      excludeAppointmentId,
    });
    if (!result.technician || Number(result.technician.id) !== id) {
      return {
        error:
          result.conflictReason ||
          `הטכנאי/ת ${id} אינו זמין/ה במועד שנבחר`,
      };
    }
    selected.push(result.technician);
  }
  return { technicians: selected };
}

function pickSpecialtyOrZoneTechId(technicians, serviceType, city) {
  const svc = String(serviceType || "");
  if (svc.includes("התקנ")) {
    const match = technicians.find((t) => String(t.specialty).includes("התקנ"));
    if (match) return match.id;
  }
  if (svc.includes("תקל") || svc.includes("תיקון") || svc.includes("קירור")) {
    const match = technicians.find((t) => String(t.specialty).includes("תקל"));
    if (match) return match.id;
  }
  const byZone = getZoneGroupForCity(city, technicians);
  if (byZone) return byZone;
  return technicians[0].id;
}

export function getAvailableSlots(
  dateStr,
  technicianId = null,
  city = "",
  excludeAppointmentId = null,
  technicianIds = null,
) {
  const config = db.prepare("SELECT * FROM business_config WHERE id = 1").get();
  const workingDays = JSON.parse(config.working_days);

  let closedDates = [];
  try {
    closedDates = JSON.parse(config.closed_dates || "[]");
  } catch (err) {
    closedDates = [];
  }

  if (closedDates.includes(dateStr)) {
    return {
      date: dateStr,
      available: false,
      reason: "יום סגור / חופשה מוגדרת בהגדרות העסק",
      slots: [],
    };
  }

  const requestedDate = new Date(dateStr + "T00:00:00");
  const dayOfWeek = requestedDate.getDay();

  if (!workingDays.includes(dayOfWeek)) {
    return {
      date: dateStr,
      available: false,
      reason: "העסק סגור ביום זה",
      slots: [],
    };
  }

  const availableSlots = [];

  for (let hour = config.work_start_hour; hour < config.work_end_hour; hour++) {
    const timeLabel = `${String(hour).padStart(2, "0")}:00`;
    const check = pickTechnicians({
      technicianId,
      technicianIds,
      city,
      dateStr,
      timeStr: timeLabel,
      excludeAppointmentId,
    });
    if (check.technicians) {
      availableSlots.push(timeLabel);
    }
  }

  return {
    date: dateStr,
    available: availableSlots.length > 0,
    slots: availableSlots,
  };
}

export function bookAppointment({
  leadId,
  technicianId = null,
  technicianIds = null,
  dateStr,
  timeStr,
  address,
  urgency = "normal",
  technicalDetails = "",
  notes = "",
}) {
  const numericLeadId =
    leadId !== undefined && leadId !== null && String(leadId).trim() !== ""
      ? Number(leadId)
      : null;

  const lead =
    numericLeadId && Number.isFinite(numericLeadId)
      ? db.prepare("SELECT * FROM leads WHERE id = ?").get(numericLeadId)
      : null;

  if (lead && lead.status === "disqualified") {
    return {
      success: false,
      error: "לא ניתן לקבוע ביקור עבור ליד שסונן",
    };
  }

  const city = lead ? lead.city : "";
  const serviceType = lead ? lead.service_type : "";
  const availability = getAvailableSlots(
    dateStr,
    technicianId,
    city,
    null,
    technicianIds,
  );

  if (!availability.slots.includes(timeStr)) {
    return {
      success: false,
      error: `השעה ${timeStr} בתאריך ${dateStr} אינה פנויה (${availability.reason || "תפוס / חסום"}). שעות פנויות: ${availability.slots.join(", ") || "אין"}`,
    };
  }

  const techPick = pickTechnicians({
    technicianIds,
    technicianId,
    serviceType,
    city,
    dateStr,
    timeStr,
  });

  if (!techPick.technicians) {
    return {
      success: false,
      error: techPick.error || "לא נמצא טכנאי פנוי בשעה זו",
    };
  }

  const assignedTechs = techPick.technicians;
  const assignedTech = assignedTechs[0];
  const resolvedLeadId =
    lead && lead.id
      ? Number(lead.id)
      : numericLeadId && Number.isFinite(numericLeadId)
        ? numericLeadId
        : null;

  const resolvedUrgency =
    urgency === "urgent" || (lead && lead.urgency === "urgent")
      ? "urgent"
      : "normal";

  const insertStmt = db.prepare(`
    INSERT INTO appointments (
      lead_id, technician_id, scheduled_date, scheduled_time,
      address, urgency, technical_details, notes, status, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
  `);

  const result = insertStmt.run(
    resolvedLeadId,
    assignedTech && assignedTech.id ? Number(assignedTech.id) : null,
    String(dateStr || ""),
    String(timeStr || ""),
    String(address || ""),
    resolvedUrgency,
    technicalDetails ? String(technicalDetails) : "",
    notes ? String(notes) : "",
    "confirmed",
  );

  for (const tech of assignedTechs) {
    db.prepare(
      "INSERT INTO appointment_technicians (appointment_id, technician_id) VALUES (?, ?)",
    ).run(result.lastInsertRowid, tech.id);
  }

  if (resolvedLeadId) {
    db.prepare("UPDATE leads SET status = 'booked' WHERE id = ?").run(
      resolvedLeadId,
    );
  }

  return {
    success: true,
    appointmentId: result.lastInsertRowid,
    leadId: resolvedLeadId,
    technicianId: assignedTech.id,
    technicianName: assignedTech.name,
    technicianIds: assignedTechs.map((tech) => tech.id),
    technicianNames: assignedTechs.map((tech) => tech.name),
    date: dateStr,
    time: timeStr,
    address,
    urgency: resolvedUrgency,
    technicalDetails: technicalDetails ? String(technicalDetails) : "",
  };
}

const appointmentSelect = `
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
`;

export function findAppointments({ phone, fullName, leadId }) {
  if (leadId) {
    return db
      .prepare(
        `${appointmentSelect}
         WHERE a.lead_id = ? AND a.status != 'cancelled'
         ORDER BY a.scheduled_date ASC, a.scheduled_time ASC`,
      )
      .all(Number(leadId));
  }

  if (phone) {
    const rows = db
      .prepare(
        `${appointmentSelect}
         WHERE l.phone LIKE ? AND a.status != 'cancelled'
         ORDER BY a.scheduled_date ASC, a.scheduled_time ASC`,
      )
      .all(`%${String(phone).trim()}%`);
    if (rows.length > 0) return rows;
  }

  if (fullName) {
    return db
      .prepare(
        `${appointmentSelect}
         WHERE l.full_name LIKE ? AND a.status != 'cancelled'
         ORDER BY a.scheduled_date ASC, a.scheduled_time ASC`,
      )
      .all(`%${String(fullName).trim()}%`);
  }

  return db
    .prepare(
      `${appointmentSelect}
       WHERE a.status != 'cancelled'
       ORDER BY a.scheduled_date ASC, a.scheduled_time ASC`,
    )
    .all();
}

export function rescheduleAppointment({
  appointmentId,
  newDateStr,
  newTimeStr,
  technicianId = null,
  technicianIds = null,
  notes,
}) {
  const existing = db
    .prepare(
      `
    SELECT a.*, l.city, l.service_type
    FROM appointments a
    LEFT JOIN leads l ON a.lead_id = l.id
    WHERE a.id = ?
  `,
    )
    .get(Number(appointmentId));

  if (!existing) {
    return { success: false, error: "ביקור לא נמצא" };
  }
  if (existing.status !== "confirmed") {
    return { success: false, error: "לא ניתן לשנות ביקור שאינו מאושר" };
  }

  const targetDate = newDateStr || existing.scheduled_date;
  const targetTime = newTimeStr || existing.scheduled_time;
  const currentTechnicianIds = db
    .prepare(
      "SELECT technician_id FROM appointment_technicians WHERE appointment_id = ? ORDER BY technician_id",
    )
    .all(existing.id)
    .map((row) => Number(row.technician_id));
  const targetTechnicianIds =
    technicianIds !== null
      ? technicianIds
      : technicianId
        ? [technicianId]
        : currentTechnicianIds.length > 0
          ? currentTechnicianIds
          : existing.technician_id
            ? [existing.technician_id]
            : null;
  const availability = getAvailableSlots(
    targetDate,
    null,
    existing.city,
    existing.id,
    targetTechnicianIds,
  );

  if (!availability.slots.includes(targetTime)) {
    return {
      success: false,
      error: `השעה ${targetTime} בתאריך ${targetDate} אינה פנויה (${availability.reason || "תפוס / חסום"}). שעות פנויות: ${availability.slots.join(", ") || "אין"}`,
    };
  }

  const techPick = pickTechnicians({
    technicianIds: targetTechnicianIds,
    serviceType: existing.service_type,
    city: existing.city,
    dateStr: targetDate,
    timeStr: targetTime,
    excludeAppointmentId: existing.id,
  });

  if (!techPick.technicians) {
    return {
      success: false,
      error: techPick.error || `המועד ${targetDate} בשעה ${targetTime} אינו פנוי`,
    };
  }

  const assignedTechs = techPick.technicians;
  const nextNotes =
    notes !== undefined && notes !== null ? notes : existing.notes || "";

  db.prepare(
    `
    UPDATE appointments
    SET scheduled_date = ?,
        scheduled_time = ?,
        technician_id = ?,
        notes = ?,
        status = 'confirmed',
        updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `,
  ).run(targetDate, targetTime, assignedTechs[0].id, nextNotes, existing.id);

  db.prepare(
    "DELETE FROM appointment_technicians WHERE appointment_id = ?",
  ).run(existing.id);
  for (const tech of assignedTechs) {
    db.prepare(
      "INSERT INTO appointment_technicians (appointment_id, technician_id) VALUES (?, ?)",
    ).run(existing.id, tech.id);
  }

  if (existing.lead_id) {
    db.prepare("UPDATE leads SET status = 'booked' WHERE id = ?").run(
      existing.lead_id,
    );
  }

  return {
    success: true,
    appointmentId: existing.id,
    leadId: existing.lead_id,
    previousDate: existing.scheduled_date,
    previousTime: existing.scheduled_time,
    date: targetDate,
    time: targetTime,
    technicianId: assignedTechs[0].id,
    technicianName: assignedTechs[0].name,
    technicianIds: assignedTechs.map((tech) => tech.id),
    technicianNames: assignedTechs.map((tech) => tech.name),
    address: existing.address,
  };
}

export function cancelAppointment({ appointmentId, reason = "" }) {
  const existing = db
    .prepare("SELECT * FROM appointments WHERE id = ?")
    .get(Number(appointmentId));

  if (!existing) {
    return { success: false, error: "ביקור לא נמצא" };
  }
  if (existing.status !== "confirmed") {
    return { success: false, error: "הביקור אינו פעיל או כבר בוטל" };
  }

  const updatedNotes = reason
    ? `${existing.notes ? `${existing.notes} | ` : ""}בוטל: ${reason}`
    : existing.notes || "";

  db.prepare(
    `
    UPDATE appointments
    SET status = 'cancelled',
        notes = ?,
        updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `,
  ).run(updatedNotes, existing.id);

  if (existing.lead_id) {
    const remainingConfirmed = db
      .prepare(
        "SELECT COUNT(*) AS count FROM appointments WHERE lead_id = ? AND status = 'confirmed'",
      )
      .get(existing.lead_id).count;

    if (Number(remainingConfirmed) === 0) {
      db.prepare(
        "UPDATE leads SET status = 'qualified' WHERE id = ? AND status = 'booked'",
      ).run(existing.lead_id);
    }
  }

  return {
    success: true,
    appointmentId: existing.id,
    leadId: existing.lead_id,
    date: existing.scheduled_date,
    time: existing.scheduled_time,
    address: existing.address,
  };
}
