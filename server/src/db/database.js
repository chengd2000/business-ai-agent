import initSqlJs from "sql.js";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let dbPath = path.join(__dirname, "../../voice_agent.db");

let rawDb = null;

function saveToDisk() {
  if (!rawDb) {
    return;
  }
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const data = rawDb.export();
  const buffer = Buffer.from(data);
  fs.writeFileSync(dbPath, buffer);
}

function normalizeValue(value) {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value === "bigint") {
    return Number(value);
  }
  if (typeof value === "boolean") {
    return value ? 1 : 0;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    return value;
  }
  return String(value);
}

function normalizeParams(params) {
  const list =
    params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
  return list.map(normalizeValue);
}

function runQueryAll(sql, params) {
  const stmt = rawDb.prepare(sql);
  try {
    const cleanParams = normalizeParams(params);
    if (cleanParams.length > 0) {
      stmt.bind(cleanParams);
    }
    const rows = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
    return rows;
  } finally {
    stmt.free();
  }
}

function ensureColumnExists(tableName, columnName, columnDefinition) {
  const columns = runQueryAll(`PRAGMA table_info(${tableName})`, []);
  const exists = columns.some(
    (col) =>
      String(col.name || "").toLowerCase() === String(columnName).toLowerCase(),
  );
  if (exists) {
    return;
  }
  try {
    rawDb.exec(
      `ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${columnDefinition};`,
    );
  } catch (err) {
    const msg = String(err?.message || "");
    if (!msg.toLowerCase().includes("duplicate column name")) {
      throw err;
    }
  }
}

const db = {
  exec(sql) {
    rawDb.exec(sql);
    saveToDisk();
  },
  prepare(sql) {
    return {
      get(...params) {
        const rows = runQueryAll(sql, params);
        return rows.length > 0 ? rows[0] : undefined;
      },
      all(...params) {
        return runQueryAll(sql, params);
      },
      run(...params) {
        const cleanParams = normalizeParams(params);
        if (cleanParams.length > 0) {
          rawDb.run(sql, cleanParams);
        } else {
          rawDb.run(sql);
        }
        const res = rawDb.exec("SELECT last_insert_rowid() AS id");
        const rawId =
          res && res[0] && res[0].values && res[0].values[0]
            ? res[0].values[0][0]
            : null;
        const lastInsertRowid =
          typeof rawId === "bigint" ? Number(rawId) : rawId;
        saveToDisk();
        return { lastInsertRowid };
      },
    };
  },
};

export async function initDatabase() {
  dbPath = process.env.VOICE_AGENT_DB_PATH
    ? path.resolve(process.env.VOICE_AGENT_DB_PATH)
    : path.join(__dirname, "../../voice_agent.db");
  const SQL = await initSqlJs();

  if (fs.existsSync(dbPath)) {
    const fileBuffer = fs.readFileSync(dbPath);
    rawDb = new SQL.Database(fileBuffer);
  } else {
    rawDb = new SQL.Database();
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS business_config (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      business_name TEXT NOT NULL,
      agent_name TEXT NOT NULL,
      service_cities TEXT NOT NULL,
      working_days TEXT NOT NULL,
      work_start_hour INTEGER NOT NULL,
      work_end_hour INTEGER NOT NULL,
      slot_duration_minutes INTEGER NOT NULL,
      qualification_notes TEXT NOT NULL,
      travel_buffer_hours INTEGER NOT NULL DEFAULT 1,
      closed_dates TEXT NOT NULL DEFAULT '[]',
      urgent_keywords TEXT NOT NULL DEFAULT '["קצר","נזילה","דחוף","הצפה","לא מקרר בכלל"]',
      telegram_auto_notify INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS technicians (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      specialty TEXT NOT NULL DEFAULT 'כללי',
      zone_group TEXT NOT NULL DEFAULT 'מרכז ושפלה',
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS leads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT,
      phone TEXT,
      city TEXT,
      service_type TEXT,
      urgency TEXT NOT NULL DEFAULT 'normal',
      followup_date TEXT,
      followup_notes TEXT,
      status TEXT NOT NULL DEFAULT 'new',
      disqualification_reason TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS appointments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id INTEGER NOT NULL,
      technician_id INTEGER,
      scheduled_date TEXT NOT NULL,
      scheduled_time TEXT NOT NULL,
      address TEXT NOT NULL,
      urgency TEXT NOT NULL DEFAULT 'normal',
      technical_details TEXT,
      notes TEXT,
      status TEXT NOT NULL DEFAULT 'confirmed',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (lead_id) REFERENCES leads(id),
      FOREIGN KEY (technician_id) REFERENCES technicians(id)
    );

    CREATE TABLE IF NOT EXISTS appointment_technicians (
      appointment_id INTEGER NOT NULL,
      technician_id INTEGER NOT NULL,
      PRIMARY KEY (appointment_id, technician_id),
      FOREIGN KEY (appointment_id) REFERENCES appointments(id),
      FOREIGN KEY (technician_id) REFERENCES technicians(id)
    );

    CREATE TABLE IF NOT EXISTS calls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id INTEGER,
      caller_phone TEXT,
      duration_seconds INTEGER DEFAULT 0,
      transcript TEXT,
      summary TEXT,
      outcome TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (lead_id) REFERENCES leads(id)
    );

    CREATE TABLE IF NOT EXISTS system_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      level TEXT NOT NULL DEFAULT 'info',
      source TEXT NOT NULL,
      message TEXT NOT NULL,
      details TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  ensureColumnExists(
    "business_config",
    "travel_buffer_hours",
    "INTEGER NOT NULL DEFAULT 1",
  );
  ensureColumnExists(
    "business_config",
    "closed_dates",
    "TEXT NOT NULL DEFAULT '[]'",
  );
  ensureColumnExists(
    "business_config",
    "urgent_keywords",
    'TEXT NOT NULL DEFAULT \'["קצר","נזילה","דחוף","הצפה","לא מקרר בכלל"]\'',
  );
  ensureColumnExists(
    "business_config",
    "telegram_auto_notify",
    "INTEGER NOT NULL DEFAULT 1",
  );

  ensureColumnExists("leads", "urgency", "TEXT NOT NULL DEFAULT 'normal'");
  ensureColumnExists("leads", "followup_date", "TEXT");
  ensureColumnExists("leads", "followup_notes", "TEXT");

  ensureColumnExists("appointments", "technician_id", "INTEGER");
  ensureColumnExists(
    "appointments",
    "urgency",
    "TEXT NOT NULL DEFAULT 'normal'",
  );
  ensureColumnExists("appointments", "technical_details", "TEXT");
  ensureColumnExists("appointments", "updated_at", "DATETIME");

  db.prepare(`
    INSERT OR IGNORE INTO appointment_technicians (appointment_id, technician_id)
    SELECT id, technician_id
    FROM appointments
    WHERE technician_id IS NOT NULL
  `).run();

  const existingConfig = db
    .prepare("SELECT id FROM business_config WHERE id = 1")
    .get();
  if (!existingConfig) {
    db.prepare(
      `
      INSERT INTO business_config (
        id, business_name, agent_name, service_cities, working_days,
        work_start_hour, work_end_hour, slot_duration_minutes, qualification_notes,
        travel_buffer_hours, closed_dates, urgent_keywords, telegram_auto_notify
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    ).run(
      1,
      "קלין-אייר מיזוג אוויר",
      "נועה",
      JSON.stringify([
        "חולון",
        "בת ים",
        "ראשון לציון",
        "תל אביב",
        "רמת גן",
        "גבעתיים",
      ]),
      JSON.stringify([0, 1, 2, 3, 4]),
      9,
      18,
      60,
      "אנו מבצעים התקנות מזגנים ותיקוני תקלות בבית הלקוח. לא מוכרים חלקי חילוף או שלטים בנפרד.",
      1,
      JSON.stringify([]),
      JSON.stringify(["קצר", "נזילה", "דחוף", "הצפה", "לא מקרר בכלל"]),
      1,
    );
  }

  const techCountRow = db
    .prepare("SELECT COUNT(*) AS count FROM technicians")
    .get();
  if (!techCountRow || Number(techCountRow.count) === 0) {
    db.prepare(
      "INSERT INTO technicians (name, specialty, zone_group, active) VALUES (?, ?, ?, ?)",
    ).run("טכנאי 1 — התקנות", "התקנות", "חולון / בת ים / ראשל״צ", 1);
    db.prepare(
      "INSERT INTO technicians (name, specialty, zone_group, active) VALUES (?, ?, ?, ?)",
    ).run("טכנאי 2 — תקלות", "תקלות", "ת״א / רמת גן / גבעתיים", 1);
  }

  saveToDisk();
}

export default db;
