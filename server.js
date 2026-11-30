const express = require("express");
const path = require("path");
const crypto = require("crypto");
const { Pool } = require("pg");

const app = express();
const PORT = process.env.PORT || 3000;
const GEMINI_MODEL = (process.env.GEMINI_MODEL || "gemini-2.5-flash")
  .replace(/^models\//, "")
  .trim();
const GROQ_MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-120b";
const GROQ_VISION_MODEL = process.env.GROQ_VISION_MODEL || "meta-llama/llama-4-scout-17b-16e-instruct";
const AUTH_SECRET = process.env.AUTH_SECRET || crypto.createHash("sha256").update(process.env.DATABASE_URL || "nadlantours-secret-2026").digest("hex");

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
  if (!pool) throw new Error("DATABASE_URL غير مضبوط. اربط خدمة PostgreSQL مع التطبيق في Railway.");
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
        password_hash TEXT NOT NULL,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
    `).catch((error) => {
      databaseReady = null;
      throw error;
    });
  }
  await databaseReady;
}

function normalizeRole(role) {
  const r = String(role || "staff").trim().toLowerCase();
  if (r === "admin" || r === "superadmin" || r === "مدير" || r === "مدير النظام" || r === "مدير نظام") return "admin";
  if (r === "viewer" || r === "مشاهد") return "viewer";
  return "staff";
}

function signAuthToken(payloadObj) {
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj)).toString("base64url");
  const sig = crypto.createHmac("sha256", AUTH_SECRET).update(payloadB64).digest("base64url");
  return `${payloadB64}.${sig}`;
}

function verifyAuthToken(token) {
  if (!token || typeof token !== "string" || !token.includes(".")) return null;
  const [payloadB64, sig] = token.split(".");
  if (!payloadB64 || !sig) return null;
  const expectedSig = crypto.createHmac("sha256", AUTH_SECRET).update(payloadB64).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    if (!parsed || !parsed.id || !parsed.exp || Date.now() > Number(parsed.exp)) return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

async function resolveRequestAuth(req) {
  const authHeader = String(req.headers.authorization || "");
  if (!authHeader.toLowerCase().startsWith("bearer ")) return null;
  const token = authHeader.slice(7).trim();
  const claims = verifyAuthToken(token);
  if (!claims) return null;
  await ensureDefaultAdminAccount();
  const res = await pool.query(
    "SELECT id, username, display_name, role, is_active FROM admin_users WHERE id = $1 LIMIT 1",
    [claims.id]
  );
  const row = res.rows[0];
  if (!row || row.is_active === false) return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: normalizeRole(row.role),
    isActive: row.is_active !== false
  };
}

async function requireStaffOrAdmin(req, res, next) {
  try {
    const user = await resolveRequestAuth(req);
    if (!user) {
      return res.status(401).json({ error: "يرجى تسجيل الدخول أولاً." });
    }
    if (user.role === "viewer") {
      return res.status(403).json({ error: "صلاحية حسابك الحالية (مشاهد) تسمح بالعرض فقط." });
    }
    req.authUser = user;
    return next();
  } catch (err) {
    return res.status(500).json({ error: "تعذر التحقق من الصلاحيات." });
  }
}

async function requireAdminRole(req, res, next) {
  try {
    const user = await resolveRequestAuth(req);
    if (!user) {
      return res.status(401).json({ error: "يرجى تسجيل الدخول أولاً." });
    }
    if (user.role !== "admin") {
      return res.status(403).json({ error: "هذا الإجراء متاح لمدير النظام فقط." });
    }
    req.authUser = user;
    return next();
  } catch (err) {
    return res.status(500).json({ error: "تعذر التحقق من صلاحية المدير." });
  }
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

function parseJsonLoose(rawText) {
  if (!rawText) return null;
  const cleaned = String(rawText).replace(/```json\s*/gi, "").replace(/```\s*/g, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch (_) {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try { return JSON.parse(match[0]); } catch (__) { return null; }
  }
}

async function fetchHalalRestaurantsFromAI(city, limit, mode = "halal", query = "") {
  const groqKey = process.env.GROQ_API_KEY;
  const geminiKey = process.env.GEMINI_API_KEY;
  if (!groqKey && !geminiKey) return null;

  const isArabicMode = mode === "arabic" || /arabic|عربي|عربية/i.test(query);
  const prompt = isArabicMode
    ? `أعطني أسماء مطاعم عربية حقيقية ومفتوحة في مدينة "${city}" فقط (شامي، لبناني، سوري، فلسطيني، مصري، يمني، مغربي، عراقي). لا تخترع أسماء ولا تدرج مطاعم مغلقة نهائياً. أعد JSON فقط: {"restaurants":[{"name":"اسم المطعم","rating":"غير متوفر","cuisine":"نوع المطبخ","address":"المنطقة أو العنوان","isArabic":true}]} عدد النتائج حتى ${limit}. إذا لم تكن متأكداً من وجود مطعم، لا تدرجه.`
    : `أعطني أسماء مطاعم حلال حقيقية ومفتوحة في مدينة "${city}" فقط. لا تخترع أسماء ولا تدرج مطاعم مغلقة نهائياً ولا تدّعِ أن الحلال مؤكد إذا لم يكن موثقاً. أعد JSON فقط: {"restaurants":[{"name":"اسم المطعم","rating":"غير متوفر","cuisine":"نوع المطبخ","address":"المنطقة أو العنوان","isArabic":false}]} عدد النتائج حتى ${limit}. إذا لم تكن متأكداً من وجود مطعم، لا تدرجه.`;

  const geminiBody = {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: { responseMimeType: "application/json", temperature: 0.1 }
  };

  if (groqKey) {
    try {
      const groqRes = await callGroqFallback(geminiBody, groqKey);
      const groqText = groqRes?.geminiFormatted?.candidates?.[0]?.content?.parts?.[0]?.text || "";
      if (groqRes.ok && groqText) {
        const parsed = parseJsonLoose(groqText);
        const list = Array.isArray(parsed?.restaurants) ? parsed.restaurants : [];
        if (list.length) return normalizeAIRestaurants(list, city, limit, isArabicMode);
      }
    } catch (error) {
      console.warn("Groq restaurants failed:", error.message);
    }
  }

  if (geminiKey) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(geminiKey)}`;
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(geminiBody)
      });
      const data = await response.json().catch(() => ({}));
      const rawText = response.ok ? data?.candidates?.[0]?.content?.parts?.[0]?.text || "" : "";
      const parsed = parseJsonLoose(rawText);
      const list = Array.isArray(parsed?.restaurants) ? parsed.restaurants : [];
      if (list.length) return normalizeAIRestaurants(list, city, limit, isArabicMode);
      if (!response.ok) console.warn("Gemini restaurants failed:", response.status);
    } catch (error) {
      console.warn("Gemini restaurants failed:", error.message);
    }
  }

  return null;
}

function normalizeAIRestaurants(list, city, limit, isArabicMode) {
  return list.slice(0, limit).filter((item) => item && typeof item.name === "string" && item.name.trim()).map((item) => {
    const name = item.name.trim();
    const address = String(item.address || item.cuisine || city).trim();
    return {
      name,
      rating: String(item.rating || "غير متوفر").trim(),
      cuisine: String(item.cuisine || (isArabicMode ? "مأكولات عربية" : "نوع المطبخ غير محدد")).trim(),
      address,
      isArabic: Boolean(isArabicMode || item.isArabic === true),
      mapUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name} ${address} ${city}`)}`
    };
  });
}

app.get("/api/halal-restaurants", async (req, res) => {
  try {
    const city = String(req.query.city || "").trim();
    const mode = String(req.query.mode || "").trim().toLowerCase();
    const query = String(req.query.query || (mode === "arabic" ? "arabic restaurant" : "halal restaurant")).trim();
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 5, 1), 15);
    if (!city) return res.status(400).json({ error: "يرجى تحديد اسم المدينة (city)." });

    const cacheKey = `${city.toLowerCase()}__${mode || "default"}__${query.toLowerCase()}__${limit}`;
    const cached = halalCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < HALAL_CACHE_TTL_MS) {
      return res.json({ ok: true, cached: true, source: cached.source, restaurants: cached.restaurants });
    }

    const aiRestaurants = await fetchHalalRestaurantsFromAI(city, limit, mode, query);
    if (aiRestaurants?.length) {
      halalCache.set(cacheKey, { ts: Date.now(), source: "groq_or_gemini", restaurants: aiRestaurants });
      return res.json({ ok: true, cached: false, source: "groq_or_gemini", restaurants: aiRestaurants });
    }

    const fsqKey = process.env.FOURSQUARE_API_KEY;
    if (!fsqKey) {
      return res.status(503).json({ error: "لم تتوفر نتائج من Groq أو Gemini ومفتاح Foursquare غير مضبوط." });
    }

    const url = new URL("https://places-api.foursquare.com/places/search");
    url.searchParams.set("query", query);
    url.searchParams.set("near", city);
    url.searchParams.set("limit", String(limit));
    url.searchParams.set("fields", "fsq_id,name,rating,categories,location,geocodes");

    const response = await fetch(url.toString(), {
      headers: {
        Authorization: /^Bearer\s+/i.test(fsqKey.trim()) ? fsqKey.trim() : `Bearer ${fsqKey.trim()}`,
        "X-Places-Api-Version": "2025-06-17",
        Accept: "application/json"
      }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      console.warn(`Foursquare restaurants returned ${response.status}:`, data?.message || "");
      return res.status(response.status).json({ error: `Foursquare HTTP ${response.status}` });
    }

    const restaurants = (Array.isArray(data?.results) ? data.results : []).slice(0, limit).map((place) => {
      const loc = place.location || {};
      const address = loc.formatted_address || [loc.address, loc.neighborhood, loc.locality || city].filter(Boolean).join("، ") || city;
      const lat = place.geocodes?.main?.latitude;
      const lng = place.geocodes?.main?.longitude;
      return {
        name: String(place.name || "").trim(),
        rating: typeof place.rating === "number" ? `${(place.rating > 5 ? place.rating / 2 : place.rating).toFixed(1)} ★` : "غير متوفر",
        cuisine: place.categories?.[0]?.name || loc.neighborhood || city,
        address,
        mapUrl: typeof lat === "number" && typeof lng === "number"
          ? `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`
          : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${place.name || ""} ${address}`)}`
      };
    }).filter((item) => item.name);

    if (!restaurants.length) return res.status(404).json({ error: "لم يتم العثور على مطاعم من المزودات المتاحة." });
    halalCache.set(cacheKey, { ts: Date.now(), source: "foursquare", restaurants });
    return res.json({ ok: true, cached: false, source: "foursquare", restaurants });
  } catch (error) {
    console.error("Halal restaurants route error:", error);
    return res.status(500).json({ error: "حدث خطأ أثناء جلب المطاعم الحلال." });
  }
});

const activitiesCache = new Map();
const ACTIVITIES_CACHE_TTL_MS = 12 * 60 * 60 * 1000;

async function geocodeActivityCity(city) {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=5&language=en&format=json`;
  const response = await fetch(url, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`Open-Meteo geocoding HTTP ${response.status}`);
  const data = await response.json().catch(() => ({}));
  const results = Array.isArray(data.results) ? data.results : [];
  if (!results.length) return null;
  const normalizedCity = city.toLowerCase();
  return results.find((place) => String(place.name || "").toLowerCase() === normalizedCity) || results[0];
}

function osmElementToActivity(element, city) {
  const tags = element.tags || {};
  const name = String(tags.name || tags["name:en"] || tags["name:ar"] || "").trim();
  if (!name) return null;
  const lat = element.lat ?? element.center?.lat;
  const lon = element.lon ?? element.center?.lon;
  if (typeof lat !== "number" || typeof lon !== "number") return null;
  const type = tags.tourism || tags.historic || tags.leisure || tags.amenity || "attraction";
  const typeLabels = {
    attraction: "معلم سياحي", museum: "متحف", gallery: "معرض فني", viewpoint: "إطلالة", zoo: "حديقة حيوانات",
    aquarium: "حوض أحياء مائية", theme_park: "مدينة ألعاب", water_park: "مدينة ألعاب مائية", artwork: "عمل فني",
    monument: "نصب تذكاري", memorial: "موقع تذكاري", castle: "قلعة", ruins: "آثار", archaeological_site: "موقع أثري",
    park: "حديقة", nature_reserve: "محمية طبيعية", amusement_arcade: "مركز ألعاب", sports_centre: "مركز رياضي"
  };
  const label = typeLabels[type] || "مكان للزيارة";
  const area = String(tags["addr:suburb"] || tags["addr:city"] || tags["addr:district"] || city).trim();
  const mapUrl = `https://www.google.com/maps/search/?api=1&query=${lat},${lon}`;
  const description = String(tags.description || tags["description:en"] || tags.wikipedia || label).trim();
  return {
    id: `osm-${element.type}-${element.id}`,
    name,
    area,
    rating: "التقييم غير متوفر",
    desc: description.length > 180 ? `${description.slice(0, 177)}...` : description,
    category: label,
    mapUrl,
    latitude: lat,
    longitude: lon,
    source: "openstreetmap"
  };
}

async function fetchOpenStreetMapActivities(city, limit) {
  const place = await geocodeActivityCity(city);
  if (!place) return { activities: [], error: `لم يتم العثور على المدينة "${city}" في خدمة تحديد المواقع.` };
  const lat = Number(place.latitude);
  const lon = Number(place.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return { activities: [], error: "خدمة تحديد المواقع أعادت إحداثيات غير صالحة." };
  }

  const radius = 25000;
  const query = `[out:json][timeout:15];(nwr(around:${radius},${lat},${lon})[tourism];nwr(around:${radius},${lat},${lon})[historic];nwr(around:${radius},${lat},${lon})[leisure~"^(park|nature_reserve|garden|water_park|amusement_arcade|sports_centre|stadium)$"];nwr(around:${radius},${lat},${lon})[amenity~"^(arts_centre|planetarium|theatre|cinema|aquarium|zoo)$"];);out center tags;`;
  const endpoints = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter"
  ];
  let lastError = null;
  for (const endpoint of endpoints) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 16000);
      let response;
      try {
        response = await fetch(endpoint, {
          method: "POST",
          signal: controller.signal,
          headers: {
            "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
            Accept: "application/json",
            "User-Agent": "NadlanToursTravelCompanion/1.0"
          },
          body: `data=${encodeURIComponent(query)}`
        });
      } finally {
        clearTimeout(timeout);
      }
      if (!response.ok) {
        const body = await response.text().catch(() => "");
        lastError = new Error(`Overpass ${new URL(endpoint).host} HTTP ${response.status}${body ? `: ${body.slice(0, 180)}` : ""}`);
        continue;
      }
      const data = await response.json().catch(() => ({}));
      if (data.remark) {
        lastError = new Error(`Overpass returned: ${String(data.remark).slice(0, 180)}`);
        continue;
      }
      const seen = new Set();
      const activities = (Array.isArray(data.elements) ? data.elements : [])
        .map((element) => osmElementToActivity(element, place.name || city))
        .filter((item) => {
          if (!item || seen.has(item.id)) return false;
          seen.add(item.id);
          return true;
        })
        .map((item) => ({
          ...item,
          distanceKm: Math.round(Math.hypot(item.latitude - lat, (item.longitude - lon) * Math.cos(lat * Math.PI / 180)) * 111)
        }))
        .sort((a, b) => a.distanceKm - b.distanceKm)
        .slice(0, Math.max(limit, 4))
        .map(({ distanceKm, ...item }) => item);
      return {
        activities,
        cityInfo: { name: place.name, country: place.country, latitude: lat, longitude: lon },
        diagnostics: { provider: "OpenStreetMap / Overpass", endpoint: new URL(endpoint).host, rawCount: Array.isArray(data.elements) ? data.elements.length : 0 }
      };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("تعذّر الاتصال بجميع خوادم OpenStreetMap Overpass.");
}

async function fetchTicketmasterEvents(city, limit) {
  const apiKey = String(process.env.TICKETMASTER_API_KEY || "").trim();
  if (!apiKey) return { events: [], configured: false };
  const url = new URL("https://app.ticketmaster.com/discovery/v2/events.json");
  url.searchParams.set("apikey", apiKey);
  url.searchParams.set("city", city);
  url.searchParams.set("size", String(Math.min(limit, 20)));
  url.searchParams.set("sort", "date,asc");
  url.searchParams.set("locale", "*");
  const response = await fetch(url.toString(), { headers: { Accept: "application/json" } });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    console.warn(`Ticketmaster events HTTP ${response.status}:`, detail.slice(0, 250));
    return { events: [], configured: true, error: `Ticketmaster HTTP ${response.status}` };
  }
  const data = await response.json().catch(() => ({}));
  const rawEvents = Array.isArray(data?._embedded?.events) ? data._embedded.events : [];
  const events = rawEvents.map((event) => {
    const venue = event?._embedded?.venues?.[0] || {};
    const location = [venue.city?.name, venue.name].filter(Boolean).join(" – ");
    const start = event?.dates?.start || {};
    const dateLabel = start.localDate ? `${start.localDate}${start.localTime ? ` ${start.localTime}` : ""}` : "موعد الفعالية غير محدد";
    const image = Array.isArray(event.images) ? event.images.find((item) => item.ratio === "16_9" && item.url) || event.images[0] : null;
    return {
      id: `ticketmaster-${event.id}`,
      name: String(event.name || "فعالية").trim(),
      area: location || city,
      rating: "فعالية معلنة",
      desc: `${event.classifications?.[0]?.segment?.name || "فعالية"} · ${dateLabel}`,
      category: event.classifications?.[0]?.genre?.name || "فعالية",
      mapUrl: event.url || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${location} ${city}`)}`,
      eventUrl: event.url || "",
      imageUrl: image?.url || "",
      startDate: start.dateTime || start.localDate || "",
      source: "ticketmaster"
    };
  });
  return { events, configured: true };
}

app.get("/api/activities", async (req, res) => {
  try {
    const city = String(req.query.city || "").trim();
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 9, 1), 12);
    if (!city) return res.status(400).json({ error: "يرجى تحديد اسم المدينة (city)." });

    const cacheKey = `${city.toLowerCase()}__${limit}`;
    const cached = activitiesCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < ACTIVITIES_CACHE_TTL_MS) {
      return res.json({ ok: true, cached: true, ...cached.data });
    }

    const [osmResult, ticketmasterResult] = await Promise.all([
      fetchOpenStreetMapActivities(city, limit + 5).catch((error) => ({ activities: [], error: error.message })),
      fetchTicketmasterEvents(city, 5).catch((error) => ({ events: [], configured: Boolean(process.env.TICKETMASTER_API_KEY), error: error.message }))
    ]);
    const attractions = osmResult.activities || [];
    const events = ticketmasterResult.events || [];
    const activities = [
      ...events,
      ...attractions.filter((item) => !attractions.slice(0, 4).some((top) => top.id === item.id))
    ].slice(0, 5);
    const payload = {
      source: "openstreetmap",
      sources: { attractions: "OpenStreetMap / Overpass", events: ticketmasterResult.configured ? "Ticketmaster Discovery API" : "Ticketmaster غير مفعّل" },
      count: attractions.length,
      attractions: attractions.slice(0, 4),
      events,
      activities,
      ticketmasterConfigured: ticketmasterResult.configured,
      ticketmasterError: ticketmasterResult.error || null,
      cityInfo: osmResult.cityInfo || null,
      diagnostics: osmResult.diagnostics || null,
      openStreetMapError: osmResult.error || null
    };
    if (!attractions.length && !events.length) {
      return res.status(404).json({
        error: `لم نعثر على أماكن مسجلة في OpenStreetMap أو فعاليات متاحة في ${city}.`,
        details: { openStreetMap: osmResult.error || "لم تُرجع Overpass أي عناصر مسماة ضمن نطاق البحث.", ticketmaster: ticketmasterResult.error || (ticketmasterResult.configured ? null : "Ticketmaster غير مفعّل بعد؛ الأماكن السياحية لا تعتمد عليه.") }
      });
    }
    activitiesCache.set(cacheKey, { ts: Date.now(), data: payload });
    return res.json({ ok: true, cached: false, ...payload });
  } catch (error) {
    console.error("OpenStreetMap/Ticketmaster activities error:", error);
    return res.status(502).json({ error: "تعذّر جلب الأماكن السياحية أو الفعاليات حالياً.", details: String(error.message || error).slice(0, 300) });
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
      `INSERT INTO admin_users (id, username, display_name, role, password_hash, is_active)
       VALUES ($1, $2, $3, 'admin', $4, TRUE)
       ON CONFLICT (username) DO NOTHING`,
      ["usr-admin-root", defaultUser, defaultName, hashAdminPassword(defaultPass)]
    );
  }
}

function formatUserRow(r) {
  return {
    id: r.id,
    username: r.username,
    displayName: r.display_name,
    role: normalizeRole(r.role),
    isActive: r.is_active !== false,
    createdAt: r.created_at
  };
}

async function handleLogin(req, res) {
  try {
    await ensureDefaultAdminAccount();
    const username = String(req.body?.username || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    if (!username || !password) {
      return res.status(400).json({ error: "يرجى إدخال اسم المستخدم وكلمة المرور." });
    }
    const result = await pool.query(
      "SELECT id, username, display_name, role, password_hash, is_active FROM admin_users WHERE LOWER(username) = $1 LIMIT 1",
      [username]
    );
    const userRow = result.rows[0];
    if (!userRow || !verifyAdminPassword(password, userRow.password_hash)) {
      return res.status(401).json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة." });
    }
    if (userRow.is_active === false) {
      return res.status(403).json({ error: "هذا الحساب معطّل حالياً." });
    }
    const userObj = formatUserRow(userRow);
    const token = signAuthToken({
      id: userObj.id,
      username: userObj.username,
      role: userObj.role,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000
    });
    return res.json({ ok: true, token, user: userObj });
  } catch (error) {
    console.error("Login error:", error);
    return res.status(500).json({ error: "حدث خطأ أثناء تسجيل الدخول." });
  }
}

async function handleUpdateCurrentProfile(req, res) {
  try {
    await ensureDefaultAdminAccount();
    const authUser = req.authUser;
    if (!authUser) {
      return res.status(401).json({ error: "يرجى تسجيل الدخول أولاً." });
    }
    const currentRes = await pool.query(
      "SELECT id, username, display_name, role, password_hash, is_active FROM admin_users WHERE id = $1 LIMIT 1",
      [authUser.id]
    );
    const currentRow = currentRes.rows[0];
    if (!currentRow) {
      return res.status(404).json({ error: "الحساب غير موجود." });
    }

    const nextUsername = String(req.body?.username || currentRow.username).trim().toLowerCase();
    const nextDisplayName = String(req.body?.displayName || req.body?.fullName || currentRow.display_name).trim();
    const currentPassword = String(req.body?.currentPassword || "");
    const nextPassword = String(req.body?.newPassword || req.body?.password || "");

    if (!nextUsername || nextUsername.length < 3) {
      return res.status(400).json({ error: "اسم المستخدم يجب أن يكون 3 أحرف على الأقل." });
    }

    if (nextPassword) {
      if (nextPassword.length < 4) {
        return res.status(400).json({ error: "كلمة المرور الجديدة يجب أن تكون 4 أحرف على الأقل." });
      }
      if (currentPassword && !verifyAdminPassword(currentPassword, currentRow.password_hash)) {
        return res.status(401).json({ error: "كلمة المرور الحالية غير صحيحة." });
      }
    }

    const dup = await pool.query(
      "SELECT id FROM admin_users WHERE LOWER(username) = $1 AND id <> $2 LIMIT 1",
      [nextUsername, currentRow.id]
    );
    if (dup.rowCount > 0) {
      return res.status(409).json({ error: "اسم المستخدم مستخدم مسبقاً." });
    }

    const nextHash = nextPassword ? hashAdminPassword(nextPassword) : currentRow.password_hash;
    const updRes = await pool.query(
      `UPDATE admin_users
       SET username = $1, display_name = $2, password_hash = $3
       WHERE id = $4
       RETURNING id, username, display_name, role, is_active, created_at`,
      [nextUsername, nextDisplayName || nextUsername, nextHash, currentRow.id]
    );
    const updatedUser = formatUserRow(updRes.rows[0]);
    const token = signAuthToken({
      id: updatedUser.id,
      username: updatedUser.username,
      role: updatedUser.role,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000
    });
    return res.json({ ok: true, token, user: updatedUser });
  } catch (error) {
    console.error("Update profile error:", error);
    return res.status(500).json({ error: "تعذر تحديث بيانات الحساب الحالي." });
  }
}

async function handleListUsers(_req, res) {
  try {
    await ensureDefaultAdminAccount();
    const result = await pool.query(
      "SELECT id, username, display_name, role, is_active, created_at FROM admin_users ORDER BY created_at ASC"
    );
    return res.json({ ok: true, users: result.rows.map(formatUserRow) });
  } catch (error) {
    console.error("Users list error:", error);
    return res.status(500).json({ error: "تعذر جلب الحسابات." });
  }
}

async function handleCreateUser(req, res) {
  try {
    await ensureDefaultAdminAccount();
    const username = String(req.body?.username || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    const displayName = String(req.body?.displayName || req.body?.fullName || username).trim();
    const role = normalizeRole(req.body?.role || "staff");
    const isActive = req.body?.isActive !== false && req.body?.is_active !== false;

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
      `INSERT INTO admin_users (id, username, display_name, role, password_hash, is_active)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, username, displayName || username, role, hashAdminPassword(password), isActive]
    );

    return res.json({
      ok: true,
      user: { id, username, displayName: displayName || username, role, isActive }
    });
  } catch (error) {
    console.error("Create user error:", error);
    return res.status(500).json({ error: "تعذر إنشاء الحساب." });
  }
}

async function handleUpdateUserById(req, res) {
  try {
    await ensureDefaultAdminAccount();
    const targetId = String(req.params.id || "").trim();
    const existingRes = await pool.query(
      "SELECT id, username, display_name, role, password_hash, is_active FROM admin_users WHERE id = $1 LIMIT 1",
      [targetId]
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      return res.status(404).json({ error: "الحساب غير موجود." });
    }

    const nextUsername = req.body?.username !== undefined
      ? String(req.body.username).trim().toLowerCase()
      : existing.username;
    const nextDisplayName = req.body?.displayName !== undefined || req.body?.fullName !== undefined
      ? String(req.body.displayName ?? req.body.fullName ?? "").trim()
      : existing.display_name;
    const nextRole = req.body?.role !== undefined
      ? normalizeRole(req.body.role)
      : normalizeRole(existing.role);
    const nextIsActive = req.body?.isActive !== undefined || req.body?.is_active !== undefined
      ? (req.body.isActive !== false && req.body.is_active !== false)
      : existing.is_active !== false;
    const rawPassword = String(req.body?.password || req.body?.newPassword || "");

    if (!nextUsername || nextUsername.length < 3) {
      return res.status(400).json({ error: "اسم المستخدم يجب أن يكون 3 أحرف على الأقل." });
    }

    const dup = await pool.query(
      "SELECT id FROM admin_users WHERE LOWER(username) = $1 AND id <> $2 LIMIT 1",
      [nextUsername, targetId]
    );
    if (dup.rowCount > 0) {
      return res.status(409).json({ error: "اسم المستخدم مستخدم مسبقاً." });
    }

    if (!nextIsActive) {
      const activeCountRes = await pool.query(
        "SELECT COUNT(*)::int AS cnt FROM admin_users WHERE is_active = TRUE AND id <> $1",
        [targetId]
      );
      if ((activeCountRes.rows[0]?.cnt || 0) < 1) {
        return res.status(400).json({ error: "يجب الإبقاء على حساب واحد نشط على الأقل." });
      }
    }

    let nextHash = existing.password_hash;
    if (rawPassword) {
      if (rawPassword.length < 4) {
        return res.status(400).json({ error: "كلمة المرور يجب أن تكون 4 أحرف على الأقل." });
      }
      nextHash = hashAdminPassword(rawPassword);
    }

    const upd = await pool.query(
      `UPDATE admin_users
       SET username = $1, display_name = $2, role = $3, is_active = $4, password_hash = $5
       WHERE id = $6
       RETURNING id, username, display_name, role, is_active, created_at`,
      [nextUsername, nextDisplayName || nextUsername, nextRole, nextIsActive, nextHash, targetId]
    );

    return res.json({ ok: true, user: formatUserRow(upd.rows[0]) });
  } catch (error) {
    console.error("Update user error:", error);
    return res.status(500).json({ error: "تعذر تعديل بيانات الحساب." });
  }
}

async function handleDeleteUserById(req, res) {
  try {
    await ensureDefaultAdminAccount();
    const targetId = String(req.params.id || "").trim();
    const countRes = await pool.query("SELECT COUNT(*)::int AS cnt FROM admin_users");
    if ((countRes.rows[0]?.cnt || 0) <= 1) {
      return res.status(400).json({ error: "يجب الإبقاء على حساب واحد على الأقل في النظام." });
    }
    if (req.authUser && String(req.authUser.id) === targetId) {
      return res.status(400).json({ error: "لا يمكنك حذف الحساب النشط الذي تستخدمه حالياً." });
    }
    const delRes = await pool.query("DELETE FROM admin_users WHERE id = $1", [targetId]);
    if (!delRes.rowCount) {
      return res.status(404).json({ error: "الحساب غير موجود." });
    }
    return res.json({ ok: true });
  } catch (error) {
    console.error("Delete user error:", error);
    return res.status(500).json({ error: "تعذر حذف الحساب." });
  }
}

app.post("/api/auth/login", handleLogin);
app.put("/api/auth/profile", requireStaffOrAdmin, handleUpdateCurrentProfile);
app.patch("/api/auth/profile", requireStaffOrAdmin, handleUpdateCurrentProfile);

app.get("/api/auth/users", requireAdminRole, handleListUsers);
app.post("/api/auth/users", requireAdminRole, handleCreateUser);
app.patch("/api/auth/users/:id", requireAdminRole, handleUpdateUserById);
app.put("/api/auth/users/:id", requireAdminRole, handleUpdateUserById);
app.delete("/api/auth/users/:id", requireAdminRole, handleDeleteUserById);

app.get("/api/users", requireAdminRole, handleListUsers);
app.post("/api/users", requireAdminRole, handleCreateUser);
app.patch("/api/users/:id", requireAdminRole, handleUpdateUserById);
app.put("/api/users/:id", requireAdminRole, handleUpdateUserById);
app.delete("/api/users/:id", requireAdminRole, handleDeleteUserById);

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
    res.status(503).json({ error: "تعذر قراءة الحجوزات من قاعدة البيانات. تأكد من ربط PostgreSQL في Railway." });
  }
});

app.post("/api/bookings", requireStaffOrAdmin, async (req, res) => {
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
    const actor = String(req.authUser?.displayName || req.authUser?.username || booking.updatedBy || booking.createdBy || prevData.createdBy || "الإدارة").trim();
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

app.delete("/api/bookings/:id", requireStaffOrAdmin, async (req, res) => {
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
const GEMINI_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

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
