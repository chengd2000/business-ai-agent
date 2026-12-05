import db from "../db/database.js";

export function logSystemEvent(level, source, message, details = null) {
  try {
    db.prepare(
      "INSERT INTO system_logs (level, source, message, details) VALUES (?, ?, ?, ?)",
    ).run(
      level || "info",
      source || "system",
      message || "",
      details ? JSON.stringify(details) : null,
    );
  } catch (err) {
    console.error("Failed to write system log:", err?.message || err);
  }
}

export async function sendTelegramMessage(text, options = {}) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  const force = Boolean(options.force);

  const config = db.prepare("SELECT * FROM business_config WHERE id = 1").get();
  if (!force && config && Number(config.telegram_auto_notify) === 0) {
    return {
      sent: false,
      skipped: true,
      reason: "שליחה אוטומטית לטלגרם כבויה בהגדרות",
    };
  }

  if (!token || !chatId) {
    logSystemEvent(
      "warn",
      "telegram",
      "דילוג על שליחה לטלגרם — חסר TELEGRAM_BOT_TOKEN או TELEGRAM_CHAT_ID",
    );
    return {
      sent: false,
      skipped: true,
      reason: "חסרים פרטי התחברות לטלגרם בקובץ .env",
    };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);
  try {
    const url = `https://api.telegram.org/bot${token}/sendMessage`;
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        chat_id: chatId,
        text,
      }),
    });

    const data = await response.json();
    clearTimeout(timeoutId);
    if (!response.ok || !data.ok) {
      const errMsg =
        (data && data.description) || `Telegram HTTP ${response.status}`;
      logSystemEvent("error", "telegram", "שגיאה בשליחת הודעה לטלגרם", {
        error: errMsg,
      });
      return { sent: false, error: errMsg };
    }

    logSystemEvent("info", "telegram", "הודעה נשלחה בהצלחה לטלגרם", {
      messageId: data.result && data.result.message_id,
    });
    return { sent: true, messageId: data.result && data.result.message_id };
  } catch (err) {
    const errMsg = err?.message || "Unknown Telegram error";
    logSystemEvent("error", "telegram", "חריגה בתקשורת מול טלגרם", {
      error: errMsg,
    });
    return { sent: false, error: errMsg };
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function notifyAppointmentEvent(eventType, payload, options = {}) {
  const actionLabel =
    eventType === "rescheduled"
      ? "עדכון מועד ביקור"
      : eventType === "cancelled"
        ? "ביטול ביקור"
        : "אישור ביקור חדש";

  const lines = [
    `🛠️ ${actionLabel}`,
    `לקוח: ${payload.fullName || "לקוח"} | טלפון: ${payload.phone || "לא צוין"}`,
    `תאריך ושעה: ${payload.date || "—"} בשעה ${payload.time || "—"}`,
    `כתובת: ${payload.address || "—"} ${payload.city ? `(${payload.city})` : ""}`,
  ];

  if (payload.technicianName) {
    lines.push(
      `טכנאי/צוות משויך: ${
        Array.isArray(payload.technicianNames) &&
        payload.technicianNames.length > 0
          ? payload.technicianNames.join(", ")
          : payload.technicianName
      }`,
    );
  }
  if (payload.urgency === "urgent") {
    lines.push(`דחיפות: דחוף ⚡`);
  }
  if (payload.technicalDetails) {
    lines.push(`פרטים טכניים: ${payload.technicalDetails}`);
  }
  if (payload.notes) {
    lines.push(`הערות: ${payload.notes}`);
  }

  return sendTelegramMessage(lines.join("\n"), options);
}

export async function notifyCallSummary(callData, options = {}) {
  const lines = [
    `📞 סיכום שיחה — ${callData.fullName || callData.callerPhone || "מתקשר"}`,
    `טלפון: ${callData.callerPhone || "לא מזוהה"} | משך: ${callData.durationSeconds || 0} שניות`,
    `תוצאה: ${callData.outcome || "completed"}`,
    `תקציר: ${callData.summary || ""}`,
  ];
  return sendTelegramMessage(lines.join("\n"), options);
}
