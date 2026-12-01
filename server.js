const express = require("express");
const path = require("path");
const { Pool } = require("pg");
const crypto = require("crypto");
const fs = require("fs");

const app = express();
const PORT = process.env.PORT || 3000;
const GEMINI_MODEL = (process.env.GEMINI_MODEL || "gemini-2.5-flash")
  .replace(/^models\//, "")
  .trim();
const GROQ_MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-120b";
const GROQ_VISION_MODEL = process.env.GROQ_VISION_MODEL || "meta-llama/llama-4-scout-17b-16e-instruct";

app.use(express.json({ limit: "12mb" }));
app.use(express.static(path.join(__dirname, "public")));
app.use(express.static(__dirname));

const pool = process.env.DATABASE_URL
  ? new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.PGSSLMODE === "disable" ? false : { rejectUnauthorized: false },
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000
    })
  : null;

let databaseReady;
async function ensureDatabase() {
  if (!pool) {
    throw new Error("DATABASE_URL غير مضبوط. اربط خدمة PostgreSQL مع التطبيق في Railway.");
  }
  if (!databaseReady) {
    databaseReady = pool.query(`
      CREATE TABLE IF NOT EXISTS bookings (
        id TEXT PRIMARY KEY,
        pnr TEXT NOT NULL,
        booking_data JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS bookings_pnr_idx ON bookings (pnr);

      CREATE TABLE IF NOT EXISTS admin_users (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        display_name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'staff',
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        password_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `).catch((error) => {
      databaseReady = null;
      throw error;
    });
  }
  await databaseReady;
}

const weatherCache = new Map();
const WEATHER_CACHE_TTL_MS = 2 * 60 * 60 * 1000;

function mapWeatherCodeToArabic(code) {
  if (code === 0) return "صافٍ";
  if ([1, 2].includes(code)) return "غائم جزئياً";
  if (code === 3) return "غائم";
  if ([45, 48].includes(code)) return "ضباب";
  if ([51, 53, 55, 61, 63, 80, 81].includes(code)) return "زخات خفيفة إلى متوسطة";
  if ([65, 82].includes(code)) return "أمطار غزيرة";
  if ([71, 73, 75, 77, 85, 86].includes(code)) return "ثلوج";
  if ([95, 96, 99].includes(code)) return "عواصف رعدية";
  return "متقلب";
}

app.get("/api/weather", async (req, res) => {
  try {
    const city = String(req.query.city || "").trim();
    if (!city) {
      return res.status(400).json({ error: "يرجى تحديد اسم المدينة (city)." });
    }

    const cacheKey = city.toLowerCase();
    const cached = weatherCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < WEATHER_CACHE_TTL_MS) {
      return res.json({ ok: true, cached: true, ...cached.data });
    }

    const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=ar&format=json`;
    const geoRes = await fetch(geoUrl);
    const geoData = await geoRes.json().catch(() => ({}));
    const place = geoData?.results?.[0];

    if (!place) {
      return res.status(404).json({ error: `لم يتم العثور على مدينة باسم "${city}".` });
    }

    const forecastUrl =
      `https://api.open-meteo.com/v1/forecast` +
      `?latitude=${place.latitude}` +
      `&longitude=${place.longitude}` +
      `&daily=weathercode,temperature_2m_max,temperature_2m_min` +
      `&timezone=auto&forecast_days=5`;

    const forecastRes = await fetch(forecastUrl);
    const forecastData = await forecastRes.json().catch(() => ({}));
    const daily = forecastData?.daily;

    if (!daily || !Array.isArray(daily.time)) {
      return res.status(502).json({ error: "تعذر جلب توقعات الطقس من المزود." });
    }

    const days = daily.time.map((date, idx) => {
      const code = daily.weathercode?.[idx];
      return {
        date,
        maxTemp: Math.round(daily.temperature_2m_max?.[idx]),
        minTemp: Math.round(daily.temperature_2m_min?.[idx]),
        condition: mapWeatherCodeToArabic(code),
        code
      };
    });

    const payload = {
      city: place.name,
      country: place.country || "",
      days
    };

    weatherCache.set(cacheKey, { ts: Date.now(), data: payload });
    return res.json({ ok: true, cached: false, ...payload });
  } catch (error) {
    console.error("Weather API error:", error);
    return res.status(500).json({ error: "حدث خطأ أثناء جلب بيانات الطقس." });
  }
});

const ratesCache = new Map();
const RATES_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

app.get("/api/rates", async (req, res) => {
  try {
    const base = String(req.query.from || "EUR").trim().toUpperCase();
    const toList = String(req.query.to || "USD,ILS")
      .split(",")
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);

    const cacheKey = `${base}__${toList.join(",")}`;
    const cached = ratesCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < RATES_CACHE_TTL_MS) {
      return res.json({ ok: true, cached: true, base, rates: cached.rates });
    }

    const apiRes = await fetch(`https://open.er-api.com/v6/latest/${encodeURIComponent(base)}`);
    const apiData = await apiRes.json().catch(() => ({}));
    if (!apiRes.ok || apiData?.result !== "success" || !apiData?.rates) {
      return res.status(502).json({ error: "تعذر جلب أسعار الصرف حالياً." });
    }

    const rates = {};
    for (const code of toList) {
      if (typeof apiData.rates[code] === "number") {
        rates[code] = apiData.rates[code];
      }
    }

    ratesCache.set(cacheKey, { ts: Date.now(), rates });
    return res.json({ ok: true, cached: false, base, rates });
  } catch (error) {
    console.error("Rates API error:", error);
    return res.status(500).json({ error: "حدث خطأ أثناء جلب أسعار الصرف." });
  }
});

const halalCache = new Map();
const HALAL_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

async function fetchHalalRestaurantsFromAI(city, limit, mode = "halal", query = "") {
  const geminiKey = process.env.GEMINI_API_KEY;
  const groqKey = process.env.GROQ_API_KEY;
  if (!geminiKey && !groqKey) return null;

  const isArabicMode = mode === "arabic" || /arabic|عربي|عربية/i.test(query);
  const prompt = isArabicMode
    ? `أعطني قائمة بأشهر ${limit} مطاعم عربية حقيقية وموثوقة ومفتوحة حالياً للسياح في مدينة "${city}".
أعد النتيجة بصيغة JSON فقط بدون أي شرح إضافي بالشكل التالي:
{
  "restaurants": [
    { "name": "اسم المطعم العربي", "rating": "4.7 ★", "cuisine": "مأكولات عربية أو شامي أو لبناني", "address": "العنوان أو الحي في ${city}", "isArabic": true }
  ]
}`
    : `أعطني قائمة بأشهر ${limit} مطاعم حلال حقيقية وموثوقة ومفتوحة حالياً للسياح في مدينة "${city}".
أعد النتيجة بصيغة JSON فقط بدون أي شرح إضافي بالشكل التالي:
{
  "restaurants": [
    { "name": "اسم المطعم الحلال", "rating": "4.7 ★", "cuisine": "نوع المطبخ الفعلي", "address": "العنوان أو الحي في ${city}", "isArabic": false }
  ]
}`;

  const geminiBody = {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: { responseMimeType: "application/json", temperature: 0.2 }
  };

  let rawText = "";
  if (geminiKey) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(geminiKey)}`;
      const gRes = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(geminiBody)
      });
      const gData = await gRes.json().catch(() => ({}));
      if (gRes.ok) {
        rawText = gData?.candidates?.[0]?.content?.parts?.[0]?.text || "";
      }
    } catch (_) {}
  }

  if (!rawText && groqKey) {
    const groqRes = await callGroqFallback(geminiBody, groqKey);
    if (groqRes.ok) {
      rawText = groqRes.geminiFormatted?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    }
  }

  if (!rawText) return null;

  try {
    const cleaned = rawText.replace(/```json|```/gi, "").trim();
    const parsed = JSON.parse(cleaned);
    const list = Array.isArray(parsed?.restaurants) ? parsed.restaurants : [];
    if (!list.length) return null;

    return list.slice(0, limit).map((item, idx) => {
      const name = String(item?.name || (isArabicMode ? `مطعم عربي ${idx + 1}` : `مطعم حلال ${idx + 1}`)).trim();
      const address = String(item?.address || item?.cuisine || city).trim();
      const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name} ${address} ${city}`)}`;
      return {
        name,
        rating: String(item?.rating || "4.6 ★").trim(),
        cuisine: String(item?.cuisine || (isArabicMode ? "مأكولات عربية" : "مأكولات حلال")).trim(),
        address,
        isArabic: Boolean(isArabicMode || item?.isArabic === true),
        mapUrl
      };
    });
  } catch (_) {
    return null;
  }
}

app.get("/api/halal-restaurants", async (req, res) => {
  try {
    const city = String(req.query.city || "").trim();
    const mode = String(req.query.mode || "").trim().toLowerCase();
    const query = String(req.query.query || (mode === "arabic" ? "arabic restaurant" : "halal restaurant")).trim() || "halal restaurant";
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 5, 1), 15);

    if (!city) {
      return res.status(400).json({ error: "يرجى تحديد اسم المدينة (city)." });
    }

    const cacheKey = `${city.toLowerCase()}__${mode || "default"}__${query.toLowerCase()}__${limit}`;
    const cached = halalCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < HALAL_CACHE_TTL_MS) {
      return res.json({ ok: true, cached: true, source: cached.source || "cache", restaurants: cached.restaurants });
    }

    const aiRestaurants = await fetchHalalRestaurantsFromAI(city, limit, mode, query);
    if (aiRestaurants && aiRestaurants.length > 0) {
      halalCache.set(cacheKey, { ts: Date.now(), source: "ai", restaurants: aiRestaurants });
      return res.json({ ok: true, cached: false, source: "ai", restaurants: aiRestaurants });
    }

    return res.status(503).json({ error: "تعذر جلب المطاعم حالياً." });
  } catch (error) {
    console.error("Halal restaurants route error:", error);
    return res.status(500).json({ error: "حدث خطأ أثناء جلب المطاعم." });
  }
});

const activitiesCache = new Map();
const ACTIVITIES_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

app.get("/api/activities", async (req, res) => {
  try {
    const city = String(req.query.city || "").trim();
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 5, 1), 5);
    if (!city) {
      return res.status(400).json({ error: "يرجى تحديد اسم المدينة (city)." });
    }

    const cacheKey = `${city.toLowerCase()}__${limit}`;
    const cached = activitiesCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < ACTIVITIES_CACHE_TTL_MS) {
      return res.json({ ok: true, cached: true, activities: cached.activities });
    }

    const defaults = [
      { name: `رحلة بحرية أو قارب في ${city}`, rating: "4.8 ★", area: "الواجهة البحرية", desc: "جولة بحرية ممتعة لاستكشاف الساحل والمعالم القريبة." },
      { name: `جولة في البلدة القديمة والأحياء التاريخية في ${city}`, rating: "4.8 ★", area: "وسط المدينة", desc: "استكشاف الطابع المعماري والثقافي للمدينة." },
      { name: `زيارة أبرز المتاحف والمعارض في ${city}`, rating: "4.7 ★", area: "المراكز الثقافية", desc: "تجربة ثقافية وفنية غنية تناسب مختلف الأعمار." },
      { name: `صعود أعلى نقطة إطلالة بانورامية في ${city}`, rating: "4.9 ★", area: "المرتفعات", desc: "مشاهدة بانورامية شاملة لمعالم المدينة." },
      { name: `نزهة في الحدائق والمتنزهات المفتوحة في ${city}`, rating: "4.7 ★", area: "الحدائق العامة", desc: "مساحات خضراء وأنشطة خارجية مريحة." }
    ].slice(0, limit).map((item) => ({
      ...item,
      mapUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${item.name} ${city}`)}`
    }));

    activitiesCache.set(cacheKey, { ts: Date.now(), activities: defaults });
    return res.json({ ok: true, cached: false, activities: defaults });
  } catch (error) {
    console.error("Activities API error:", error);
    return res.status(500).json({ error: "حدث خطأ أثناء جلب الفعاليات السياحية." });
  }
});

function hashAdminPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(String(password || ""), salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

function verifyAdminPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(":")) return false;
  const [salt, keyHex] = storedHash.split(":");
  const keyBuf = Buffer.from(keyHex, "hex");
  const derivedBuf = crypto.scryptSync(String(password || ""), salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

async function ensureDefaultAdminAccount() {
  await ensureDatabase();
  const existing = await pool.query("SELECT id FROM admin_users LIMIT 1");
  if (existing.rowCount === 0) {
    const defaultUser = (process.env.ADMIN_USERNAME || "admin").trim().toLowerCase();
    const defaultPass = process.env.ADMIN_PASSWORD || "Nadlan@2026";
    const defaultName = process.env.ADMIN_DISPLAY_NAME || "المدير العام";
    await pool.query(
      `INSERT INTO admin_users (id, username, display_name, role, is_active, password_hash)
       VALUES ($1, $2, $3, 'admin', TRUE, $4)
       ON CONFLICT (username) DO NOTHING`,
      ["usr-admin-root", defaultUser, defaultName, hashAdminPassword(defaultPass)]
    );
  }
}

app.post("/api/auth/login", async (req, res) => {
  try {
    await ensureDefaultAdminAccount();
    const username = String(req.body?.username || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    if (!username || !password) {
      return res.status(400).json({ error: "يرجى إدخال اسم المستخدم وكلمة المرور." });
    }
    const result = await pool.query(
      "SELECT id, username, display_name, role, is_active, password_hash FROM admin_users WHERE LOWER(username) = $1 LIMIT 1",
      [username]
    );
    const userRow = result.rows[0];
    if (!userRow || !verifyAdminPassword(password, userRow.password_hash)) {
      return res.status(401).json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة." });
    }
    if (userRow.is_active === false) {
      return res.status(403).json({ error: "هذا الحساب معطّل حالياً." });
    }
    return res.json({
      ok: true,
      user: {
        id: userRow.id,
        username: userRow.username,
        displayName: userRow.display_name,
        role: userRow.role,
        isActive: userRow.is_active !== false
      }
    });
  } catch (error) {
    console.error("Login error:", error);
    return res.status(500).json({ error: "حدث خطأ أثناء تسجيل الدخول." });
  }
});

app.get("/api/users", async (_req, res) => {
  try {
    await ensureDefaultAdminAccount();
    const result = await pool.query(
      "SELECT id, username, display_name, role, is_active, created_at FROM admin_users ORDER BY created_at ASC"
    );
    return res.json({
      ok: true,
      users: result.rows.map((r) => ({
        id: r.id,
        username: r.username,
        displayName: r.display_name,
        role: r.role,
        isActive: r.is_active !== false,
        createdAt: r.created_at
      }))
    });
  } catch (error) {
    console.error("Users list error:", error);
    return res.status(500).json({ error: "تعذر جلب الحسابات." });
  }
});

app.post("/api/users", async (req, res) => {
  try {
    await ensureDefaultAdminAccount();
    const username = String(req.body?.username || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    const displayName = String(req.body?.displayName || username).trim();
    const role = String(req.body?.role || "staff").trim();
    const isActive = req.body?.isActive !== false;

    if (!username || !password) {
      return res.status(400).json({ error: "اسم المستخدم وكلمة المرور مطلوبان." });
    }
    if (password.length < 4) {
      return res.status(400).json({ error: "كلمة المرور يجب أن تكون 4 أحرف على الأقل." });
    }

    const dup = await pool.query("SELECT id FROM admin_users WHERE LOWER(username) = $1 LIMIT 1", [username]);
    if (dup.rowCount > 0) {
      return res.status(409).json({ error: "اسم المستخدم مستخدم مسبقاً." });
    }

    const id = "usr-" + crypto.randomBytes(6).toString("hex");
    await pool.query(
      `INSERT INTO admin_users (id, username, display_name, role, is_active, password_hash)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, username, displayName, role, isActive, hashAdminPassword(password)]
    );

    return res.json({
      ok: true,
      user: { id, username, displayName, role, isActive }
    });
  } catch (error) {
    console.error("Create user error:", error);
    return res.status(500).json({ error: "تعذر إنشاء الحساب." });
  }
});

app.patch("/api/users/:id", async (req, res) => {
  try {
    await ensureDefaultAdminAccount();
    const { id } = req.params;
    const found = await pool.query("SELECT * FROM admin_users WHERE id = $1 LIMIT 1", [id]);
    const current = found.rows[0];
    if (!current) return res.status(404).json({ error: "الحساب غير موجود." });

    const nextUsername = req.body?.username ? String(req.body.username).trim().toLowerCase() : current.username;
    const nextDisplayName = req.body?.displayName ? String(req.body.displayName).trim() : current.display_name;
    const nextRole = req.body?.role ? String(req.body.role).trim() : current.role;
    const nextActive = typeof req.body?.isActive === "boolean" ? req.body.isActive : current.is_active;
    const nextPasswordHash = req.body?.password ? hashAdminPassword(req.body.password) : current.password_hash;

    await pool.query(
      `UPDATE admin_users
       SET username = $1, display_name = $2, role = $3, is_active = $4, password_hash = $5
       WHERE id = $6`,
      [nextUsername, nextDisplayName, nextRole, nextActive, nextPasswordHash, id]
    );

    return res.json({
      ok: true,
      user: {
        id,
        username: nextUsername,
        displayName: nextDisplayName,
        role: nextRole,
        isActive: nextActive
      }
    });
  } catch (error) {
    console.error("Update user error:", error);
    return res.status(500).json({ error: "تعذر تعديل الحساب." });
  }
});

app.delete("/api/users/:id", async (req, res) => {
  try {
    await ensureDefaultAdminAccount();
    const countRes = await pool.query("SELECT COUNT(*)::int AS cnt FROM admin_users");
    if ((countRes.rows[0]?.cnt || 0) <= 1) {
      return res.status(400).json({ error: "يجب الإبقاء على حساب واحد على الأقل في النظام." });
    }
    const delRes = await pool.query("DELETE FROM admin_users WHERE id = $1", [req.params.id]);
    if (!delRes.rowCount) {
      return res.status(404).json({ error: "الحساب غير موجود." });
    }
    return res.json({ ok: true });
  } catch (error) {
    console.error("Delete user error:", error);
    return res.status(500).json({ error: "تعذر حذف الحساب." });
  }
});

app.get("/api/health", async (_req, res) => {
  try {
    await ensureDatabase();
    await pool.query("SELECT 1");
    res.json({ ok: true, service: "Nadlantours", database: "connected" });
  } catch (error) {
    res.status(503).json({ ok: false, service: "Nadlantours", database: "disconnected", error: error.message });
  }
});

app.get("/api/bookings", async (_req, res) => {
  try {
    await ensureDatabase();
    const result = await pool.query(
      "SELECT booking_data FROM bookings ORDER BY created_at DESC, id DESC"
    );
    res.json({ bookings: result.rows.map((row) => row.booking_data) });
  } catch (error) {
    console.error("Bookings read error:", error);
    res.status(503).json({ error: "تعذر قراءة الحجوزات من قاعدة البيانات." });
  }
});

app.post("/api/bookings", async (req, res) => {
  try {
    await ensureDatabase();
    const booking = req.body;
    if (!booking || typeof booking !== "object" || Array.isArray(booking)) {
      return res.status(400).json({ error: "بيانات الحجز غير صالحة." });
    }
    const id = String(booking.id || "").trim();
    const pnr = String(booking.pnr || "").trim().toUpperCase();
    if (!id || !pnr || !booking.firstName || !booking.lastName) {
      return res.status(400).json({ error: "يرجى إدخال رقم الحجز واسم الزبون." });
    }
    const existingRow = await pool.query("SELECT booking_data FROM bookings WHERE id = $1 LIMIT 1", [id]);
    const prevData = existingRow.rows[0]?.booking_data || {};
    const actor = String(booking.updatedBy || booking.createdBy || prevData.createdBy || "الإدارة").trim();
    const saved = {
      ...booking,
      id,
      pnr,
      createdBy: prevData.createdBy || booking.createdBy || actor,
      updatedBy: actor
    };
    await pool.query(
      `INSERT INTO bookings (id, pnr, booking_data)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (id) DO UPDATE SET
         pnr = EXCLUDED.pnr,
         booking_data = EXCLUDED.booking_data,
         updated_at = NOW()`,
      [id, pnr, JSON.stringify(saved)]
    );
    res.json({ ok: true, booking: saved });
  } catch (error) {
    console.error("Booking save error:", error);
    res.status(500).json({ error: "تعذر حفظ الحجز في قاعدة البيانات." });
  }
});

app.delete("/api/bookings/:id", async (req, res) => {
  try {
    await ensureDatabase();
    const result = await pool.query("DELETE FROM bookings WHERE id = $1", [req.params.id]);
    if (!result.rowCount) return res.status(404).json({ error: "الحجز غير موجود." });
    res.json({ ok: true });
  } catch (error) {
    console.error("Booking delete error:", error);
    res.status(500).json({ error: "تعذر حذف الحجز من قاعدة البيانات." });
  }
});

function buildGroqMessagesFromGeminiBody(body) {
  const messages = [];
  const systemText = body?.systemInstruction?.parts
    ?.map((p) => (typeof p?.text === "string" ? p.text : ""))
    .filter(Boolean)
    .join("\n")
    .trim();

  if (systemText) {
    messages.push({ role: "system", content: systemText });
  }

  let hasPdf = false;
  let hasImage = false;

  const contents = Array.isArray(body?.contents) ? body.contents : [];
  for (const turn of contents) {
    const role = turn?.role === "model" ? "assistant" : "user";
    const parts = Array.isArray(turn?.parts) ? turn.parts : [];
    const contentParts = [];

    for (const part of parts) {
      if (typeof part?.text === "string" && part.text.trim()) {
        contentParts.push({ type: "text", text: part.text });
      } else if (part?.inlineData?.data && part?.inlineData?.mimeType) {
        const mime = String(part.inlineData.mimeType).toLowerCase();
        if (mime.includes("pdf")) {
          hasPdf = true;
        } else if (mime.startsWith("image/")) {
          hasImage = true;
          contentParts.push({
            type: "image_url",
            image_url: {
              url: `data:${part.inlineData.mimeType};base64,${part.inlineData.data}`
            }
          });
        }
      }
    }

    if (contentParts.length === 1 && contentParts[0].type === "text") {
      messages.push({ role, content: contentParts[0].text });
    } else if (contentParts.length > 0) {
      messages.push({ role, content: contentParts });
    }
  }

  const firstNonSystemIdx = messages.findIndex((m) => m.role !== "system");
  if (firstNonSystemIdx !== -1 && messages[firstNonSystemIdx].role === "assistant") {
    messages.splice(firstNonSystemIdx, 1);
  }

  const wantsJson = body?.generationConfig?.responseMimeType === "application/json";
  return { messages, hasPdf, hasImage, wantsJson };
}

async function callGroqFallback(body, groqApiKey) {
  const { messages, hasPdf, hasImage, wantsJson } = buildGroqMessagesFromGeminiBody(body);
  if (hasPdf || !messages.length) {
    return { ok: false, reason: hasPdf ? "PDF غير مدعوم مباشرة في Groq" : "محتوى فارغ" };
  }

  const modelToUse = hasImage ? GROQ_VISION_MODEL : GROQ_MODEL;
  const payload = {
    model: modelToUse,
    messages,
    temperature: 0.3
  };
  if (wantsJson && !hasImage) {
    payload.response_format = { type: "json_object" };
  }

  const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${groqApiKey}`
    },
    body: JSON.stringify(payload)
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    return { ok: false, reason: data?.error?.message || `Groq HTTP ${response.status}` };
  }

  const text = data?.choices?.[0]?.message?.content || "";
  if (!text) {
    return { ok: false, reason: "رد فارغ من Groq" };
  }

  return {
    ok: true,
    provider: "groq",
    geminiFormatted: {
      candidates: [
        {
          content: {
            role: "model",
            parts: [{ text }]
          }
        }
      ]
    }
  };
}

app.post("/api/gemini", async (req, res) => {
  const geminiKey = process.env.GEMINI_API_KEY;
  const groqKey = process.env.GROQ_API_KEY;
  if (!geminiKey && !groqKey) {
    return res.status(503).json({
      error: "المساعد الذكي غير مفعّل. أضف GEMINI_API_KEY أو GROQ_API_KEY في متغيرات Railway."
    });
  }

  let geminiErrorMsg = "تعذر الاتصال بخدمة Gemini.";
  let shouldFallbackToGroq = !geminiKey;

  if (geminiKey) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(geminiKey)}`;
    const bodyStr = JSON.stringify(req.body);

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: bodyStr
      });
      const data = await response.json().catch(() => ({}));

      if (response.ok) {
        return res.json(data);
      }

      geminiErrorMsg = data?.error?.message || `Gemini HTTP ${response.status}`;
      if (response.status === 400 || response.status === 404 || response.status === 429 || response.status >= 500) {
        shouldFallbackToGroq = true;
      } else {
        return res.status(response.status).json({ error: geminiErrorMsg });
      }
    } catch (error) {
      shouldFallbackToGroq = true;
    }
  }

  if (shouldFallbackToGroq && groqKey) {
    const groqResult = await callGroqFallback(req.body, groqKey);
    if (groqResult.ok) {
      return res.json(groqResult.geminiFormatted);
    }
    return res.status(429).json({
      error: `تعذر إتمام الطلب عبر Gemini (${geminiErrorMsg}) و Groq (${groqResult.reason}).`
    });
  }

  return res.status(429).json({ error: geminiErrorMsg });
});

let quotesTableReady;
async function ensureQuotesTable() {
  await ensureDatabase();
  if (!quotesTableReady) {
    quotesTableReady = pool.query(`
      CREATE TABLE IF NOT EXISTS quotes (
        id TEXT PRIMARY KEY,
        quote_code TEXT NOT NULL,
        customer_name TEXT NOT NULL,
        destination TEXT,
        quote_data JSONB NOT NULL,
        created_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS quotes_code_idx ON quotes (quote_code);
    `).catch((err) => {
      quotesTableReady = null;
      throw err;
    });
  }
  await quotesTableReady;
}

app.get("/api/quotes", async (_req, res) => {
  try {
    await ensureQuotesTable();
    const result = await pool.query(
      "SELECT quote_data FROM quotes ORDER BY created_at DESC, id DESC"
    );
    res.json({ ok: true, quotes: result.rows.map((r) => r.quote_data) });
  } catch (error) {
    console.error("Quotes read error:", error);
    res.status(503).json({ error: "تعذر قراءة عروض الأسعار من قاعدة البيانات." });
  }
});

app.post("/api/quotes", async (req, res) => {
  try {
    await ensureQuotesTable();
    const quote = req.body;
    if (!quote || typeof quote !== "object" || Array.isArray(quote)) {
      return res.status(400).json({ error: "بيانات عرض السعر غير صالحة." });
    }
    const id = String(quote.id || ("q-" + Date.now())).trim();
    const quoteCode = String(quote.quoteCode || ("QT-" + Math.floor(1000 + Math.random() * 9000))).trim().toUpperCase();
    const customerName = String(quote.customerName || "زبون ندلان تورز").trim();
    const destination = String(quote.destination || "").trim();
    const createdBy = String(quote.createdBy || "الإدارة").trim();

    const saved = {
      ...quote,
      id,
      quoteCode,
      customerName,
      destination,
      createdBy,
      updatedAt: new Date().toISOString()
    };

    await pool.query(
      `INSERT INTO quotes (id, quote_code, customer_name, destination, quote_data, created_by)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6)
       ON CONFLICT (id) DO UPDATE SET
         quote_code = EXCLUDED.quote_code,
         customer_name = EXCLUDED.customer_name,
         destination = EXCLUDED.destination,
         quote_data = EXCLUDED.quote_data,
         updated_at = NOW()`,
      [id, quoteCode, customerName, destination, JSON.stringify(saved), createdBy]
    );

    res.json({ ok: true, quote: saved });
  } catch (error) {
    console.error("Quote save error:", error);
    res.status(500).json({ error: "تعذر حفظ عرض السعر في قاعدة البيانات." });
  }
});

app.delete("/api/quotes/:id", async (req, res) => {
  try {
    await ensureQuotesTable();
    const result = await pool.query("DELETE FROM quotes WHERE id = $1", [req.params.id]);
    if (!result.rowCount) return res.status(404).json({ error: "عرض السعر غير موجود." });
    res.json({ ok: true });
  } catch (error) {
    console.error("Quote delete error:", error);
    res.status(500).json({ error: "تعذر حذف عرض السعر من قاعدة البيانات." });
  }
});

app.get("*", (_req, res) => {
  const indexInRoot = path.join(__dirname, "index.html");
  const indexInPublic = path.join(__dirname, "public", "index.html");
  if (fs.existsSync(indexInRoot)) {
    return res.sendFile(indexInRoot);
  }
  return res.sendFile(indexInPublic);
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Nadlantours running on port ${PORT}`);
});

process.on("SIGTERM", async () => {
  if (pool) await pool.end().catch(() => {});
  process.exit(0);
});
