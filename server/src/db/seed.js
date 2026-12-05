import db from "./database.js";

function escapeSql(value) {
  if (value === null || value === undefined) {
    return "NULL";
  }
  if (typeof value === "number") {
    return String(value);
  }
  const safeText = String(value).replace(/'/g, "''");
  return `'${safeText}'`;
}

export function seedInitialData() {
  const techRows = db
    .prepare(
      "SELECT id, specialty FROM technicians WHERE active = 1 ORDER BY id ASC",
    )
    .all();
  const installTech =
    techRows.find((t) => String(t.specialty).includes("התקנ")) || techRows[0];
  const repairTech =
    techRows.find((t) => String(t.specialty).includes("תקל")) || techRows[0];

  const existingLeads = db.prepare("SELECT COUNT(*) AS count FROM leads").get();
  if (existingLeads && Number(existingLeads.count) > 0) {
    if (installTech) {
      db.prepare(
        "UPDATE appointments SET technician_id = ? WHERE technician_id IS NULL",
      ).run(installTech.id);
    }
    return;
  }

  db.exec(`
    INSERT INTO leads (full_name, phone, city, service_type, urgency, followup_date, followup_notes, status, disqualification_reason)
    VALUES (
      ${escapeSql("לקוח לדוגמה א")},
      NULL,
      ${escapeSql("חולון")},
      ${escapeSql("התקנת מזגן עילי")},
      ${escapeSql("normal")},
      NULL,
      NULL,
      ${escapeSql("booked")},
      NULL
    );
  `);
  const lead1 = db
    .prepare("SELECT id FROM leads ORDER BY id DESC LIMIT 1")
    .get();
  const lead1Id = Number(lead1.id);

  db.exec(`
    INSERT INTO leads (full_name, phone, city, service_type, urgency, followup_date, followup_notes, status, disqualification_reason)
    VALUES (
      ${escapeSql("לקוח לדוגמה ב")},
      NULL,
      ${escapeSql("חיפה")},
      ${escapeSql("תיקון מזגן")},
      ${escapeSql("normal")},
      ${escapeSql("2026-12-03")},
      ${escapeSql("לבדוק אם נפתח קו שירות צפון או להפנות לשותף")},
      ${escapeSql("disqualified")},
      ${escapeSql("מחוץ לאזור השירות (חיפה)")}
    );
  `);
  const lead2 = db
    .prepare("SELECT id FROM leads ORDER BY id DESC LIMIT 1")
    .get();
  const lead2Id = Number(lead2.id);

  db.exec(`
    INSERT INTO leads (full_name, phone, city, service_type, urgency, followup_date, followup_notes, status, disqualification_reason)
    VALUES (
      ${escapeSql("לקוח לדוגמה ג")},
      NULL,
      ${escapeSql("ראשון לציון")},
      ${escapeSql("תקלה בקירור")},
      ${escapeSql("urgent")},
      ${escapeSql("2026-12-01")},
      ${escapeSql("לחזור בבוקר לסגירת שעה מדויקת")},
      ${escapeSql("qualified")},
      NULL
    );
  `);
  const lead3 = db
    .prepare("SELECT id FROM leads ORDER BY id DESC LIMIT 1")
    .get();
  const lead3Id = Number(lead3.id);

  const apptTechId = installTech ? installTech.id : "NULL";

  db.exec(`
    INSERT INTO appointments (lead_id, technician_id, scheduled_date, scheduled_time, address, urgency, technical_details, notes, status)
    VALUES (
      ${lead1Id},
      ${apptTechId},
      ${escapeSql("2026-12-01")},
      ${escapeSql("10:00")},
      ${escapeSql("כתובת לדוגמה, חולון")},
      ${escapeSql("normal")},
      ${escapeSql("מזגן 1.5 כ״ס, קומה 2, גישה נוחה למדחס")},
      ${escapeSql('מזגן 1.5 כ"ס לסלון')},
      ${escapeSql("confirmed")}
    );
  `);

  const transcript1 = JSON.stringify([
    {
      speaker: "agent",
      text: "שלום, הגעתם לקלין-אייר מיזוג אוויר, מדברת נועה. במה אוכל לעזור?",
    },
    { speaker: "user", text: "היי, אני צריכה התקנת מזגן בחולון." },
    {
      speaker: "agent",
      text: "בשמחה, אנחנו עובדים בחולון. מחר ב-10:00 יש ביקור פנוי, מתאים לך?",
    },
    { speaker: "user", text: "כן, מעולה. סוקולוב 15." },
  ]);

  db.exec(`
    INSERT INTO calls (lead_id, caller_phone, duration_seconds, transcript, summary, outcome)
    VALUES (
      ${lead1Id},
      NULL,
      95,
      ${escapeSql(transcript1)},
      ${escapeSql("נקבע ביקור הדגמה בחולון ל-2026-12-01 ב-10:00.")},
      ${escapeSql("appointment_booked")}
    );
  `);

  const transcript2 = JSON.stringify([
    {
      speaker: "agent",
      text: "שלום, הגעתם לקלין-אייר מיזוג אוויר, מדברת נועה. במה אוכל לעזור?",
    },
    { speaker: "user", text: "שלום, יש לי תקלה במזגן בחיפה." },
    {
      speaker: "agent",
      text: "אנחנו נותנים שירות כרגע רק באזור המרכז והשפלה, כך שלצערי לא נוכל להגיע לחיפה.",
    },
  ]);

  db.exec(`
    INSERT INTO calls (lead_id, caller_phone, duration_seconds, transcript, summary, outcome)
    VALUES (
      ${lead2Id},
      NULL,
      42,
      ${escapeSql(transcript2)},
      ${escapeSql("הלקוח מחוץ לאזור השירות (חיפה) — הליד סונן ונרשם למעקב עתידי.")},
      ${escapeSql("disqualified")}
    );
  `);

  const transcript3 = JSON.stringify([
    {
      speaker: "agent",
      text: "שלום, הגעתם לקלין-אייר מיזוג אוויר, מדברת נועה. במה אוכל לעזור?",
    },
    { speaker: "user", text: "המזגן בראשון לציון לא מקרר טוב." },
    {
      speaker: "agent",
      text: "ראשון לציון באזור השירות שלנו. הליד נרשם וניצור קשר לתיאום.",
    },
  ]);

  db.exec(`
    INSERT INTO calls (lead_id, caller_phone, duration_seconds, transcript, summary, outcome)
    VALUES (
      ${lead3Id},
      NULL,
      68,
      ${escapeSql(transcript3)},
      ${escapeSql("ליד רלוונטי מראשון לציון לתקלת קירור — ממתין לתיאום שעה.")},
      ${escapeSql("qualified")}
    );
  `);

  if (repairTech) {
    db.prepare(
      "INSERT INTO system_logs (level, source, message, details) VALUES (?, ?, ?, ?)",
    ).run(
      "info",
      "seed",
      "הוגדרו טכנאי שטח ונתוני דוגמה ראשוניים",
      JSON.stringify({ technicianCount: techRows.length }),
    );
  }
}
