import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const envKeys = [
  "VOICE_AGENT_DB_PATH",
  "GEMINI_API_KEY",
  "TELEGRAM_BOT_TOKEN",
  "TELEGRAM_CHAT_ID",
];
const originalEnv = Object.fromEntries(
  envKeys.map((key) => [key, process.env[key]]),
);
process.env.GEMINI_API_KEY = "node-test-key";
process.env.TELEGRAM_BOT_TOKEN = "";
process.env.TELEGRAM_CHAT_ID = "";

const [{ default: db, initDatabase }, { seedInitialData }, { createApp }] =
  await Promise.all([
    import("../src/db/database.js"),
    import("../src/db/seed.js"),
    import("../src/server.js"),
  ]);
const { detectUrgency, evaluateAndSaveLead } =
  await import("../src/tools/leadFilter.js");
const {
  bookAppointment,
  cancelAppointment,
  getAvailableSlots,
  rescheduleAppointment,
} = await import("../src/tools/calendar.js");

const nativeFetch = globalThis.fetch;
let geminiResponses = [];
let geminiRequestCount = 0;
let telegramRequestCount = 0;
let telegramFailure = false;
let temporaryDirectory;
let server;
let baseUrl;

function mockFetch(input, init) {
  const url = typeof input === "string" ? input : input.url;
  if (url.includes("generativelanguage.googleapis.com")) {
    geminiRequestCount++;
    const parts = geminiResponses.shift();
    if (!parts) {
      throw new Error("Unexpected Gemini request in test");
    }
    return Promise.resolve(
      new Response(JSON.stringify({ candidates: [{ content: { parts } }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
  }
  if (url.includes("api.telegram.org")) {
    telegramRequestCount++;
    return Promise.resolve(
      new Response(
        JSON.stringify({
          ok: !telegramFailure,
          description: telegramFailure ? "simulated Telegram outage" : undefined,
          result: { message_id: telegramRequestCount },
        }),
        {
          status: telegramFailure ? 500 : 200,
          headers: { "Content-Type": "application/json" },
        },
      ),
    );
  }
  return nativeFetch(input, init);
}

function queueFunctionCall(name, args) {
  geminiResponses = [
    [{ functionCall: { name, args } }],
    [{ text: "Test response" }],
  ];
}

function queueTextResponse(text = "Test response") {
  geminiResponses = [[{ text }]];
}

async function request(route, { method = "GET", body } = {}) {
  const response = await nativeFetch(`${baseUrl}${route}`, {
    method,
    headers:
      body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { response, data };
}

function createLead(city, overrides = {}) {
  return evaluateAndSaveLead({
    fullName: "Node test lead",
    phone: "5550000000",
    city,
    serviceType: "התקנת מזגן",
    ...overrides,
  });
}

test.beforeEach(async () => {
  temporaryDirectory = await mkdtemp(
    path.join(os.tmpdir(), "voice-ai-node-test-"),
  );
  process.env.VOICE_AGENT_DB_PATH = path.join(
    temporaryDirectory,
    "isolated.db",
  );
  process.env.GEMINI_API_KEY = "node-test-key";
  process.env.TELEGRAM_BOT_TOKEN = "";
  process.env.TELEGRAM_CHAT_ID = "";
  geminiResponses = [];
  geminiRequestCount = 0;
  telegramRequestCount = 0;
  telegramFailure = false;
  globalThis.fetch = mockFetch;

  await initDatabase();
  seedInitialData();

  const app = createApp();
  server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
    instance.once("error", reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.afterEach(async () => {
  if (server) {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    server = null;
  }
  globalThis.fetch = nativeFetch;
  for (const key of envKeys) {
    if (originalEnv[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = originalEnv[key];
    }
  }
  if (temporaryDirectory) {
    await rm(temporaryDirectory, { recursive: true, force: true });
    temporaryDirectory = null;
  }
});

test("lead qualification, disqualification, and urgency", () => {
  const inArea = createLead("חולון", {
    serviceType: "נזילה במזגן",
  });
  assert.equal(inArea.status, "qualified");
  assert.equal(inArea.urgency, "urgent");

  const outsideArea = createLead("חיפה");
  assert.equal(outsideArea.status, "disqualified");
  assert.match(outsideArea.reason, /חיפה/);

  const spareParts = createLead("חולון", { isSparePartsOnly: true });
  assert.equal(spareParts.status, "disqualified");
  assert.match(spareParts.reason, /חלקי חילוף/);

  const config = db
    .prepare("SELECT * FROM business_config WHERE id = 1")
    .get();
  assert.equal(detectUrgency("נזילה", config), "urgent");
  assert.equal(detectUrgency("בדיקה שגרתית", config), "normal");

  const saved = db.prepare("SELECT * FROM leads WHERE id = ?").get(outsideArea.leadId);
  assert.equal(saved.status, "disqualified");
  assert.match(saved.disqualification_reason, /חיפה/);
});

test("calendar availability, booking conflicts, rescheduling, and cancellation", () => {
  const date = "2027-01-04";
  const closedDate = "2027-01-05";
  db.prepare(
    "UPDATE business_config SET closed_dates = ?, travel_buffer_hours = ? WHERE id = 1",
  ).run(JSON.stringify([closedDate]), 2);

  const slots = getAvailableSlots(date, null, "חולון");
  assert.equal(slots.available, true);
  assert.ok(slots.slots.includes("10:00"));
  assert.ok(!slots.slots.includes("18:00"));
  assert.deepEqual(getAvailableSlots("2027-01-08", null, "חולון").slots, []);
  assert.deepEqual(getAvailableSlots(closedDate, null, "חולון").slots, []);

  const technicians = db
    .prepare("SELECT * FROM technicians WHERE active = 1 ORDER BY id")
    .all();
  const technicianId = technicians[0].id;
  const lead = createLead("חולון");
  const booking = bookAppointment({
    leadId: lead.leadId,
    technicianId,
    dateStr: date,
    timeStr: "10:00",
    address: "Test address",
  });
  assert.equal(booking.success, true);

  const duplicate = bookAppointment({
    leadId: lead.leadId,
    technicianId,
    dateStr: date,
    timeStr: "10:00",
    address: "Duplicate test",
  });
  assert.equal(duplicate.success, false);

  const otherZoneLead = createLead("רמת גן");
  const travelConflict = bookAppointment({
    leadId: otherZoneLead.leadId,
    technicianId,
    dateStr: date,
    timeStr: "11:00",
    address: "Travel conflict test",
  });
  assert.equal(travelConflict.success, false);

  const rescheduled = rescheduleAppointment({
    appointmentId: booking.appointmentId,
    newDateStr: closedDate,
    newTimeStr: "11:00",
  });
  assert.equal(rescheduled.success, false);

  const successfulReschedule = rescheduleAppointment({
    appointmentId: booking.appointmentId,
    newDateStr: "2027-01-06",
    newTimeStr: "12:00",
  });
  assert.equal(successfulReschedule.success, true);
  assert.equal(successfulReschedule.date, "2027-01-06");

  const cancelled = cancelAppointment({
    appointmentId: booking.appointmentId,
    reason: "test cancellation",
  });
  assert.equal(cancelled.success, true);
  assert.equal(
    db
      .prepare("SELECT status FROM appointments WHERE id = ?")
      .get(booking.appointmentId).status,
    "cancelled",
  );
  assert.equal(
    rescheduleAppointment({
      appointmentId: booking.appointmentId,
      newDateStr: "2027-01-07",
      newTimeStr: "13:00",
    }).success,
    false,
  );
  assert.equal(
    cancelAppointment({ appointmentId: booking.appointmentId }).success,
    false,
  );
  assert.equal(rescheduleAppointment({ appointmentId: -1 }).success, false);
  assert.equal(cancelAppointment({ appointmentId: -1 }).success, false);
});

test("health, config validation, chat validation, and two-step cancellation", async () => {
  const health = await request("/health");
  assert.equal(health.response.status, 200);
  assert.equal(health.data.status, "ok");
  assert.equal(health.data.geminiConfigured, true);

  const config = await request("/api/config");
  assert.equal(config.response.status, 200);
  assert.ok(Array.isArray(config.data.service_cities));
  assert.ok(Array.isArray(config.data.working_days));

  const validConfig = await request("/api/config", {
    method: "PUT",
    body: {
      ...config.data,
      business_name: "Node Test Business",
      agent_name: "Node Test Agent",
    },
  });
  assert.equal(validConfig.response.status, 200);
  const invalidHours = await request("/api/config", {
    method: "PUT",
    body: {
      business_name: "Test",
      agent_name: "Test",
      work_start_hour: 18,
      work_end_hour: 9,
    },
  });
  assert.equal(invalidHours.response.status, 400);
  const emptyName = await request("/api/config", {
    method: "PUT",
    body: {
      business_name: " ",
      agent_name: "Test",
      work_start_hour: 9,
      work_end_hour: 18,
    },
  });
  assert.equal(emptyName.response.status, 400);

  const emptyMessage = await request("/api/chat-turn", {
    method: "POST",
    body: { message: "  ", history: [] },
  });
  assert.equal(emptyMessage.response.status, 400);
  const invalidHistory = await request("/api/chat-turn", {
    method: "POST",
    body: { message: "hello", history: {} },
  });
  assert.equal(invalidHistory.response.status, 400);

  const lead = createLead("חולון");
  const appointment = await request("/api/appointments", {
    method: "POST",
    body: {
      lead_id: lead.leadId,
      scheduled_date: "2027-01-04",
      scheduled_time: "10:00",
      address: "Two-step cancellation test",
    },
  });
  assert.equal(appointment.response.status, 201);
  const appointmentId = appointment.data.appointment.appointmentId;
  const conversationId = "node-test-two-step-cancel";
  queueFunctionCall("cancel_appointment", { appointmentId });

  const cancellationRequest = await request("/api/chat-turn", {
    method: "POST",
    body: {
      message: "cancel",
      history: [],
      sessionLeadId: lead.leadId,
      conversationId,
    },
  });
  assert.equal(cancellationRequest.response.status, 200);
  assert.equal(
    cancellationRequest.data.toolEvents[0].result.confirmationRequired,
    true,
  );
  assert.equal(
    db.prepare("SELECT status FROM appointments WHERE id = ?").get(appointmentId)
      .status,
    "confirmed",
  );

  const confirmation = await request("/api/chat-turn", {
    method: "POST",
    body: {
      message: "כן",
      history: [],
      sessionLeadId: lead.leadId,
      conversationId,
    },
  });
  assert.equal(confirmation.response.status, 200);
  assert.equal(
    db.prepare("SELECT status FROM appointments WHERE id = ?").get(appointmentId)
      .status,
    "cancelled",
  );
});

test("call finish, analytics, system logs, and CSV exports", async () => {
  const lead = createLead("חולון");
  geminiResponses = [[{ text: "Generated test summary" }]];
  const finish = await request("/api/calls/finish", {
    method: "POST",
    body: {
      leadId: lead.leadId,
      callerPhone: "5550000001",
      durationSeconds: 30,
      transcript: [{ speaker: "user", text: "Test call" }],
      outcome: "qualified",
      sendTelegram: false,
    },
  });
  assert.equal(finish.response.status, 200);
  assert.equal(finish.data.summary, "Generated test summary");

  const analytics = await request("/api/analytics");
  assert.equal(analytics.response.status, 200);
  assert.equal(typeof analytics.data.totalLeads, "number");

  const logs = await request("/api/system-logs");
  assert.equal(logs.response.status, 200);
  assert.ok(Array.isArray(logs.data));
  assert.ok(!logs.data.some((entry) => entry.level === "error"));

  const leadCsv = await request("/api/export/leads.csv");
  assert.equal(leadCsv.response.status, 200);
  assert.match(leadCsv.response.headers.get("content-type"), /text\/csv/);
  assert.ok(leadCsv.data.includes('"id"'));
  assert.ok(leadCsv.data.includes("full_name"));

  createLead("חולון", {
    fullName: "=1+1",
    phone: "+1+1",
    serviceType: "@SUM(A1:A2)",
    followupNotes: "-1+1",
  });
  const sanitizedLeadCsv = await request("/api/export/leads.csv");
  assert.ok(sanitizedLeadCsv.data.includes('"\'=1+1"'));
  assert.ok(sanitizedLeadCsv.data.includes(String.raw`"'+1+1"`));
  assert.ok(sanitizedLeadCsv.data.includes('"\'@SUM(A1:A2)"'));
  assert.ok(sanitizedLeadCsv.data.includes('"\'-1+1"'));

  const appointmentCsv = await request("/api/export/appointments.csv");
  assert.equal(appointmentCsv.response.status, 200);
  assert.match(appointmentCsv.response.headers.get("content-type"), /text\/csv/);
  assert.ok(appointmentCsv.data.includes("scheduled_date"));
});

test("missing and cancelled appointments reject changes and repeat cancellation", async () => {
  const missingReschedule = await request("/api/appointments/999999", {
    method: "PATCH",
    body: { scheduled_date: "2027-01-06", scheduled_time: "12:00" },
  });
  assert.equal(missingReschedule.response.status, 404);

  const missingCancel = await request("/api/appointments/999999", {
    method: "PATCH",
    body: { status: "cancelled" },
  });
  assert.equal(missingCancel.response.status, 404);

  const lead = createLead("חולון");
  const booked = await request("/api/appointments", {
    method: "POST",
    body: {
      lead_id: lead.leadId,
      scheduled_date: "2027-01-04",
      scheduled_time: "10:00",
      address: "Cancellation edge case",
    },
  });
  assert.equal(booked.response.status, 201);
  const appointmentId = booked.data.appointment.appointmentId;

  const cancelled = await request(`/api/appointments/${appointmentId}`, {
    method: "PATCH",
    body: { status: "cancelled" },
  });
  assert.equal(cancelled.response.status, 200);

  const rescheduleCancelled = await request(
    `/api/appointments/${appointmentId}`,
    {
      method: "PATCH",
      body: { scheduled_date: "2027-01-06", scheduled_time: "12:00" },
    },
  );
  assert.equal(rescheduleCancelled.response.status, 409);

  const cancelAgain = await request(`/api/appointments/${appointmentId}`, {
    method: "PATCH",
    body: { status: "cancelled" },
  });
  assert.equal(cancelAgain.response.status, 409);
  assert.equal(
    db.prepare("SELECT status FROM appointments WHERE id = ?").get(appointmentId)
      .status,
    "cancelled",
  );
});

test("negative two-step cancellation keeps the appointment confirmed", async () => {
  const lead = createLead("חולון");
  const booked = await request("/api/appointments", {
    method: "POST",
    body: {
      lead_id: lead.leadId,
      scheduled_date: "2027-01-04",
      scheduled_time: "10:00",
      address: "Negative cancellation test",
    },
  });
  const appointmentId = booked.data.appointment.appointmentId;
  const conversationId = "node-test-negative-cancel";

  queueFunctionCall("cancel_appointment", { appointmentId });
  const cancellationRequest = await request("/api/chat-turn", {
    method: "POST",
    body: {
      message: "cancel",
      history: [],
      sessionLeadId: lead.leadId,
      conversationId,
    },
  });
  assert.equal(cancellationRequest.response.status, 200);
  assert.equal(
    cancellationRequest.data.toolEvents[0].result.confirmationRequired,
    true,
  );

  queueTextResponse("Cancellation declined");
  const rejection = await request("/api/chat-turn", {
    method: "POST",
    body: {
      message: "לא",
      history: [],
      sessionLeadId: lead.leadId,
      conversationId,
    },
  });
  assert.equal(rejection.response.status, 200);
  assert.equal(
    db.prepare("SELECT status FROM appointments WHERE id = ?").get(appointmentId)
      .status,
    "confirmed",
  );
});

test("filtered leads cannot book, and invalid lead or appointment input is rejected", async () => {
  const filtered = createLead("חולון", { isSparePartsOnly: true });

  const booking = await request("/api/appointments", {
    method: "POST",
    body: {
      lead_id: filtered.leadId,
      scheduled_date: "2027-01-04",
      scheduled_time: "10:00",
      address: "Filtered lead test",
    },
  });
  assert.equal(booking.response.status, 409);

  queueFunctionCall("book_appointment", {
    leadId: filtered.leadId,
    dateStr: "2027-01-04",
    timeStr: "10:00",
    address: "Filtered lead chat booking",
  });
  const chatBooking = await request("/api/chat-turn", {
    method: "POST",
    body: {
      message: "try to book this filtered request",
      history: [],
      sessionLeadId: filtered.leadId,
    },
  });
  assert.equal(chatBooking.response.status, 200);
  assert.equal(chatBooking.data.toolEvents[0].result.success, false);
  assert.match(chatBooking.data.toolEvents[0].result.error, /סונן/);

  const missingFields = await request("/api/appointments", {
    method: "POST",
    body: { lead_id: filtered.leadId },
  });
  assert.equal(missingFields.response.status, 400);

  const invalidLeadId = await request("/api/appointments", {
    method: "POST",
    body: {
      lead_id: "not-an-id",
      scheduled_date: "2027-01-04",
      scheduled_time: "10:00",
      address: "Invalid lead id test",
    },
  });
  assert.equal(invalidLeadId.response.status, 400);

  const missingLead = await request("/api/leads/999999", {
    method: "PATCH",
    body: { status: "qualified" },
  });
  assert.equal(missingLead.response.status, 404);
});

test("call finish falls back without Gemini and only contacts configured Telegram through mock fetch", async () => {
  const lead = createLead("חולון");
  delete process.env.GEMINI_API_KEY;

  const noTelegramConfig = await request("/api/calls/finish", {
    method: "POST",
    body: {
      leadId: lead.leadId,
      transcript: [{ speaker: "user", text: "Fallback summary test" }],
      outcome: "qualified",
      sendTelegram: true,
    },
  });
  assert.equal(noTelegramConfig.response.status, 200);
  assert.equal(noTelegramConfig.data.usedFallback, true);
  assert.ok(noTelegramConfig.data.summary);
  assert.equal(noTelegramConfig.data.telegram.skipped, true);
  assert.equal(geminiRequestCount, 0);
  assert.equal(telegramRequestCount, 0);

  process.env.TELEGRAM_BOT_TOKEN = "test-token";
  process.env.TELEGRAM_CHAT_ID = "test-chat";
  const telegramConfigured = await request("/api/calls/finish", {
    method: "POST",
    body: {
      leadId: lead.leadId,
      transcript: [{ speaker: "user", text: "Configured Telegram test" }],
      outcome: "qualified",
      sendTelegram: true,
    },
  });
  assert.equal(telegramConfigured.response.status, 200);
  assert.equal(telegramConfigured.data.usedFallback, true);
  assert.equal(telegramConfigured.data.telegram.sent, true);
  assert.equal(telegramRequestCount, 1);
  assert.equal(geminiRequestCount, 0);

  telegramFailure = true;
  const telegramFailureResponse = await request("/api/calls/finish", {
    method: "POST",
    body: {
      leadId: lead.leadId,
      transcript: [{ speaker: "user", text: "Telegram failure test" }],
      outcome: "qualified",
      sendTelegram: true,
    },
  });
  assert.equal(telegramFailureResponse.response.status, 200);
  assert.equal(telegramFailureResponse.data.telegram.sent, false);
  assert.equal(
    telegramFailureResponse.data.telegram.error,
    "simulated Telegram outage",
  );
  assert.equal(telegramRequestCount, 2);

  const telegramErrorLog = db
    .prepare(
      "SELECT level, details FROM system_logs WHERE source = ? ORDER BY id DESC LIMIT 1",
    )
    .get("telegram");
  assert.equal(telegramErrorLog.level, "error");
  assert.deepEqual(JSON.parse(telegramErrorLog.details), {
    error: "simulated Telegram outage",
  });
});
