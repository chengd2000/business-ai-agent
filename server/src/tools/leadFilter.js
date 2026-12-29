import db from "../db/database.js";

export function detectUrgency(textOrService, configRow) {
  const combined = String(textOrService || "").toLowerCase();
  let keywords = ["קצר", "נזילה", "דחוף", "הצפה", "לא מקרר בכלל"];
  try {
    if (configRow && configRow.urgent_keywords) {
      const parsed = JSON.parse(configRow.urgent_keywords);
      if (Array.isArray(parsed) && parsed.length > 0) {
        keywords = parsed;
      }
    }
  } catch (err) {
    // שימוש ברשימת ברירת מחדל
  }

  const matched = keywords.some((kw) =>
    combined.includes(
      String(kw || "")
        .trim()
        .toLowerCase(),
    ),
  );
  return matched ? "urgent" : "normal";
}

export function evaluateAndSaveLead({
  fullName,
  phone,
  city,
  serviceType,
  urgency,
  followupDate,
  followupNotes,
  isSparePartsOnly,
}) {
  const config = db.prepare("SELECT * FROM business_config WHERE id = 1").get();
  const allowedCities = JSON.parse(config.service_cities);

  const normalizedCity = String(city || "").trim();
  const isCityAllowed =
    normalizedCity.length > 0 &&
    allowedCities.some(
      (allowed) =>
        normalizedCity.includes(allowed) || allowed.includes(normalizedCity),
    );

  let status = "qualified";
  let disqualificationReason = null;

  if (!isCityAllowed) {
    status = "disqualified";
    disqualificationReason = `מחוץ לאזור השירות (${normalizedCity})`;
  } else if (isSparePartsOnly) {
    status = "disqualified";
    disqualificationReason = "פנייה לרכישת חלקי חילוף/שלט בלבד";
  }

  const computedUrgency =
    urgency === "urgent"
      ? "urgent"
      : detectUrgency(`${serviceType || ""} ${followupNotes || ""}`, config);

  const insertStmt = db.prepare(`
    INSERT INTO leads (
      full_name, phone, city, service_type, urgency,
      followup_date, followup_notes, status, disqualification_reason
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const result = insertStmt.run(
    fullName || "לקוח ללא שם",
    phone || "לא צוין",
    normalizedCity,
    serviceType || "כללי",
    computedUrgency,
    followupDate || null,
    followupNotes || null,
    status,
    disqualificationReason,
  );

  return {
    leadId: result.lastInsertRowid,
    qualified: status === "qualified",
    status,
    urgency: computedUrgency,
    reason: disqualificationReason,
    allowedCities,
  };
}
