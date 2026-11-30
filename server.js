const express = require("express");
const crypto = require("crypto");
const { Pool } = require("pg");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: "25mb" }));
app.use(express.static(__dirname));

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: false } : false
});

const DEFAULT_ADMIN_CODE = process.env.ADMIN_CODE || "NADLAN0105";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const activeSessions = new Map();

function hashSecret(secret) {
  return crypto.createHash("sha256").update(String(secret)).digest("hex");
}

function createAdminSession() {
  const token = crypto.randomBytes(32).toString("hex");
  activeSessions.set(token, { expiresAt: Date.now() + SESSION_TTL_MS });
  return token;
}

function isAdminAuthorized(req) {
  const token = String(req.headers["x-admin-token"] || "").trim();
  if (!token) return false;
  const session = activeSessions.get(token);
  if (!session) return false;
  if (Date.now() > session.expiresAt) {
    activeSessions.delete(token);
    return false;
  }
  return true;
}

function requireAdmin(req, res, next) {
  if (!isAdminAuthorized(req)) {
    return res.status(401).json({ error: "غير مصرح: يرجى تسجيل الدخول إلى قسم الإدارة أولاً." });
  }
  return next();
}

async function initDatabase() {
  if (!process.env.DATABASE_URL) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS bookings (
      id TEXT PRIMARY KEY,
      pnr TEXT NOT NULL,
      first_name TEXT NOT NULL,
      last_name TEXT NOT NULL,
      destination TEXT NOT NULL,
      passengers JSONB NOT NULL DEFAULT '[]'::jsonb,
      notes TEXT NOT NULL DEFAULT '',
      stations JSONB NOT NULL DEFAULT '[]'::jsonb,
      vouchers JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_settings (
      key TEXT PRIMARY KEY,
      value_hash TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const existing = await pool.query(
    `SELECT value_hash FROM admin_settings WHERE key = 'admin_code_hash' LIMIT 1`
  );
  if (!existing.rows.length) {
    await pool.query(
      `INSERT INTO admin_settings (key, value_hash) VALUES ('admin_code_hash', $1)
       ON CONFLICT (key) DO NOTHING`,
      [hashSecret(DEFAULT_ADMIN_CODE)]
    );
  }
}

async function verifyAdminCodeInDb(enteredCode) {
  const cleanCode = String(enteredCode || "").trim();
  if (!cleanCode) return false;

  if (process.env.DATABASE_URL) {
    const res = await pool.query(
      `SELECT value_hash FROM admin_settings WHERE key = 'admin_code_hash' LIMIT 1`
    );
    if (res.rows.length) {
      return res.rows[0].value_hash === hashSecret(cleanCode);
    }
  }
  return cleanCode === DEFAULT_ADMIN_CODE;
}

app.post("/api/admin/login", async (req, res) => {
  try {
    const ok = await verifyAdminCodeInDb(req.body?.code);
    if (!ok) {
      return res.status(401).json({ error: "رمز الإدارة غير صحيح." });
    }
    const token = createAdminSession();
    return res.json({ ok: true, token });
  } catch (err) {
    console.error("Admin login error:", err);
    return res.status(500).json({ error: "تعذر التحقق من رمز الإدارة." });
  }
});

app.post("/api/admin/change-code", requireAdmin, async (req, res) => {
  try {
    const newCode = String(req.body?.newCode || "").trim();
    if (newCode.length < 4) {
      return res.status(400).json({ error: "يجب أن يكون الرمز الجديد 4 أحرف أو أرقام على الأقل." });
    }
    if (!process.env.DATABASE_URL) {
      return res.status(500).json({ error: "قاعدة البيانات غير مفعلة." });
    }
    await pool.query(
      `INSERT INTO admin_settings (key, value_hash, updated_at)
       VALUES ('admin_code_hash', $1, NOW())
       ON CONFLICT (key) DO UPDATE SET value_hash = EXCLUDED.value_hash, updated_at = NOW()`,
      [hashSecret(newCode)]
    );
    return res.json({ ok: true, message: "تم تحديث رمز الإدارة في قاعدة البيانات." });
  } catch (err) {
    console.error("Change admin code error:", err);
    return res.status(500).json({ error: "تعذر تحديث رمز الإدارة." });
  }
});

app.get("/api/bookings", async (req, res) => {
  try {
    if (!process.env.DATABASE_URL) {
      return res.status(500).json({ error: "DATABASE_URL is not configured." });
    }
    const result = await pool.query(
      `SELECT id, pnr, first_name, last_name, destination, passengers, notes, stations, vouchers
       FROM bookings
       ORDER BY created_at DESC`
    );
    const bookings = result.rows.map((r) => ({
      id: r.id,
      pnr: r.pnr,
      firstName: r.first_name,
      lastName: r.last_name,
      destination: r.destination,
      passengers: r.passengers || [],
      notes: r.notes || "",
      stations: r.stations || [],
      vouchers: r.vouchers || {}
    }));
    return res.json({ bookings });
  } catch (err) {
    console.error("GET /api/bookings error:", err);
    return res.status(500).json({ error: "تعذر قراءة الحجوزات من قاعدة البيانات." });
  }
});

app.post("/api/bookings", requireAdmin, async (req, res) => {
  try {
    if (!process.env.DATABASE_URL) {
      return res.status(500).json({ error: "DATABASE_URL is not configured." });
    }
    const b = req.body || {};
    if (!b.id || !b.pnr || !b.firstName || !b.lastName) {
      return res.status(400).json({ error: "بيانات الحجز غير مكتملة." });
    }

    await pool.query(
      `INSERT INTO bookings (id, pnr, first_name, last_name, destination, passengers, notes, stations, vouchers, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8::jsonb, $9::jsonb, NOW())
       ON CONFLICT (id) DO UPDATE SET
         pnr = EXCLUDED.pnr,
         first_name = EXCLUDED.first_name,
         last_name = EXCLUDED.last_name,
         destination = EXCLUDED.destination,
         passengers = EXCLUDED.passengers,
         notes = EXCLUDED.notes,
         stations = EXCLUDED.stations,
         vouchers = EXCLUDED.vouchers,
         updated_at = NOW()`,
      [
        String(b.id),
        String(b.pnr).toUpperCase(),
        String(b.firstName),
        String(b.lastName),
        String(b.destination || "وجهة السفر"),
        JSON.stringify(Array.isArray(b.passengers) ? b.passengers : []),
        String(b.notes || ""),
        JSON.stringify(Array.isArray(b.stations) ? b.stations : []),
        JSON.stringify(b.vouchers && typeof b.vouchers === "object" ? b.vouchers : {})
      ]
    );
    return res.json({ ok: true });
  } catch (err) {
    console.error("POST /api/bookings error:", err);
    return res.status(500).json({ error: "تعذر حفظ الحجز في قاعدة البيانات." });
  }
});

app.delete("/api/bookings/:id", requireAdmin, async (req, res) => {
  try {
    if (!process.env.DATABASE_URL) {
      return res.status(500).json({ error: "DATABASE_URL is not configured." });
    }
    await pool.query(`DELETE FROM bookings WHERE id = $1`, [String(req.params.id)]);
    return res.json({ ok: true });
  } catch (err) {
    console.error("DELETE /api/bookings/:id error:", err);
    return res.status(500).json({ error: "تعذر حذف الحجز من قاعدة البيانات." });
  }
});

initDatabase()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Nadlantours server running on port ${PORT}`);
    });
  })
  .catch((err) => {
    console.error("Database initialization failed:", err);
    app.listen(PORT, () => {
      console.log(`Nadlantours server running on port ${PORT} (DB pending)`);
    });
  });
