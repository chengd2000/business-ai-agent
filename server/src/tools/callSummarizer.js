import { logSystemEvent } from "./telegramNotifier.js";
import { generateWithGemini } from "./geminiClient.js";

function buildFallbackSummary({ transcript, lead, appointments, outcome }) {
  const lines = Array.isArray(transcript) ? transcript : [];
  const userMessages = lines
    .filter((m) => m.speaker === "user" || m.role === "user")
    .map((m) => String(m.text || "").trim())
    .filter(Boolean);

  const clientName = lead && lead.full_name ? lead.full_name : "לקוח";
  const cityText = lead && lead.city ? ` (${lead.city})` : "";
  const serviceText =
    lead && lead.service_type ? ` עבור ${lead.service_type}` : "";
  const appointmentRows = Array.isArray(appointments) ? appointments : [];
  const activeAppointment = appointmentRows
    .filter((appointment) => appointment.status !== "cancelled")
    .at(-1);
  const cancelledAppointment = appointmentRows
    .filter((appointment) => appointment.status === "cancelled")
    .at(-1);

  if (appointmentRows.length > 0) {
    if (outcome === "appointment_booked" && activeAppointment) {
      return `נקבע ביקור ל${clientName}${cityText}${serviceText} בתאריך ${activeAppointment.scheduled_date} בשעה ${activeAppointment.scheduled_time} בכתובת ${activeAppointment.address}.`;
    }
    if (outcome === "appointment_rescheduled" && activeAppointment) {
      return `עודכן מועד הביקור של ${clientName}${cityText}${serviceText} לתאריך ${activeAppointment.scheduled_date} בשעה ${activeAppointment.scheduled_time}.`;
    }
    if (outcome === "appointment_cancelled" && cancelledAppointment) {
      return `ביקור של ${clientName}${cityText}${serviceText} בתאריך ${cancelledAppointment.scheduled_date} בשעה ${cancelledAppointment.scheduled_time} בוטל.`;
    }
  }

  if (outcome === "disqualified") {
    const reason =
      lead && lead.disqualification_reason
        ? ` — ${lead.disqualification_reason}`
        : "";
    return `שיחה עם ${clientName}${cityText}: הליד סונן${reason}.`;
  }

  if (outcome === "qualified") {
    return `ליד רלוונטי עבור ${clientName}${cityText}${serviceText} — נרשם למעקב/תיאום.`;
  }

  if (userMessages.length > 0) {
    const snippet = userMessages.slice(-2).join(" | ");
    return `שיחה עם ${clientName}${cityText}: ${snippet.slice(0, 140)}`;
  }

  return "השיחה הסתיימה ותועדה במערכת.";
}

export async function generateSmartCallSummary({
  apiKey,
  transcript,
  lead,
  appointments,
  outcome,
}) {
  const fallback = buildFallbackSummary({
    transcript,
    lead,
    appointments,
    outcome,
  });

  if (!apiKey || !Array.isArray(transcript) || transcript.length === 0) {
    return { summary: fallback, usedFallback: true };
  }

  const formattedTranscript = transcript
    .map(
      (line) =>
        `${line.speaker === "agent" ? "נציגה" : "לקוח"}: ${String(line.text || "")}`,
    )
    .join("\n");
  const appointmentContext = Array.isArray(appointments)
    ? appointments
        .map(
          (appointment) =>
            `${appointment.status || "confirmed"}: ${appointment.scheduled_date} ${appointment.scheduled_time}, ${appointment.address || ""}`,
        )
        .join("\n")
    : "";
  const leadContext = lead
    ? `שם: ${lead.full_name || "לא צוין"}; טלפון: ${lead.phone || "לא צוין"}; עיר: ${lead.city || "לא צוינה"}; שירות: ${lead.service_type || "לא צוין"}; סטטוס ליד: ${lead.status || "לא צוין"}; סיבת סינון: ${lead.disqualification_reason || "אין"}.`
    : "לא נרשמו פרטי ליד.";

  const prompt = `
סכמי בעברית תמציתית, מקצועית ועניינית (משפט אחד או שניים, עד 220 תווים) את שיחת השירות הבאה עבור בעל עסק למיזוג אוויר.
צייני את שם הלקוח/העיר/סוג הפנייה והתוצאה (נקבע ביקור + תאריך/שעה/כתובת, סונן + סיבה, או ליד רלוונטי למעקב). אל תמציאי פרטים שאינם מופיעים.
הסתמכי על נתוני הליד, תוצאת השיחה והביקורים הרשומים. אין לתאר ביקור שבוטל כביקור פעיל.
נתוני ליד: ${leadContext}
תוצאה: ${outcome || "לא צוינה"}
ביקורים:
${appointmentContext || "אין ביקורים רשומים."}

תמלול:
${formattedTranscript}
`;

  const generated = await generateWithGemini({
    apiKey,
    requestBody: {
      contents: [{ role: "user", parts: [{ text: prompt }] }],
    },
    source: "callSummarizer",
  });
  if (!generated.ok) {
    logSystemEvent(
      "warn",
      "callSummarizer",
      "שימוש בתקציר גיבוי עקב שגיאת Gemini",
      { error: generated.errorMessage },
    );
    return { summary: fallback, usedFallback: true };
  }

  const parts = generated.data.candidates?.[0]?.content?.parts;
  const text = Array.isArray(parts)
    ? parts
        .map((part) => part.text || "")
        .join("")
        .trim()
    : "";

  if (!text) {
    logSystemEvent(
      "warn",
      "callSummarizer",
      "שימוש בתקציר גיבוי כי Gemini החזיר תשובה ריקה",
    );
    return { summary: fallback, usedFallback: true };
  }

  return { summary: text, usedFallback: false };
}
