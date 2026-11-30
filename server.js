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

    // 1) تحويل اسم المدينة إلى إحداثيات (خط عرض وطول)
    const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=ar&format=json`;
    const geoRes = await fetch(geoUrl);
    const geoData = await geoRes.json().catch(() => ({}));
    const place = geoData?.results?.[0];

    if (!place) {
      return res.status(404).json({ error: `لم يتم العثور على مدينة باسم "${city}".` });
    }

    // 2) جلب توقعات الطقس لـ 5 أيام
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
const RATES_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 ساعات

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
const HALAL_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 ساعات

function extractJsonArrayOrObjectFromText(rawText) {
  if (!rawText) return null;
  const cleaned = String(rawText).replace(/```json|```/gi, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch (_) {
    const objMatch = cleaned.match(/\{[\s\S]*\}/);
    if (objMatch) {
      try {
        return JSON.parse(objMatch[0]);
      } catch (__) {
        return null;
      }
    }
    return null;
  }
}

async function fetchVerifiedRestaurantsFromGeminiSearch(city, limit = 10, mode = "all", query = "") {
  const geminiKey = process.env.GEMINI_API_KEY;
  if (!geminiKey) return null;

  const isArabicOnly = mode === "arabic" || (/arabic|عربي|عربية/i.test(query) && mode !== "halal");
  const isHalalOnly = mode === "halal";

  let focusInstruction = "";
  if (isArabicOnly) {
    focusInstruction = `ابحث في بحث Google الحي عن مطاعم عربية حقيقية ومشهورة ومفتوحة حالياً في مدينة "${city}" (مطبخ عربي، شامي، لبناني، سوري، فلسطيني، مصري، يمني، مغربي، عراقي).
ممنوع تماماً إدراج أي مطعم هندي أو تايلندي أو صيني أو تركي أو إيطالي أو برجر في هذه القائمة.`;
  } else if (isHalalOnly) {
    focusInstruction = `ابحث في بحث Google الحي عن مطاعم حلال حقيقية ومشهورة ومفتوحة حالياً في مدينة "${city}" (مطاعم حاصلة على شهادة حلال أو معروفة بتقديم طعام حلال للسياح المسلمين).`;
  } else {
    focusInstruction = `ابحث في بحث Google الحي عن قائمة مرتبة من المطاعم الحقيقية والمفتوحة حالياً في مدينة "${city}":
1. ابدأ أولاً بالمطاعم العربية الحقيقية (عربي، شامي، لبناني، سوري، فلسطيني، مصري، يمني، مغربي، عراقي) وضع لها "isArabic": true.
2. بعد المطاعم العربية مباشرة، أضف أشهر المطاعم الحلال المفتوحة في "${city}" وضع لها "isArabic": false.`;
  }

  const prompt = `${focusInstruction}

شروط صارمة جداً لمنع الأسماء الوهمية:
- اعتمد فقط على نتائج بحث Google الحية والخرائط (Google Maps / TripAdvisor).
- ممنوع تماماً تأليف أو اختراع أي اسم مطعم غير موجود فعلياً على أرض الواقع في "${city}".
- إذا لم تجد إلا 3 أو 4 مطاعم حقيقية ومؤكدة في "${city}"، أرجع الموجود فعلياً فقط ولا تكمل القائمة بأسماء وهمية.
- اكتب حقل "name" بالاسم الرسمي الحقيقي للمطعم كما يظهر على خرائط Google (بالإنجليزية أو اللغة المحلية للمدينة، ويمكن إضافة الاسم العربي بين قوسين فقط إن وجد).
- استبعد أي مطعم مغلق نهائياً (Permanently Closed).

أعد النتيجة بصيغة JSON فقط بدون أي نص إضافي:
{
  "restaurants": [
    {
      "name": "الاسم الرسمي الحقيقي على Google Maps",
      "rating": "4.6 ★",
      "cuisine": "نوع المطبخ الحقيقي بالعربية (مثل: مطعم لبناني / مشاوي عربية / مطعم هندي حلال)",
      "address": "الحي أو الشارع الفعلي في ${city}",
      "isArabic": true
    }
  ]
}
الحد الأقصى للنتائج: ${limit}.`;

  const geminiBody = {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    tools: [{ google_search: {} }],
    generationConfig: {
      temperature: 0.1
    }
  };

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(geminiKey)}`;
    const gRes = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(geminiBody)
    });
    const gData = await gRes.json().catch(() => ({}));
    if (!gRes.ok) {
      console.warn("Gemini Google Search restaurants error:", gRes.status, gData?.error?.message || "");
      return null;
    }

    const parts = gData?.candidates?.[0]?.content?.parts || [];
    const rawText = parts.map((p) => p?.text || "").join("\n").trim();
    const parsed = extractJsonArrayOrObjectFromText(rawText);
    const list = Array.isArray(parsed?.restaurants) ? parsed.restaurants : [];
    if (!list.length) return null;

    const seen = new Set();
    const cleaned = [];

    for (const item of list) {
      const name = String(item?.name || "").trim();
      if (!name || name.length < 2) continue;

      const dedup = name.toLowerCase().replace(/\s+/g, " ");
      if (seen.has(dedup)) continue;
      seen.add(dedup);

      const address = String(item?.address || city).trim();
      const cuisine = String(item?.cuisine || (isArabicOnly ? "مأكولات عربية" : "مأكولات حلال")).trim();
      const isArabicFlag = isArabicOnly ? true : isHalalOnly ? false : Boolean(item?.isArabic === true);
      const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name} ${address} ${city}`)}`;

      cleaned.push({
        name,
        rating: String(item?.rating || "4.6 ★").trim().includes("★")
          ? String(item?.rating || "4.6 ★").trim()
          : `${String(item?.rating || "4.6").trim()} ★`,
        cuisine,
        address,
        isArabic: isArabicFlag,
        sourceType: isArabicFlag ? "arabic" : "halal",
        mapUrl
      });

      if (cleaned.length >= limit) break;
    }

    // ترتيب صارم: المطاعم العربية أولاً ثم الحلال
    cleaned.sort((a, b) => (a.isArabic === b.isArabic ? 0 : a.isArabic ? -1 : 1));
    return cleaned.length ? cleaned : null;
  } catch (err) {
    console.warn("fetchVerifiedRestaurantsFromGeminiSearch failed:", err.message);
    return null;
  }
}

app.get("/api/halal-restaurants", async (req, res) => {
  try {
    const city = String(req.query.city || "").trim();
    const mode = String(req.query.mode || "all").trim().toLowerCase();
    const query = String(req.query.query || "").trim();
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 12, 1), 20);

    if (!city) {
      return res.status(400).json({ error: "يرجى تحديد اسم المدينة (city)." });
    }

    const cacheKey = `gemini_verified_v2__${city.toLowerCase()}__${mode}__${limit}`;
    const cached = halalCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < HALAL_CACHE_TTL_MS) {
      return res.json({
        ok: true,
        cached: true,
        source: cached.source || "gemini-google-search",
        restaurants: cached.restaurants
      });
    }

    // 1) المصدر الأساسي: Gemini مع بحث Google الحي لضمان أسماء مطاعم حقيقية 100%
    const geminiRestaurants = await fetchVerifiedRestaurantsFromGeminiSearch(city, limit, mode, query);
    if (geminiRestaurants && geminiRestaurants.length > 0) {
      halalCache.set(cacheKey, {
        ts: Date.now(),
        source: "gemini-google-search",
        restaurants: geminiRestaurants
      });
      return res.json({
        ok: true,
        cached: false,
        source: "gemini-google-search",
        restaurants: geminiRestaurants
      });
    }

    // 2) احتياطي فقط إذا تعذر Gemini: Foursquare
    const fsqKey = process.env.FOURSQUARE_API_KEY;
    if (fsqKey) {
      try {
        const fsqQuery = query || (mode === "arabic" ? "arabic restaurant" : "halal restaurant");
        const url = new URL("https://places-api.foursquare.com/places/search");
        url.searchParams.set("query", fsqQuery);
        url.searchParams.set("near", city);
        url.searchParams.set("limit", String(Math.min(limit, 15)));
        url.searchParams.set("fields", "name,rating,categories,location,geocodes");

        const authHeader = /^Bearer\s+/i.test(fsqKey.trim())
          ? fsqKey.trim()
          : `Bearer ${fsqKey.trim()}`;

        const response = await fetch(url.toString(), {
          headers: {
            Authorization: authHeader,
            "X-Places-Api-Version": "2025-06-17",
            Accept: "application/json"
          }
        });

        if (response.ok) {
          const data = await response.json().catch(() => ({}));
          const restaurants = (Array.isArray(data?.results) ? data.results : [])
            .slice(0, limit)
            .map((place, idx) => {
              const name = String(place?.name || `مطعم ${idx + 1}`).trim();
              const loc = place?.location || {};
              const address =
                loc.formatted_address ||
                [loc.address, loc.neighborhood, loc.locality || city].filter(Boolean).join("، ") ||
                city;
              const lat = place?.geocodes?.main?.latitude ?? place?.latitude;
              const lng = place?.geocodes?.main?.longitude ?? place?.longitude;
              const mapUrl =
                typeof lat === "number" && typeof lng === "number"
                  ? `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`
                  : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name} ${address}`)}`;

              return {
                name,
                rating:
                  typeof place?.rating === "number"
                    ? `${(place.rating > 5 ? place.rating / 2 : place.rating).toFixed(1)} ★`
                    : "4.6 ★",
                cuisine:
                  place?.categories?.[0]?.name ||
                  loc.neighborhood ||
                  loc.locality ||
                  city,
                address,
                mapUrl
              };
            });

          if (restaurants.length > 0) {
            halalCache.set(cacheKey, { ts: Date.now(), source: "foursquare", restaurants });
            return res.json({ ok: true, cached: false, source: "foursquare", restaurants });
          }
        }
      } catch (fsqErr) {
        console.warn("Foursquare fallback failed:", fsqErr.message);
      }
    }

    return res.json({
      ok: true,
      cached: false,
      source: "none",
      restaurants: []
    });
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

    const geminiKey = process.env.GEMINI_API_KEY;
    const groqKey = process.env.GROQ_API_KEY;

    const prompt = `اقترح أبرز ${limit} فعاليات وأنشطة سياحية وترفيهية حقيقية في مدينة "${city}".
شروط صارمة:
1. ممنوع تماماً اقتراح أي مطاعم، مقاهي، كافيهات، أسواق طعام، أو تجارب تذوق.
2. ركّز على: الجولات الترفيهية، الرحلات البحرية أو السفاري، المتاحف، العروض الحية، والأنشطة والمغامرات.
أعد النتيجة بصيغة JSON فقط بدون أي شرح إضافي بالشكل التالي:
{
  "activities": [
    { "name": "اسم الفعالية", "rating": "4.8 ★", "area": "المنطقة أو نوع النشاط", "desc": "وصف مختصر مفيد بالعربية" }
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

    const bannedWords = ["مطعم", "مقهى", "كافيه", "مأكولات", "طعام", "عشاء", "غداء", "restaurant", "cafe", "coffee", "halal", "dining"];
    let activities = [];

    if (rawText) {
      try {
        const cleaned = rawText.replace(/```json|```/gi, "").trim();
        const parsed = JSON.parse(cleaned);
        const list = Array.isArray(parsed?.activities) ? parsed.activities : [];
        activities = list
          .filter((item) => {
            const text = `${item?.name || ""} ${item?.area || ""} ${item?.desc || ""}`.toLowerCase();
            return !bannedWords.some((w) => text.includes(w));
          })
          .slice(0, limit)
          .map((item, idx) => {
            const name = String(item?.name || `فعالية سياحية ${idx + 1}`).trim();
            const area = String(item?.area || city).trim();
            const desc = String(item?.desc || `نشاط سياحي وترفيهي مميز في ${city}`).trim();
            return {
              name,
              rating: String(item?.rating || "4.8 ★").trim(),
              area,
              desc,
              mapUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name} ${area} ${city}`)}`
            };
          });
      } catch (_) {}
    }

    if (!activities.length) {
      const defaults = [
        { name: `رحلة بحرية أو قارب في ${city}`, rating: "4.8 ★", area: "الواجهة البحرية", desc: "جولة بحرية ممتعة لاستكشاف الساحل والمعالم القريبة." },
        { name: `جولة في البلدة القديمة والأحياء التاريخية في ${city}`, rating: "4.8 ★", area: "وسط المدينة", desc: "استكشاف الطابع المعماري والثقافي للمدينة." },
        { name: `زيارة أبرز المتاحف والمعارض في ${city}`, rating: "4.7 ★", area: "المراكز الثقافية", desc: "تجربة ثقافية وفنية غنية تناسب مختلف الأعمار." },
        { name: `صعود أعلى نقطة إطلالة بانورامية في ${city}`, rating: "4.9 ★", area: "المرتفعات", desc: "مشاهدة بانورامية شاملة لمعالم المدينة." },
        { name: `نزهة في الحدائق والمتنزهات المفتوحة في ${city}`, rating: "4.7 ★", area: "الحدائق العامة", desc: "مساحات خضراء وأنشطة خارجية مريحة." }
      ];
      activities = defaults.slice(0, limit).map((item) => ({
        ...item,
        mapUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${item.name} ${city}`)}`
      }));
    }

    activitiesCache.set(cacheKey, { ts: Date.now(), activities });
    return res.json({ ok: true, cached: false, activities });
  } catch (error) {
    console.error("Activities API error:", error);
    return res.status(500).json({ error: "حدث خطأ أثناء جلب الفعاليات السياحية." });
  }
});


const crypto = require("crypto");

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
      `INSERT INTO admin_users (id, username, display_name, role, password_hash)
       VALUES ($1, $2, $3, 'مدير النظام', $4)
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
      "SELECT id, username, display_name, role, password_hash FROM admin_users WHERE LOWER(username) = $1 LIMIT 1",
      [username]
    );
    const userRow = result.rows[0];
    if (!userRow || !verifyAdminPassword(password, userRow.password_hash)) {
      return res.status(401).json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة." });
    }
    return res.json({
      ok: true,
      user: {
        id: userRow.id,
        username: userRow.username,
        displayName: userRow.display_name,
        role: userRow.role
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
      "SELECT id, username, display_name, role, created_at FROM admin_users ORDER BY created_at ASC"
    );
    return res.json({
      ok: true,
      users: result.rows.map((r) => ({
        id: r.id,
        username: r.username,
        displayName: r.display_name,
        role: r.role,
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
    const role = String(req.body?.role || "موظف حجوزات").trim();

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
      `INSERT INTO admin_users (id, username, display_name, role, password_hash)
       VALUES ($1, $2, $3, $4, $5)`,
      [id, username, displayName, role, hashAdminPassword(password)]
    );

    return res.json({
      ok: true,
      user: { id, username, displayName, role }
    });
  } catch (error) {
    console.error("Create user error:", error);
    return res.status(500).json({ error: "تعذر إنشاء الحساب." });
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

// Booking data is stored in Railway PostgreSQL, not in the visitor's browser.
app.get("/api/bookings", async (_req, res) => {
  try {
    await ensureDatabase();
    const result = await pool.query(
      "SELECT booking_data FROM bookings ORDER BY created_at DESC, id DESC"
    );
    res.json({ bookings: result.rows.map((row) => row.booking_data) });
  } catch (error) {
    console.error("Bookings read error:", error);
    res.status(503).json({ error: "تعذر قراءة الحجوزات من قاعدة البيانات. تأكدي من ربط PostgreSQL في Railway." });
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

const geminiCache = new Map();
const GEMINI_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 ساعات

function getCacheKeyForGemini(body) {
  try {
    const textPart = body?.contents?.[0]?.parts?.find((p) => typeof p?.text === "string")?.text || "";
    const cityMatch = textPart.match(/لمدينة\s+"([^"]+)"/);
    if (cityMatch && cityMatch[1]) {
      return `dest_intel_${cityMatch[1].trim().toLowerCase()}`;
    }
    return null;
  } catch (_) {
    return null;
  }
}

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

  // تأكد أن أول رسالة بعد system هي user لتجنب رفض Groq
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
  console.log("HIT /api/gemini - geminiKey exists:", Boolean(geminiKey), "groqKey exists:", Boolean(groqKey));
  if (!geminiKey && !groqKey) {
    return res.status(503).json({
      error: "المساعد الذكي غير مفعّل. أضف GEMINI_API_KEY أو GROQ_API_KEY في متغيرات Railway."
    });
  }

  const cacheKey = getCacheKeyForGemini(req.body);
  if (cacheKey) {
    const cached = geminiCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < GEMINI_CACHE_TTL_MS) {
      return res.json(cached.data);
    }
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
        if (cacheKey && data) {
          geminiCache.set(cacheKey, { ts: Date.now(), data });
        }
        return res.json(data);
      }

      geminiErrorMsg = data?.error?.message || `Gemini HTTP ${response.status}`;
      if (
        response.status === 400 ||
        response.status === 404 ||
        response.status === 429 ||
        response.status >= 500
      ) {
        shouldFallbackToGroq = true;
      } else {
        return res.status(response.status).json({ error: geminiErrorMsg });
      }
    } catch (error) {
      console.error("Gemini primary error, switching to Groq:", error.message);
      shouldFallbackToGroq = true;
    }
  }

  if (shouldFallbackToGroq && groqKey) {
    console.log("Fallback to Groq triggered | geminiError:", geminiErrorMsg);
    const groqResult = await callGroqFallback(req.body, groqKey);
    if (groqResult.ok) {
      if (cacheKey && groqResult.geminiFormatted) {
        geminiCache.set(cacheKey, { ts: Date.now(), data: groqResult.geminiFormatted });
      }
      return res.json(groqResult.geminiFormatted);
    }
    console.error("Groq fallback failed reason:", groqResult.reason);
    return res.status(429).json({
      error: `تعذر إتمام الطلب عبر Gemini (${geminiErrorMsg}) و Groq (${groqResult.reason}).`
    });
  }

  return res.status(429).json({ error: geminiErrorMsg });
});

app.get("*", (_req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Nadlantours running on port ${PORT}`);
});

process.on("SIGTERM", async () => {
  if (pool) await pool.end().catch(() => {});
  process.exit(0);
});
