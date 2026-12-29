import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import db, { initDatabase } from "../src/db/database.js";
import { seedInitialData } from "../src/db/seed.js";
import {
  bookAppointment,
  cancelAppointment,
  getAvailableSlots,
  rescheduleAppointment,
} from "../src/tools/calendar.js";
import {
  detectUrgency,
  evaluateAndSaveLead,
} from "../src/tools/leadFilter.js";

const envKeys = [
  "VOICE_AGENT_DB_PATH",
  "GEMINI_API_KEY",
  "GEMINI_MODEL",
  "GEMINI_FALLBACK_MODEL",
  "TELEGRAM_BOT_TOKEN",
  "TELEGRAM_CHAT_ID",
];
const originalEnv = Object.fromEntries(
  envKeys.map((key) => [key, process.env[key]]),
);
const originalFetch = globalThis.fetch;
let temporaryDirectory;

function createLead(city, overrides = {}) {
  return evaluateAndSaveLead({
    fullName: "Unit test lead",
    phone: "5550000000",
    city,
    serviceType: "התקנת מזגן",
    ...overrides,
  });
}

function book({ city, technicianId, timeStr }) {
  const lead = createLead(city);
  return bookAppointment({
    leadId: lead.leadId,
    technicianId,
    dateStr: "2027-01-04",
    timeStr,
    address: "Unit test address",
  });
}

test.beforeEach(async () => {
  temporaryDirectory = await mkdtemp(
    path.join(os.tmpdir(), "business-ai-unit-test-"),
  );
  process.env.VOICE_AGENT_DB_PATH = path.join(
    temporaryDirectory,
    "isolated.db",
  );
  process.env.GEMINI_API_KEY = "";
  process.env.GEMINI_MODEL = "";
  process.env.GEMINI_FALLBACK_MODEL = "";
  process.env.TELEGRAM_BOT_TOKEN = "";
  process.env.TELEGRAM_CHAT_ID = "";
  globalThis.fetch = async () => {
    throw new Error("Unexpected network request in unit test");
  };

  await initDatabase();
  seedInitialData();
});

test.afterEach(async () => {
  globalThis.fetch = originalFetch;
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

test("lead qualification trims cities, rejects empty cities, and defaults missing fields", () => {
  const trimmedCity = createLead("  חולון  ");
  assert.equal(trimmedCity.status, "qualified");
  assert.equal(
    db.prepare("SELECT city FROM leads WHERE id = ?").get(trimmedCity.leadId)
      .city,
    "חולון",
  );

  const missingCity = createLead(undefined);
  assert.equal(missingCity.status, "disqualified");
  assert.match(missingCity.reason, /מחוץ לאזור השירות/);

  const emptyCity = createLead("   ");
  assert.equal(emptyCity.status, "disqualified");
  assert.equal(
    db.prepare("SELECT city FROM leads WHERE id = ?").get(emptyCity.leadId)
      .city,
    "",
  );

  const missingFields = evaluateAndSaveLead({});
  const savedLead = db
    .prepare("SELECT * FROM leads WHERE id = ?")
    .get(missingFields.leadId);
  assert.equal(savedLead.full_name, "לקוח ללא שם");
  assert.equal(savedLead.phone, "לא צוין");
  assert.equal(savedLead.service_type, "כללי");
  assert.equal(savedLead.status, "disqualified");

  const sparePartsOnly = createLead("חולון", { isSparePartsOnly: true });
  assert.equal(sparePartsOnly.status, "disqualified");
  assert.match(sparePartsOnly.reason, /חלקי חילוף/);
});

test("urgency matching trims configured keywords and handles invalid configuration", () => {
  assert.equal(
    detectUrgency("  צריך טיפול קריטי  ", {
      urgent_keywords: JSON.stringify(["  קריטי  "]),
    }),
    "urgent",
  );
  assert.equal(
    detectUrgency("הצפה בבית", { urgent_keywords: "not valid JSON" }),
    "urgent",
  );
  assert.equal(
    detectUrgency("בדיקה שגרתית", {
      urgent_keywords: JSON.stringify(["דחוף"]),
    }),
    "normal",
  );
});

test("calendar includes opening boundary but excludes closing boundary and closed days", () => {
  db.prepare(
    "UPDATE business_config SET closed_dates = ? WHERE id = 1",
  ).run(JSON.stringify(["2027-01-05"]));

  const slots = getAvailableSlots("2027-01-04", null, "חולון").slots;
  assert.ok(slots.includes("09:00"));
  assert.ok(slots.includes("17:00"));
  assert.ok(!slots.includes("18:00"));
  assert.deepEqual(getAvailableSlots("2027-01-05", null, "חולון").slots, []);
  assert.deepEqual(getAvailableSlots("2027-01-08", null, "חולון").slots, []);
  assert.deepEqual(getAvailableSlots("2027-01-09", null, "חולון").slots, []);
  assert.ok(
    getAvailableSlots("2027-01-10", null, "חולון").slots.includes("09:00"),
  );
});

test("calendar rejects overlapping appointments and applies travel buffers across cities", () => {
  db.prepare(
    "UPDATE business_config SET travel_buffer_hours = ? WHERE id = 1",
  ).run(2);
  const technicianId = db
    .prepare("SELECT id FROM technicians WHERE active = 1 ORDER BY id")
    .get().id;
  const firstAppointment = book({
    city: "חולון",
    technicianId,
    timeStr: "10:00",
  });
  assert.equal(firstAppointment.success, true);

  assert.equal(
    book({ city: "חולון", technicianId, timeStr: "10:00" }).success,
    false,
  );
  assert.equal(
    book({ city: "רמת גן", technicianId, timeStr: "11:00" }).success,
    false,
  );
  assert.equal(
    book({ city: "רמת גן", technicianId, timeStr: "12:00" }).success,
    true,
  );
});

test("same-city appointments bypass travel buffer and cancelled appointments cannot change state", () => {
  db.prepare(
    "UPDATE business_config SET travel_buffer_hours = ? WHERE id = 1",
  ).run(2);
  const technicianId = db
    .prepare("SELECT id FROM technicians WHERE active = 1 ORDER BY id")
    .get().id;
  const firstAppointment = book({
    city: "חולון",
    technicianId,
    timeStr: "10:00",
  });
  const nearbyAppointment = book({
    city: "חולון",
    technicianId,
    timeStr: "11:00",
  });
  assert.equal(firstAppointment.success, true);
  assert.equal(nearbyAppointment.success, true);

  assert.equal(
    cancelAppointment({ appointmentId: firstAppointment.appointmentId }).success,
    true,
  );
  assert.equal(
    cancelAppointment({ appointmentId: firstAppointment.appointmentId })
      .success,
    false,
  );
  assert.equal(
    rescheduleAppointment({
      appointmentId: firstAppointment.appointmentId,
      newDateStr: "2027-01-06",
      newTimeStr: "12:00",
    }).success,
    false,
  );
});

