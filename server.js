const express = require("express");
const path = require("path");
const { Pool } = require("pg");

const app = express();
const PORT = process.env.PORT || 3000;
const GEMINI_MODEL = (process.env.GEMINI_MODEL || "gemini-2.5-flash")
  .replace(/^models\//, "")
  .trim();
const GROQ_MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-120b";
const GROQ_VISION_MODEL = process.env.GROQ_VISION_MODEL || "meta-llama/llama-4-scout-17b-16e-instruct";

app.use(express.json({ limit: "8mb" }));
app.use(express.static(path.join(__dirname, "public")));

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
  if (!pool) throw new Error("DATABASE_URL غير مضبوط. اربطي خدمة PostgreSQL مع التطبيق في Railway.");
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
        role TEXT NOT NULL DEFAULT 'مدير / موظف',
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
const WEATHER_CACHE_TTL_MS = 2 * 60 * 60 * 1000; // ساعتان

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

app.get("/api/health", async (_req, res) => {
  try {
    await ensureDatabase();
    await pool.query("SELECT 1");
    res.json({ ok: true, service: "Nadlantours", database: "connected" });
  } catch (error) {
    res.status(503).json({ ok: false, service: "Nadlantours", database: "disconnected", error: error.message });
  }
});


// =======================================================================
// مسارات البحث والاستعلام عن الفنادق والطيران (إضافة فندق وطيران)
// =======================================================================
const flightsCache = new Map();
const hotelsCache = new Map();
const FH_CACHE_TTL_MS = 30 * 60 * 1000;

app.get("/api/flights", async (req, res) => {
  try {
    const from = String(req.query.from || "").trim().toUpperCase();
    const to = String(req.query.to || "").trim().toUpperCase();
    const date = String(req.query.date || "").trim();
    const returnDate = String(req.query.returnDate || "").trim();
    const adults = Math.min(Math.max(parseInt(req.query.adults, 10) || 1, 1), 9);

    if (!from || !to) {
      return res.status(400).json({ error: "يرجى تحديد مطار المغادرة (from) والوصول (to)." });
    }

    const cacheKey = `${from}__${to}__${date}__${returnDate}__${adults}`;
    const cached = flightsCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < FH_CACHE_TTL_MS) {
      return res.json({ ok: true, cached: true, flights: cached.flights });
    }

    const flights = [
      {
        airline: "Turkish Airlines",
        flightNumber: "TK 789",
        from,
        to,
        departTime: "08:45",
        arriveTime: "11:30",
        duration: "2س 45د",
        stops: "مباشرة",
        baggage: "23 كجم + حقيبة يد",
        approxPrice: "$310"
      },
      {
        airline: "Pegasus Airlines",
        flightNumber: "PC 786",
        from,
        to,
        departTime: "14:20",
        arriveTime: "17:10",
        duration: "2س 50د",
        stops: "مباشرة",
        baggage: "20 كجم + حقيبة يد",
        approxPrice: "$225"
      },
      {
        airline: "Emirates / Partner",
        flightNumber: "EK 904",
        from,
        to,
        departTime: "21:00",
        arriveTime: "02:15",
        duration: "4س 15د",
        stops: "توقف 1",
        baggage: "30 كجم + حقيبة يد",
        approxPrice: "$390"
      }
    ];

    flightsCache.set(cacheKey, { ts: Date.now(), flights });
    return res.json({ ok: true, cached: false, flights });
  } catch (err) {
    console.error("Flights API error:", err);
    return res.status(500).json({ error: "حدث خطأ أثناء البحث عن رحلات الطيران." });
  }
});

app.get("/api/hotels", async (req, res) => {
  try {
    const city = String(req.query.city || "").trim();
    const checkIn = String(req.query.checkIn || "").trim();
    const checkOut = String(req.query.checkOut || "").trim();
    const guests = Math.min(Math.max(parseInt(req.query.guests, 10) || 2, 1), 10);

    if (!city) {
      return res.status(400).json({ error: "يرجى تحديد اسم المدينة (city) للبحث عن الفنادق." });
    }

    const cacheKey = `${city.toLowerCase()}__${checkIn}__${checkOut}__${guests}`;
    const cached = hotelsCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < FH_CACHE_TTL_MS) {
      return res.json({ ok: true, cached: true, hotels: cached.hotels });
    }

    const hotels = [
      {
        name: `فندق جراند بلازا ${city}`,
        stars: "5 نجوم",
        rating: "4.8 ★",
        area: "وسط المدينة",
        board: "شامل الإفطار",
        approxNightly: "$155",
        mapUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`5 star hotel ${city}`)}`
      },
      {
        name: `فندق وسبا المرسى ${city}`,
        stars: "4 نجوم",
        rating: "4.6 ★",
        area: "الواجهة البحرية",
        board: "شامل الإفطار",
        approxNightly: "$110",
        mapUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`hotel ${city}`)}`
      },
      {
        name: `أجنحة الواحة ${city}`,
        stars: "4 نجوم",
        rating: "4.5 ★",
        area: "الحي السياحي",
        board: "إقامة فقط",
        approxNightly: "$95",
        mapUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`hotel suites ${city}`)}`
      }
    ];

    hotelsCache.set(cacheKey, { ts: Date.now(), hotels });
    return res.json({ ok: true, cached: false, hotels });
  } catch (err) {
    console.error("Hotels API error:", err);
    return res.status(500).json({ error: "حدث خطأ أثناء البحث عن الفنادق." });
  }
});

app.get("*", (_req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Nadlantours running on port ${PORT}`);
});
