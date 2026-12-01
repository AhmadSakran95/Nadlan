// =======================================================================
// NadlanTours — نظام الحجوزات وعروض الأسعار والـ PDF المتوافق مع الآيفون
// =======================================================================
const STORAGE_KEY = "ndl_bookings_v1";
const GEMINI_MODEL = "gemini-2.5-flash";

let bookings = [];
let currentStations = [];
let activeCustomerBooking = null;
let extractTargetType = "flight";
let aiChatHistory = [];
let adminUnlocked = false;
let currentAdminAccount = null;
let adminUsersList = [];
let adminAuthToken = "";
let editingAdminUserId = null;
let ntSessionVouchers = {};
let ntQuotesList = [];
let ntQuoteSearchQuery = "";
let ntActiveQuotePasteTarget = { kind: "flight", index: 0 };

function showToast(msg) {
  const banner = document.getElementById("toast-banner");
  const textEl = document.getElementById("toast-message");
  if (!banner || !textEl) return;
  textEl.textContent = msg;
  banner.classList.remove("hidden");
  banner.classList.add("flex");
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => {
    banner.classList.add("hidden");
    banner.classList.remove("flex");
  }, 4000);
}
window.showToast = showToast;

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
window.escapeHtml = escapeHtml;

function fileToBase64Data(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || "");
      resolve(res.includes(",") ? res.split(",")[1] : res);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
window.fileToBase64Data = fileToBase64Data;

function ntFileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
window.ntFileToDataUrl = ntFileToDataUrl;

async function callGeminiApi(payload, maxRetries = 2) {
  let delay = 800;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch("/api/gemini", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (!res.ok) {
        if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, delay));
          delay *= 2;
          continue;
        }
        throw new Error(`HTTP ${res.status}`);
      }
      return await res.json();
    } catch (err) {
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, delay));
        delay *= 2;
        continue;
      }
      throw err;
    }
  }
  return null;
}
window.callGeminiApi = callGeminiApi;

function extractGeminiText(result) {
  const parts = result?.candidates?.[0]?.content?.parts || [];
  return parts.map((p) => p.text || "").join("\n").trim();
}
window.extractGeminiText = extractGeminiText;

function parseJsonLoose(rawText) {
  if (!rawText) return null;
  const cleaned = rawText.replace(/```json\s*/gi, "").replace(/```\s*/g, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch (_) {
    const m = cleaned.match(/\{[\s\S]*\}/);
    if (m) {
      try { return JSON.parse(m[0]); } catch (__) { return null; }
    }
    return null;
  }
}
window.parseJsonLoose = parseJsonLoose;

async function apiRequest(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || `تعذر الاتصال بالخادم (${response.status})`);
  }
  return payload;
}
window.apiRequest = apiRequest;

async function loadBookings() {
  try {
    const res = await apiRequest("/api/bookings");
    bookings = Array.isArray(res.bookings) ? res.bookings : [];
  } catch (_) {
    bookings = [];
  }
}
window.loadBookings = loadBookings;

// =======================================================================
// التنقل بين بوابة الزبون وقسم الإدارة والنوافذ المنبثقة (حل خطأ switchPortal)
// =======================================================================
function switchPortal(target) {
  const clientView =
    document.getElementById("client-portal") ||
    document.getElementById("clientPortal") ||
    document.getElementById("customer-view") ||
    document.querySelector('[data-portal="client"]');

  const adminView =
    document.getElementById("admin-portal") ||
    document.getElementById("adminPortal") ||
    document.getElementById("admin-view") ||
    document.querySelector('[data-portal="admin"]');

  if (target === "admin") {
    if (clientView) clientView.classList.add("hidden");
    if (adminView) adminView.classList.remove("hidden");
    showToast("تم التبديل إلى قسم الإدارة");
  } else {
    if (adminView) adminView.classList.add("hidden");
    if (clientView) clientView.classList.remove("hidden");
    showToast("تم التبديل إلى بوابة الزبون");
  }
}
window.switchPortal = switchPortal;

function openThemeModal() {
  const modal = document.getElementById("theme-modal") || document.getElementById("themeModal");
  if (modal) modal.classList.remove("hidden");
}
window.openThemeModal = openThemeModal;

function closeThemeModal() {
  const modal = document.getElementById("theme-modal") || document.getElementById("themeModal");
  if (modal) modal.classList.add("hidden");
}
window.closeThemeModal = closeThemeModal;

// =======================================================================
// محطات الحجز: إضافة فنادق وطيران وتوصيل بأي عدد مطلوب
// =======================================================================
function createStationObject(type) {
  const id = "st-" + Math.random().toString(36).slice(2, 9);
  if (type === "flight") {
    return { id, type: "flight", fromAirport: "", toAirport: "", flightNumber: "", airlinePnr: "", baggage: "", departureText: "", notes: "" };
  }
  if (type === "hotel") {
    return { id, type: "hotel", name: "", stars: "5 نجوم", checkIn: "", checkOut: "", nights: "", notes: "" };
  }
  if (type === "transfer") {
    return { id, type: "transfer", fromLocation: "", toLocation: "", pickupTime: "", notes: "" };
  }
  return { id, type: "tour", title: "", dateText: "", notes: "" };
}
window.createStationObject = createStationObject;

function addStation(type) {
  syncStationsFromDom();
  currentStations.push(createStationObject(type));
  renderStationsEditor();
  showToast(type === "hotel" ? "تمت إضافة فندق جديد للحجز" : type === "flight" ? "تمت إضافة رحلة طيران" : "تمت إضافة محطة توصيل");
}
window.addStation = addStation;

function removeStation(index) {
  syncStationsFromDom();
  currentStations.splice(index, 1);
  renderStationsEditor();
}
window.removeStation = removeStation;

function moveStation(index, direction) {
  syncStationsFromDom();
  const target = index + direction;
  if (target < 0 || target >= currentStations.length) return;
  const tmp = currentStations[index];
  currentStations[index] = currentStations[target];
  currentStations[target] = tmp;
  renderStationsEditor();
}
window.moveStation = moveStation;

function syncStationsFromDom() {
  for (let i = 0; i < currentStations.length; i++) {
    const st = currentStations[i];
    if (!st) continue;
    if (st.type === "flight") {
      st.fromAirport = document.getElementById(`st-${i}-from`)?.value.trim().toUpperCase() || "";
      st.toAirport = document.getElementById(`st-${i}-to`)?.value.trim().toUpperCase() || "";
      st.flightNumber = document.getElementById(`st-${i}-flightno`)?.value.trim().toUpperCase() || "";
      st.airlinePnr = document.getElementById(`st-${i}-apnr`)?.value.trim().toUpperCase() || "";
      st.baggage = document.getElementById(`st-${i}-baggage`)?.value.trim() || "";
      st.departureText = document.getElementById(`st-${i}-dep`)?.value.trim() || "";
      st.notes = document.getElementById(`st-${i}-notes`)?.value.trim() || "";
    } else if (st.type === "hotel") {
      st.name = document.getElementById(`st-${i}-name`)?.value.trim() || "";
      st.stars = document.getElementById(`st-${i}-stars`)?.value.trim() || "5 نجوم";
      st.checkIn = document.getElementById(`st-${i}-checkin`)?.value.trim() || "";
      st.checkOut = document.getElementById(`st-${i}-checkout`)?.value.trim() || "";
      st.nights = document.getElementById(`st-${i}-nights`)?.value.trim() || "";
      st.notes = document.getElementById(`st-${i}-notes`)?.value.trim() || "";
    } else if (st.type === "transfer") {
      st.fromLocation = document.getElementById(`st-${i}-fromloc`)?.value.trim() || "";
      st.toLocation = document.getElementById(`st-${i}-toloc`)?.value.trim() || "";
      st.pickupTime = document.getElementById(`st-${i}-time`)?.value.trim() || "";
      st.notes = document.getElementById(`st-${i}-notes`)?.value.trim() || "";
    } else {
      st.title = document.getElementById(`st-${i}-title`)?.value.trim() || "";
      st.dateText = document.getElementById(`st-${i}-date`)?.value.trim() || "";
      st.notes = document.getElementById(`st-${i}-notes`)?.value.trim() || "";
    }
  }
}
window.syncStationsFromDom = syncStationsFromDom;

function renderStationsEditor() {
  const container = document.getElementById("stations-container");
  if (!container) return;
  if (!currentStations.length) {
    container.innerHTML = `<div class="text-xs text-slate-400 bg-slate-50 border border-slate-200 rounded-2xl p-4 text-center">أضف فنادق، طيران، أو توصيل بأي عدد تريده من الأزرار بالأعلى.</div>`;
    return;
  }
  container.innerHTML = currentStations.map((st, idx) => {
    let body = "";
    if (st.type === "flight") {
      body = `
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <input id="st-${idx}-from" type="text" value="${escapeHtml(st.fromAirport)}" placeholder="من مطار (TLV)" class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold uppercase" />
          <input id="st-${idx}-to" type="text" value="${escapeHtml(st.toAirport)}" placeholder="إلى مطار (DXB)" class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold uppercase" />
          <input id="st-${idx}-dep" type="text" value="${escapeHtml(st.departureText)}" placeholder="تاريخ ووقت الإقلاع" class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold" />
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-2">
          <input id="st-${idx}-flightno" type="text" value="${escapeHtml(st.flightNumber)}" placeholder="رقم الطيران" class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold uppercase" />
          <input id="st-${idx}-apnr" type="text" value="${escapeHtml(st.airlinePnr)}" placeholder="PNR الطيران" class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold uppercase" />
          <input id="st-${idx}-baggage" type="text" value="${escapeHtml(st.baggage)}" placeholder="الحقائب" class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold" />
        </div>
        <input id="st-${idx}-notes" type="text" value="${escapeHtml(st.notes)}" placeholder="ملاحظات الرحلة" class="w-full mt-2 px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold" />
      `;
    } else if (st.type === "hotel") {
      body = `
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <input id="st-${idx}-name" type="text" value="${escapeHtml(st.name)}" placeholder="اسم الفندق" class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold" />
          <input id="st-${idx}-stars" type="text" value="${escapeHtml(st.stars)}" placeholder="التصنيف (5 نجوم)" class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold" />
          <input id="st-${idx}-nights" type="text" value="${escapeHtml(st.nights)}" placeholder="عدد الليالي" class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold" />
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-2">
          <input id="st-${idx}-checkin" type="text" value="${escapeHtml(st.checkIn)}" placeholder="تاريخ الدخول" class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold" />
          <input id="st-${idx}-checkout" type="text" value="${escapeHtml(st.checkOut)}" placeholder="تاريخ الخروج" class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold" />
          <input id="st-${idx}-notes" type="text" value="${escapeHtml(st.notes)}" placeholder="ملاحظات الفندق" class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold" />
        </div>
      `;
    } else if (st.type === "transfer") {
      body = `
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <input id="st-${idx}-fromloc" type="text" value="${escapeHtml(st.fromLocation)}" placeholder="من" class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold" />
          <input id="st-${idx}-toloc" type="text" value="${escapeHtml(st.toLocation)}" placeholder="إلى" class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold" />
          <input id="st-${idx}-time" type="text" value="${escapeHtml(st.pickupTime)}" placeholder="الوقت / السيارة" class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold" />
        </div>
        <input id="st-${idx}-notes" type="text" value="${escapeHtml(st.notes)}" placeholder="ملاحظات التوصيل" class="w-full mt-2 px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold" />
      `;
    } else {
      body = `
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <input id="st-${idx}-title" type="text" value="${escapeHtml(st.title)}" placeholder="عنوان الجولة" class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold" />
          <input id="st-${idx}-date" type="text" value="${escapeHtml(st.dateText)}" placeholder="التاريخ" class="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold" />
        </div>
        <input id="st-${idx}-notes" type="text" value="${escapeHtml(st.notes)}" placeholder="ملاحظات الجولة" class="w-full mt-2 px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold" />
      `;
    }

    const labelMap = { flight: "✈️ طيران", hotel: "🏨 فندق", transfer: "🚐 توصيل", tour: "🗺️ جولة" };
    return `
      <div class="bg-slate-50 border border-slate-200 rounded-2xl p-3.5">
        <div class="flex items-center justify-between gap-2 mb-2.5">
          <span class="text-xs font-black text-slate-900">${idx + 1}. ${labelMap[st.type] || "محطة"}</span>
          <div class="flex items-center gap-1">
            <button type="button" onclick="moveStation(${idx}, -1)" class="px-2 py-1 rounded-lg bg-white border text-xs font-bold cursor-pointer">↑</button>
            <button type="button" onclick="moveStation(${idx}, 1)" class="px-2 py-1 rounded-lg bg-white border text-xs font-bold cursor-pointer">↓</button>
            <button type="button" onclick="removeStation(${idx})" class="px-2 py-1 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 text-xs font-bold cursor-pointer">✕</button>
          </div>
        </div>
        ${body}
      </div>
    `;
  }).join("");
}
window.renderStationsEditor = renderStationsEditor;

// =======================================================================
// عروض الأسعار + إضافة أي عدد من الفنادق/الطيران/التوصيل
// + خلفية تلقائية حسب الدولة في PDF (مثل برج خليفة لدبي)
// + فتح آمن ومباشر للـ PDF على الآيفون بدون تعليق
// =======================================================================
function ntCreateEmptyQuoteDraft() {
  return {
    id: "q-" + Date.now(),
    quoteCode: "QT-" + Math.floor(1000 + Math.random() * 9000),
    customerName: "",
    customerPhone: "",
    destination: "",
    travelDates: "",
    adultsCount: 2,
    childrenCount: 0,
    currency: "ILS",
    flights: [
      { route: "", flightNumber: "", departureDate: "", returnDate: "", baggage: "", netPrice: "", sellPrice: "" }
    ],
    hotels: [
      { hotelName: "", city: "", stars: "5 نجوم", nights: "", checkIn: "", checkOut: "", boardType: "إفطار", netPrice: "", sellPrice: "" }
    ],
    transfers: [
      { route: "", pickupTime: "", vehicleType: "", netPrice: "", sellPrice: "" }
    ],
    useManualTotalSell: false,
    manualTotalSellPrice: "",
    aiFormattedItinerary: "",
    aiHighlightNotes: "نتمنى لكم رحلة سعيدة وموفقة مع ندلان تورز (NadlanTours) ✈️",
    internalAdminNotes: ""
  };
}
window.ntCreateEmptyQuoteDraft = ntCreateEmptyQuoteDraft;

let ntCurrentQuoteDraft = ntCreateEmptyQuoteDraft();

function ntNormalizeQuoteStructure(raw) {
  const base = ntCreateEmptyQuoteDraft();
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    ...base,
    ...src,
    adultsCount: Math.max(1, parseInt(src.adultsCount, 10) || 2),
    childrenCount: Math.max(0, parseInt(src.childrenCount, 10) || 0),
    flights: Array.isArray(src.flights) && src.flights.length ? src.flights : base.flights,
    hotels: Array.isArray(src.hotels) && src.hotels.length ? src.hotels : base.hotels,
    transfers: Array.isArray(src.transfers) && src.transfers.length ? src.transfers : base.transfers
  };
}
window.ntNormalizeQuoteStructure = ntNormalizeQuoteStructure;

function ntGetCurrencySymbol(code) {
  const c = String(code || "ILS").toUpperCase();
  if (c === "USD") return "$";
  if (c === "EUR") return "€";
  if (c === "AED") return "د.إ";
  if (c === "JOD") return "د.أ";
  return "₪";
}
window.ntGetCurrencySymbol = ntGetCurrencySymbol;

function ntComputeQuoteTotals(draft) {
  const d = ntNormalizeQuoteStructure(draft);
  const sumArr = (arr, field) =>
    (arr || []).reduce((acc, row) => {
      const n = parseFloat(row?.[field]);
      return acc + (Number.isFinite(n) && n > 0 ? n : 0);
    }, 0);

  const totalNet = sumArr(d.flights, "netPrice") + sumArr(d.hotels, "netPrice") + sumArr(d.transfers, "netPrice");
  const itemsSell = sumArr(d.flights, "sellPrice") + sumArr(d.hotels, "sellPrice") + sumArr(d.transfers, "sellPrice");
  const manualSell = parseFloat(d.manualTotalSellPrice);
  const totalSell = d.useManualTotalSell && Number.isFinite(manualSell) && manualSell > 0 ? manualSell : itemsSell;

  return { totalNet, totalSell, profit: totalSell - totalNet };
}
window.ntComputeQuoteTotals = ntComputeQuoteTotals;

function ntSetActiveQuotePasteTarget(kind, index) {
  ntActiveQuotePasteTarget = { kind: kind || "flight", index: Math.max(0, parseInt(index, 10) || 0) };
  const badge = document.getElementById("nt-q-paste-target-badge");
  const label = kind === "hotel" ? "فندق" : kind === "transfer" ? "توصيل" : "طيران";
  if (badge) badge.textContent = `🎯 هدف اللصق: ${label} #${ntActiveQuotePasteTarget.index + 1}`;
}
window.ntSetActiveQuotePasteTarget = ntSetActiveQuotePasteTarget;

function ntSyncQuoteDraftFromDom() {
  const d = ntNormalizeQuoteStructure(ntCurrentQuoteDraft);
  d.customerName = document.getElementById("nt-q-customer-name")?.value.trim() || "";
  d.customerPhone = document.getElementById("nt-q-customer-phone")?.value.trim() || "";
  d.destination = document.getElementById("nt-q-destination")?.value.trim() || "";
  d.travelDates = document.getElementById("nt-q-travel-dates")?.value.trim() || "";
  d.adultsCount = Math.max(1, parseInt(document.getElementById("nt-q-adults")?.value, 10) || 2);
  d.childrenCount = Math.max(0, parseInt(document.getElementById("nt-q-children")?.value, 10) || 0);
  d.currency = document.getElementById("nt-q-currency")?.value || "ILS";
  d.useManualTotalSell = Boolean(document.getElementById("nt-q-use-manual-total")?.checked);
  d.manualTotalSellPrice = document.getElementById("nt-q-manual-total")?.value || "";
  d.aiFormattedItinerary = document.getElementById("nt-q-ai-itinerary")?.value || "";
  d.aiHighlightNotes = document.getElementById("nt-q-ai-notes")?.value || "";
  d.internalAdminNotes = document.getElementById("nt-q-internal-notes")?.value || "";

  d.flights = d.flights.map((_, i) => ({
    route: document.getElementById(`nt-qf-${i}-route`)?.value.trim() || "",
    flightNumber: document.getElementById(`nt-qf-${i}-no`)?.value.trim() || "",
    departureDate: document.getElementById(`nt-qf-${i}-dep`)?.value.trim() || "",
    returnDate: document.getElementById(`nt-qf-${i}-ret`)?.value.trim() || "",
    baggage: document.getElementById(`nt-qf-${i}-bag`)?.value.trim() || "",
    netPrice: document.getElementById(`nt-qf-${i}-net`)?.value || "",
    sellPrice: document.getElementById(`nt-qf-${i}-sell`)?.value || ""
  }));

  d.hotels = d.hotels.map((_, i) => ({
    hotelName: document.getElementById(`nt-qh-${i}-name`)?.value.trim() || "",
    city: document.getElementById(`nt-qh-${i}-city`)?.value.trim() || "",
    stars: document.getElementById(`nt-qh-${i}-stars`)?.value || "5 نجوم",
    nights: document.getElementById(`nt-qh-${i}-nights`)?.value.trim() || "",
    checkIn: document.getElementById(`nt-qh-${i}-in`)?.value.trim() || "",
    checkOut: document.getElementById(`nt-qh-${i}-out`)?.value.trim() || "",
    boardType: document.getElementById(`nt-qh-${i}-board`)?.value.trim() || "",
    netPrice: document.getElementById(`nt-qh-${i}-net`)?.value || "",
    sellPrice: document.getElementById(`nt-qh-${i}-sell`)?.value || ""
  }));

  d.transfers = d.transfers.map((_, i) => ({
    route: document.getElementById(`nt-qt-${i}-route`)?.value.trim() || "",
    pickupTime: document.getElementById(`nt-qt-${i}-time`)?.value.trim() || "",
    vehicleType: document.getElementById(`nt-qt-${i}-veh`)?.value.trim() || "",
    netPrice: document.getElementById(`nt-qt-${i}-net`)?.value || "",
    sellPrice: document.getElementById(`nt-qt-${i}-sell`)?.value || ""
  }));

  ntCurrentQuoteDraft = d;
  return d;
}
window.ntSyncQuoteDraftFromDom = ntSyncQuoteDraftFromDom;

function ntResolveCountryPdfBackground(destinationText) {
  const t = String(destinationText || "").trim().toLowerCase();

  if (/دبي|dubai|الإمارات|الامارات|uae|emirates|أبوظبي|ابوظبي|abu dhabi|الشارقة|sharjah/.test(t)) {
    return {
      label: "دبي — خلفية برج خليفة والأفق الحديث",
      gradient: "linear-gradient(135deg, #091322 0%, #15395b 55%, #b68736 100%)",
      accent: "#f3c669",
      svg: `<svg viewBox="0 0 1200 320" preserveAspectRatio="xMidYMax slice" class="nt-pdf-bg-svg" xmlns="http://www.w3.org/2000/svg">
        <rect width="1200" height="320" fill="#091322" fill-opacity="0.25"/>
        <circle cx="960" cy="75" r="44" fill="#f6c96b" opacity="0.22"/>
        <rect x="90" y="160" width="54" height="160" fill="#0f233c" opacity="0.55"/>
        <rect x="160" y="125" width="66" height="195" fill="#132c4a" opacity="0.6"/>
        <rect x="780" y="140" width="64" height="180" fill="#132c4a" opacity="0.55"/>
        <rect x="860" y="105" width="76" height="215" fill="#173558" opacity="0.6"/>
        <polygon points="592,12 608,12 612,75 588,75" fill="#f3c669" opacity="0.58"/>
        <polygon points="586,75 614,75 620,130 580,130" fill="#e5b454" opacity="0.54"/>
        <polygon points="578,130 622,130 630,190 570,190" fill="#d8a341" opacity="0.52"/>
        <polygon points="568,190 632,190 644,320 556,320" fill="#c79132" opacity="0.5"/>
      </svg>`
    };
  }

  if (/باريس|فرنسا|paris|france|إيفل|eiffel/.test(t)) {
    return {
      label: "باريس — خلفية برج إيفل",
      gradient: "linear-gradient(135deg, #1b263b 0%, #2b3a55 60%, #9c7a4c 100%)",
      accent: "#e8c582",
      svg: `<svg viewBox="0 0 1200 320" preserveAspectRatio="xMidYMax slice" class="nt-pdf-bg-svg" xmlns="http://www.w3.org/2000/svg">
        <path d="M585,35 L615,35 L635,145 L685,310 L652,310 L626,225 L574,225 L548,310 L515,310 L565,145 Z" fill="none" stroke="#e8c582" stroke-width="3" opacity="0.38"/>
      </svg>`
    };
  }

  if (/إسطنبول|اسطنبول|تركيا|istanbul|turkey/.test(t)) {
    return {
      label: "إسطنبول — خلفية البوسفور والقباب",
      gradient: "linear-gradient(135deg, #0f2942 0%, #1d4ed8 55%, #b48a3c 100%)",
      accent: "#fcd34d",
      svg: `<svg viewBox="0 0 1200 320" preserveAspectRatio="xMidYMax slice" class="nt-pdf-bg-svg" xmlns="http://www.w3.org/2000/svg">
        <path d="M470,220 A130,95 0 0,1 730,220 Z" fill="#fcd34d" opacity="0.2"/>
        <rect x="445" y="90" width="14" height="230" fill="#fcd34d" opacity="0.25"/>
        <rect x="741" y="90" width="14" height="230" fill="#fcd34d" opacity="0.25"/>
      </svg>`
    };
  }

  return {
    label: `وجهة (${destinationText || "دولية"}) — خلفية ندلان تورز التلقائية`,
    gradient: "linear-gradient(135deg, #0f172a 0%, #1e3a8a 58%, #9a723a 100%)",
    accent: "#fbbf24",
    svg: `<svg viewBox="0 0 1200 320" preserveAspectRatio="xMidYMax slice" class="nt-pdf-bg-svg" xmlns="http://www.w3.org/2000/svg">
      <circle cx="980" cy="80" r="55" fill="#fbbf24" opacity="0.16"/>
    </svg>`
  };
}
window.ntResolveCountryPdfBackground = ntResolveCountryPdfBackground;

function ntRefreshQuotePriceSummary() {
  const d = ntSyncQuoteDraftFromDom();
  const totals = ntComputeQuoteTotals(d);
  const sym = ntGetCurrencySymbol(d.currency);
  const sellEl = document.getElementById("nt-q-summary-sell");
  const netEl = document.getElementById("nt-q-summary-net");
  const profEl = document.getElementById("nt-q-summary-profit");
  const bgBadge = document.getElementById("nt-q-dest-bg-badge");

  if (sellEl) sellEl.textContent = `${totals.totalSell.toLocaleString("en-US")} ${sym}`;
  if (netEl) netEl.textContent = `${totals.totalNet.toLocaleString("en-US")} ${sym}`;
  if (profEl) {
    profEl.textContent = `${totals.profit >= 0 ? "+" : ""}${totals.profit.toLocaleString("en-US")} ${sym}`;
    profEl.className = `text-lg font-black ${totals.profit >= 0 ? "text-emerald-400" : "text-rose-400"}`;
  }
  if (bgBadge) {
    const bgInfo = ntResolveCountryPdfBackground(d.destination || d.hotels?.[0]?.city || "");
    bgBadge.textContent = `🖼️ خلفية الـ PDF التلقائية: ${bgInfo.label}`;
  }
}
window.ntRefreshQuotePriceSummary = ntRefreshQuotePriceSummary;

function ntAddQuoteItem(kind) {
  const d = ntSyncQuoteDraftFromDom();
  if (kind === "flight") {
    d.flights.push({ route: "", flightNumber: "", departureDate: "", returnDate: "", baggage: "", netPrice: "", sellPrice: "" });
    ntSetActiveQuotePasteTarget("flight", d.flights.length - 1);
  } else if (kind === "hotel") {
    d.hotels.push({ hotelName: "", city: d.destination || "", stars: "5 نجوم", nights: "", checkIn: "", checkOut: "", boardType: "إفطار", netPrice: "", sellPrice: "" });
    ntSetActiveQuotePasteTarget("hotel", d.hotels.length - 1);
  } else {
    d.transfers.push({ route: "", pickupTime: "", vehicleType: "", netPrice: "", sellPrice: "" });
    ntSetActiveQuotePasteTarget("transfer", d.transfers.length - 1);
  }
  ntCurrentQuoteDraft = d;
  ntRenderQuoteBuilderWorkspace();
}
window.ntAddQuoteItem = ntAddQuoteItem;

function ntRemoveQuoteItem(kind, index) {
  const d = ntSyncQuoteDraftFromDom();
  if (kind === "flight" && d.flights.length > 1) d.flights.splice(index, 1);
  else if (kind === "hotel" && d.hotels.length > 1) d.hotels.splice(index, 1);
  else if (kind === "transfer" && d.transfers.length > 1) d.transfers.splice(index, 1);
  else {
    showToast("يجب الإبقاء على عنصر واحد على الأقل");
    return;
  }
  ntCurrentQuoteDraft = d;
  ntRenderQuoteBuilderWorkspace();
}
window.ntRemoveQuoteItem = ntRemoveQuoteItem;

function ntBuildCustomerQuotePdfHtml(draft) {
  const d = ntNormalizeQuoteStructure(draft);
  const totals = ntComputeQuoteTotals(d);
  const sym = ntGetCurrencySymbol(d.currency);
  const bg = ntResolveCountryPdfBackground(d.destination || d.hotels?.[0]?.city || "");

  const flightsRows = (d.flights || [])
    .filter((f) => f.route || f.flightNumber || f.departureDate || f.returnDate || f.baggage)
    .map((f, idx) => `
      <tr>
        <td>#${idx + 1}</td>
        <td><strong>${escapeHtml(f.route || "—")}</strong></td>
        <td>${escapeHtml(f.flightNumber || "—")}</td>
        <td>${escapeHtml(f.departureDate || "—")}</td>
        <td>${escapeHtml(f.returnDate || "—")}</td>
        <td>${escapeHtml(f.baggage || "—")}</td>
      </tr>
    `).join("");

  const hotelsCards = (d.hotels || [])
    .filter((h) => h.hotelName || h.city || h.nights || h.checkIn || h.checkOut)
    .map((h, idx) => `
      <div class="item-card">
        <div class="item-head">
          <span class="item-title">🏨 فندق ${idx + 1}: ${escapeHtml(h.hotelName || "فندق")}</span>
          <span class="pill">${escapeHtml(h.stars || "5 نجوم")}</span>
        </div>
        <div class="meta-row">
          ${h.city ? `<span>📍 المدينة: <strong>${escapeHtml(h.city)}</strong></span>` : ""}
          ${h.nights ? `<span>🌙 الليالي: <strong>${escapeHtml(h.nights)}</strong></span>` : ""}
          ${h.checkIn ? `<span>📥 الدخول: <strong>${escapeHtml(h.checkIn)}</strong></span>` : ""}
          ${h.checkOut ? `<span>📤 الخروج: <strong>${escapeHtml(h.checkOut)}</strong></span>` : ""}
        </div>
      </div>
    `).join("");

  const transfersCards = (d.transfers || [])
    .filter((t) => t.route || t.pickupTime || t.vehicleType)
    .map((t, idx) => `
      <div class="item-card">
        <div class="item-head">
          <span class="item-title">🚐 توصيل ${idx + 1}: ${escapeHtml(t.route || "خدمة توصيل")}</span>
          ${t.vehicleType ? `<span class="pill">${escapeHtml(t.vehicleType)}</span>` : ""}
        </div>
        ${t.pickupTime ? `<div class="meta-row"><span>⏰ الموعد: <strong>${escapeHtml(t.pickupTime)}</strong></span></div>` : ""}
      </div>
    `).join("");

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>عرض سعر — ${escapeHtml(d.customerName || "NadlanTours")}</title>
  <style>
    @page { size: A4; margin: 12mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { margin: 0; font-family: "Segoe UI", Tahoma, Arial, sans-serif; background: #f1f5f9; color: #0f172a; line-height: 1.55; }
    .ios-bar { position: sticky; top: 0; z-index: 20; background: #0f172a; color: #fff; padding: 10px 16px; display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
    .print-btn { background: #fbbf24; color: #0f172a; border: none; border-radius: 10px; padding: 8px 16px; font-size: 13px; font-weight: 900; cursor: pointer; }
    .sheet { max-width: 860px; margin: 18px auto 36px; background: #fff; border-radius: 22px; overflow: hidden; box-shadow: 0 18px 45px rgba(15,23,42,0.14); }
    .hero { position: relative; background: ${bg.gradient}; color: #fff; padding: 28px 26px 34px; overflow: hidden; }
    .nt-pdf-bg-svg { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; pointer-events: none; }
    .hero-content { position: relative; z-index: 2; }
    .brand-tag { display: inline-block; background: rgba(255,255,255,0.14); border: 1px solid rgba(255,255,255,0.28); padding: 4px 12px; border-radius: 999px; font-size: 12px; font-weight: 800; color: ${bg.accent}; margin-bottom: 8px; }
    .hero h1 { margin: 0 0 6px; font-size: 24px; font-weight: 900; }
    .content { padding: 22px 24px 28px; }
    .info-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(175px, 1fr)); gap: 10px; margin-bottom: 20px; }
    .info-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 14px; padding: 11px 13px; }
    .info-lbl { font-size: 11px; color: #64748b; font-weight: 700; display: block; }
    .info-val { font-size: 14px; color: #0f172a; font-weight: 900; margin-top: 2px; display: block; }
    h2 { font-size: 16px; font-weight: 900; color: #0f172a; margin: 20px 0 10px; padding-bottom: 6px; border-bottom: 2px solid #f1f5f9; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; margin-bottom: 14px; }
    th, td { border: 1px solid #e2e8f0; padding: 8px 10px; text-align: right; }
    th { background: #f8fafc; font-weight: 900; }
    .item-card { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 14px; padding: 12px 14px; margin-bottom: 10px; }
    .item-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
    .item-title { font-size: 14px; font-weight: 900; }
    .pill { background: #fef3c7; color: #92400e; padding: 2px 10px; border-radius: 999px; font-size: 11px; font-weight: 800; }
    .meta-row { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 6px; font-size: 12px; color: #334155; }
    .itinerary-box { background: #fffbeb; border: 1px solid #fde68a; border-radius: 16px; padding: 14px 16px; white-space: pre-line; font-size: 13px; }
    .total-banner { margin-top: 20px; background: #0f172a; color: #fff; border-radius: 18px; padding: 16px 20px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; }
    .total-amount { font-size: 22px; font-weight: 900; color: #fbbf24; }
    @media print { .ios-bar { display: none !important; } body { background: #fff; } .sheet { margin: 0; box-shadow: none; border-radius: 0; } }
  </style>
</head>
<body>
  <div class="ios-bar">
    <span style="font-size:12px;color:#fde68a;font-weight:700;">📱 على الآيفون: اضغط "حفظ / طباعة PDF" ثم اختر Share ← Save to Files</span>
    <button type="button" class="print-btn" onclick="window.print()">🖨️ حفظ / طباعة PDF</button>
  </div>
  <div class="sheet">
    <div class="hero">
      ${bg.svg}
      <div class="hero-content">
        <div class="brand-tag">NADLANTOURS • ندلان تورز للسياحة والسفر</div>
        <h1>عرض برنامج سفر — ${escapeHtml(d.destination || "وجهة السفر")}</h1>
        <div style="font-size:13px;">رقم العرض: <strong>${escapeHtml(d.quoteCode)}</strong> • ${escapeHtml(bg.label)}</div>
      </div>
    </div>
    <div class="content">
      <div class="info-grid">
        <div class="info-box"><span class="info-lbl">اسم الزبون</span><span class="info-val">${escapeHtml(d.customerName || "—")}</span></div>
        <div class="info-box"><span class="info-lbl">الوجهة</span><span class="info-val">${escapeHtml(d.destination || "—")}</span></div>
        <div class="info-box"><span class="info-lbl">تواريخ السفر</span><span class="info-val">${escapeHtml(d.travelDates || "حسب البرنامج")}</span></div>
        <div class="info-box"><span class="info-lbl">المسافرون</span><span class="info-val">${d.adultsCount} بالغين${d.childrenCount ? ` + ${d.childrenCount} أطفال` : ""}</span></div>
      </div>
      ${flightsRows ? `<h2>✈️ رحلات الطيران</h2><table><thead><tr><th>#</th><th>المسار</th><th>رقم الرحلة</th><th>الذهاب</th><th>العودة</th><th>الحقائب</th></tr></thead><tbody>${flightsRows}</tbody></table>` : ""}
      ${hotelsCards ? `<h2>🏨 الفنادق</h2>${hotelsCards}` : ""}
      ${transfersCards ? `<h2>🚐 التوصيل</h2>${transfersCards}` : ""}
      ${d.aiFormattedItinerary ? `<h2>✨ برنامج الرحلة</h2><div class="itinerary-box">${escapeHtml(d.aiFormattedItinerary)}</div>` : ""}
      <div class="total-banner">
        <div><div style="font-size:12px;color:#cbd5e1;font-weight:700;">الإجمالي المقترح</div></div>
        <div class="total-amount">${totals.totalSell.toLocaleString("en-US")} ${escapeHtml(sym)}</div>
      </div>
    </div>
  </div>
</body>
</html>`;
}
window.ntBuildCustomerQuotePdfHtml = ntBuildCustomerQuotePdfHtml;

// Opens immediately on iPhone / iOS Safari without hanging or spinner loops
function ntExportQuoteAsPdf(explicitQuote = null) {
  const sourceDraft = explicitQuote ? ntNormalizeQuoteStructure(explicitQuote) : ntSyncQuoteDraftFromDom();
  const html = ntBuildCustomerQuotePdfHtml(sourceDraft);

  try {
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const blobUrl = URL.createObjectURL(blob);
    const win = window.open(blobUrl, "_blank");
    if (win) {
      win.focus();
      setTimeout(() => {
        try { URL.revokeObjectURL(blobUrl); } catch (_) {}
      }, 60000);
      showToast("تم فتح ملف الـ PDF بنجاح");
      return;
    }
  } catch (_) {}

  const fallbackWin = window.open("", "_blank");
  if (fallbackWin && fallbackWin.document) {
    fallbackWin.document.open();
    fallbackWin.document.write(html);
    fallbackWin.document.close();
    fallbackWin.focus();
  } else {
    showToast("يرجى السماح بالنوافذ المنبثقة لفتح ملف الـ PDF");
  }
}
window.ntExportQuoteAsPdf = ntExportQuoteAsPdf;

async function ntSaveCurrentQuote() {
  const d = ntSyncQuoteDraftFromDom();
  if (!d.customerName) {
    showToast("يرجى إدخال اسم الزبون أولاً");
    return;
  }
  const res = await apiRequest("/api/quotes", {
    method: "POST",
    body: JSON.stringify(d)
  });
  const saved = ntNormalizeQuoteStructure(res?.quote || d);
  const idx = ntQuotesList.findIndex((q) => q.id === saved.id);
  if (idx !== -1) ntQuotesList[idx] = saved;
  else ntQuotesList.unshift(saved);
  ntCurrentQuoteDraft = saved;
  ntRenderQuoteBuilderWorkspace();
  showToast(`تم حفظ عرض السعر (${saved.quoteCode})`);
}
window.ntSaveCurrentQuote = ntSaveCurrentQuote;

function ntRenderSavedQuotesList() {
  const host = document.getElementById("nt-saved-quotes-list");
  if (!host) return;
  const q = ntQuoteSearchQuery.trim().toLowerCase();
  const list = q
    ? ntQuotesList.filter((item) =>
        `${item.customerName || ""} ${item.destination || ""} ${item.quoteCode || ""}`.toLowerCase().includes(q)
      )
    : ntQuotesList;

  if (!list.length) {
    host.innerHTML = `<div class="text-xs text-slate-400 text-center py-6">لا توجد عروض أسعار محفوظة</div>`;
    return;
  }

  host.innerHTML = list.map((item) => {
    const totals = ntComputeQuoteTotals(item);
    const sym = ntGetCurrencySymbol(item.currency);
    return `
      <div class="p-3 rounded-2xl border border-slate-200 bg-slate-50 space-y-2">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-black text-slate-900">${escapeHtml(item.customerName)}</span>
          <span class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-black">${escapeHtml(item.quoteCode)}</span>
        </div>
        <div class="text-[11px] text-slate-600 font-bold">الوجهة: ${escapeHtml(item.destination || "—")} • فنادق: ${(item.hotels || []).length} • الإجمالي: ${totals.totalSell.toLocaleString("en-US")} ${escapeHtml(sym)}</div>
        <div class="flex items-center gap-1.5 pt-1">
          <button type="button" onclick="ntCurrentQuoteDraft = ntNormalizeQuoteStructure(${JSON.stringify(item).replace(/"/g, "&quot;")}); ntRenderQuoteBuilderWorkspace();" class="px-2.5 py-1 rounded-lg bg-white border text-[11px] font-black cursor-pointer">تعديل</button>
          <button type="button" onclick='ntExportQuoteAsPdf(${JSON.stringify(item).replace(/'/g, "&#39;")})' class="px-2.5 py-1 rounded-lg bg-amber-400 text-slate-950 text-[11px] font-black cursor-pointer">PDF</button>
          <button type="button" onclick="ntDeleteSavedQuote('${escapeHtml(item.id)}')" class="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-black cursor-pointer">حذف</button>
        </div>
      </div>
    `;
  }).join("");
}
window.ntRenderSavedQuotesList = ntRenderSavedQuotesList;

async function ntDeleteSavedQuote(quoteId) {
  await apiRequest(`/api/quotes/${encodeURIComponent(quoteId)}`, { method: "DELETE" });
  ntQuotesList = ntQuotesList.filter((q) => q.id !== quoteId);
  ntRenderQuoteBuilderWorkspace();
  showToast("تم حذف العرض");
}
window.ntDeleteSavedQuote = ntDeleteSavedQuote;

function ntRenderQuoteBuilderWorkspace() {
  const host = document.getElementById("nt-admin-quotes-workspace");
  if (!host) return;
  const d = ntNormalizeQuoteStructure(ntCurrentQuoteDraft);
  const totals = ntComputeQuoteTotals(d);
  const sym = ntGetCurrencySymbol(d.currency);
  const destBg = ntResolveCountryPdfBackground(d.destination || d.hotels?.[0]?.city || "");

  const flightsHtml = d.flights.map((f, i) => `
    <div onclick="ntSetActiveQuotePasteTarget('flight', ${i})" class="rounded-2xl border border-sky-200 bg-sky-50/40 p-3.5 space-y-2">
      <div class="flex items-center justify-between">
        <span class="text-xs font-black text-sky-950">✈️ رحلة طيران #${i + 1}</span>
        <button type="button" onclick="event.stopPropagation(); ntRemoveQuoteItem('flight', ${i})" class="px-2 py-0.5 rounded-lg bg-rose-50 text-rose-700 text-xs font-black cursor-pointer">✕</button>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <input id="nt-qf-${i}-route" type="text" value="${escapeHtml(f.route)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="المسار (TLV - DXB)" class="px-3 py-2 rounded-xl border bg-white text-xs font-bold" />
        <input id="nt-qf-${i}-no" type="text" value="${escapeHtml(f.flightNumber)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="رقم الرحلة" class="px-3 py-2 rounded-xl border bg-white text-xs font-bold" />
        <input id="nt-qf-${i}-dep" type="text" value="${escapeHtml(f.departureDate)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="موعد الذهاب" class="px-3 py-2 rounded-xl border bg-white text-xs font-bold" />
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-4 gap-2">
        <input id="nt-qf-${i}-ret" type="text" value="${escapeHtml(f.returnDate)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="موعد العودة" class="px-3 py-2 rounded-xl border bg-white text-xs font-bold" />
        <input id="nt-qf-${i}-bag" type="text" value="${escapeHtml(f.baggage)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="الحقائب" class="px-3 py-2 rounded-xl border bg-white text-xs font-bold" />
        <input id="nt-qf-${i}-net" type="number" step="any" value="${escapeHtml(f.netPrice)}" oninput="ntRefreshQuotePriceSummary()" placeholder="سعر النت" class="px-3 py-2 rounded-xl border border-rose-200 bg-white text-xs font-black text-rose-800" dir="ltr" />
        <input id="nt-qf-${i}-sell" type="number" step="any" value="${escapeHtml(f.sellPrice)}" oninput="ntRefreshQuotePriceSummary()" placeholder="سعر الزبون" class="px-3 py-2 rounded-xl border border-emerald-200 bg-white text-xs font-black text-emerald-800" dir="ltr" />
      </div>
    </div>
  `).join("");

  const hotelsHtml = d.hotels.map((h, i) => `
    <div onclick="ntSetActiveQuotePasteTarget('hotel', ${i})" class="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-3.5 space-y-2">
      <div class="flex items-center justify-between">
        <span class="text-xs font-black text-indigo-950">🏨 فندق #${i + 1}</span>
        <button type="button" onclick="event.stopPropagation(); ntRemoveQuoteItem('hotel', ${i})" class="px-2 py-0.5 rounded-lg bg-rose-50 text-rose-700 text-xs font-black cursor-pointer">✕</button>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <input id="nt-qh-${i}-name" type="text" value="${escapeHtml(h.hotelName)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="اسم الفندق" class="px-3 py-2 rounded-xl border bg-white text-xs font-bold" />
        <input id="nt-qh-${i}-city" type="text" value="${escapeHtml(h.city)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="المدينة / المنطقة" class="px-3 py-2 rounded-xl border bg-white text-xs font-bold" />
        <input id="nt-qh-${i}-stars" type="text" value="${escapeHtml(h.stars)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="5 نجوم" class="px-3 py-2 rounded-xl border bg-white text-xs font-bold" />
      </div>
      <div class="grid grid-cols-2 sm:grid-cols-5 gap-2">
        <input id="nt-qh-${i}-nights" type="text" value="${escapeHtml(h.nights)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="عدد الليالي" class="px-3 py-2 rounded-xl border bg-white text-xs font-bold" />
        <input id="nt-qh-${i}-in" type="text" value="${escapeHtml(h.checkIn)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="تاريخ الدخول" class="px-3 py-2 rounded-xl border bg-white text-xs font-bold" />
        <input id="nt-qh-${i}-out" type="text" value="${escapeHtml(h.checkOut)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="تاريخ الخروج" class="px-3 py-2 rounded-xl border bg-white text-xs font-bold" />
        <input id="nt-qh-${i}-net" type="number" step="any" value="${escapeHtml(h.netPrice)}" oninput="ntRefreshQuotePriceSummary()" placeholder="سعر النت" class="px-3 py-2 rounded-xl border border-rose-200 bg-white text-xs font-black text-rose-800" dir="ltr" />
        <input id="nt-qh-${i}-sell" type="number" step="any" value="${escapeHtml(h.sellPrice)}" oninput="ntRefreshQuotePriceSummary()" placeholder="سعر الزبون" class="px-3 py-2 rounded-xl border border-emerald-200 bg-white text-xs font-black text-emerald-800" dir="ltr" />
      </div>
    </div>
  `).join("");

  const transfersHtml = d.transfers.map((t, i) => `
    <div onclick="ntSetActiveQuotePasteTarget('transfer', ${i})" class="rounded-2xl border border-amber-200 bg-amber-50/40 p-3.5 space-y-2">
      <div class="flex items-center justify-between">
        <span class="text-xs font-black text-amber-950">🚐 توصيل #${i + 1}</span>
        <button type="button" onclick="event.stopPropagation(); ntRemoveQuoteItem('transfer', ${i})" class="px-2 py-0.5 rounded-lg bg-rose-50 text-rose-700 text-xs font-black cursor-pointer">✕</button>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-5 gap-2">
        <input id="nt-qt-${i}-route" type="text" value="${escapeHtml(t.route)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="من / إلى" class="sm:col-span-2 px-3 py-2 rounded-xl border bg-white text-xs font-bold" />
        <input id="nt-qt-${i}-time" type="text" value="${escapeHtml(t.pickupTime)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="الوقت / السيارة" class="px-3 py-2 rounded-xl border bg-white text-xs font-bold" />
        <input id="nt-qt-${i}-net" type="number" step="any" value="${escapeHtml(t.netPrice)}" oninput="ntRefreshQuotePriceSummary()" placeholder="سعر النت" class="px-3 py-2 rounded-xl border border-rose-200 bg-white text-xs font-black text-rose-800" dir="ltr" />
        <input id="nt-qt-${i}-sell" type="number" step="any" value="${escapeHtml(t.sellPrice)}" oninput="ntRefreshQuotePriceSummary()" placeholder="سعر الزبون" class="px-3 py-2 rounded-xl border border-emerald-200 bg-white text-xs font-black text-emerald-800" dir="ltr" />
      </div>
    </div>
  `).join("");

  host.innerHTML = `
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <div class="lg:col-span-8 bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 space-y-5">
        <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div>
            <h2 class="text-base sm:text-lg font-black text-slate-900">💼 منشئ عروض الأسعار والرحلات المتعددة</h2>
            <p class="text-xs text-slate-500 font-bold">كود العرض: <strong>${escapeHtml(d.quoteCode)}</strong> • <span id="nt-q-paste-target-badge"></span></p>
          </div>
          <button type="button" onclick="ntCurrentQuoteDraft = ntCreateEmptyQuoteDraft(); ntRenderQuoteBuilderWorkspace();" class="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-black cursor-pointer">➕ عرض جديد</button>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label class="block text-xs font-extrabold text-slate-700 mb-1">اسم الزبون</label>
            <input id="nt-q-customer-name" type="text" value="${escapeHtml(d.customerName)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="الاسم الكامل" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs font-bold" />
          </div>
          <div>
            <label class="block text-xs font-extrabold text-slate-700 mb-1">الدولة / الوجهة (خلفية PDF تلقائية)</label>
            <input id="nt-q-destination" type="text" value="${escapeHtml(d.destination)}" oninput="ntRefreshQuotePriceSummary()" placeholder="مثال: دبي، باريس، إسطنبول" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs font-bold" />
          </div>
          <div>
            <label class="block text-xs font-extrabold text-slate-700 mb-1">العملة</label>
            <select id="nt-q-currency" onchange="ntRefreshQuotePriceSummary()" class="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs font-black bg-white">
              <option value="ILS" ${d.currency === "ILS" ? "selected" : ""}>شيقل (₪)</option>
              <option value="USD" ${d.currency === "USD" ? "selected" : ""}>دولار ($)</option>
              <option value="EUR" ${d.currency === "EUR" ? "selected" : ""}>يورو (€)</option>
              <option value="AED" ${d.currency === "AED" ? "selected" : ""}>درهم إماراتي</option>
              <option value="JOD" ${d.currency === "JOD" ? "selected" : ""}>دينار أردني</option>
            </select>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input id="nt-q-customer-phone" type="text" value="${escapeHtml(d.customerPhone)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="رقم الجوال" class="px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs font-bold" dir="ltr" />
          <input id="nt-q-travel-dates" type="text" value="${escapeHtml(d.travelDates)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="تواريخ السفر" class="px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs font-bold" />
          <div class="grid grid-cols-2 gap-2">
            <input id="nt-q-adults" type="number" min="1" value="${d.adultsCount}" oninput="ntSyncQuoteDraftFromDom()" class="px-2.5 py-2.5 rounded-xl border border-slate-300 text-xs font-bold" />
            <input id="nt-q-children" type="number" min="0" value="${d.childrenCount}" oninput="ntSyncQuoteDraftFromDom()" class="px-2.5 py-2.5 rounded-xl border border-slate-300 text-xs font-bold" />
          </div>
        </div>

        <div class="space-y-2.5 pt-2 border-t border-slate-100">
          <div class="flex items-center justify-between">
            <h3 class="text-sm font-black text-sky-950">✈️ رحلات الطيران (${d.flights.length})</h3>
            <button type="button" onclick="ntAddQuoteItem('flight')" class="px-3 py-1.5 rounded-xl bg-sky-600 text-white text-xs font-black cursor-pointer">+ إضافة رحلة طيران</button>
          </div>
          <div class="space-y-2.5">${flightsHtml}</div>
        </div>

        <div class="space-y-2.5 pt-2 border-t border-slate-100">
          <div class="flex items-center justify-between">
            <h3 class="text-sm font-black text-indigo-950">🏨 الفنادق (${d.hotels.length}) — أضف فندقاً إضافياً متى شئت</h3>
            <button type="button" onclick="ntAddQuoteItem('hotel')" class="px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-black cursor-pointer">+ إضافة فندق</button>
          </div>
          <div class="space-y-2.5">${hotelsHtml}</div>
        </div>

        <div class="space-y-2.5 pt-2 border-t border-slate-100">
          <div class="flex items-center justify-between">
            <h3 class="text-sm font-black text-amber-950">🚐 خدمات التوصيل (${d.transfers.length})</h3>
            <button type="button" onclick="ntAddQuoteItem('transfer')" class="px-3 py-1.5 rounded-xl bg-amber-500 text-slate-950 text-xs font-black cursor-pointer">+ إضافة توصيل</button>
          </div>
          <div class="space-y-2.5">${transfersHtml}</div>
        </div>

        <textarea id="nt-q-ai-itinerary" rows="3" oninput="ntSyncQuoteDraftFromDom()" placeholder="برنامج الرحلة المنسّق للزبون..." class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs font-bold">${escapeHtml(d.aiFormattedItinerary)}</textarea>
        <input id="nt-q-ai-notes" type="text" value="${escapeHtml(d.aiHighlightNotes)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="ملاحظة ختامية للزبون" class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-bold" />
        <input id="nt-q-internal-notes" type="text" value="${escapeHtml(d.internalAdminNotes)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="ملاحظات داخلية للإدارة (لا تظهر للزبون)" class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-bold" />

        <div class="flex flex-wrap items-center justify-between gap-3 pt-2">
          <button type="button" onclick="ntSaveCurrentQuote()" class="px-5 py-3 rounded-2xl bg-slate-900 text-white text-xs sm:text-sm font-black cursor-pointer">💾 حفظ العرض</button>
          <button type="button" onclick="ntExportQuoteAsPdf()" class="px-6 py-3 rounded-2xl bg-amber-400 hover:bg-amber-500 text-slate-950 text-xs sm:text-sm font-black shadow-md cursor-pointer">📄 فتح / تصدير PDF (آيفون متوافق)</button>
        </div>
      </div>

      <div class="lg:col-span-4 space-y-5">
        <div class="bg-slate-950 text-white rounded-3xl p-5 space-y-3">
          <div class="text-sm font-black text-amber-400">📊 ملخص الأسعار</div>
          <div id="nt-q-dest-bg-badge" class="rounded-xl bg-slate-900 border border-slate-800 px-3 py-2 text-[11px] font-bold text-sky-300">
            🖼️ خلفية الـ PDF التلقائية: ${escapeHtml(destBg.label)}
          </div>
          <div class="flex items-center justify-between bg-slate-900 px-3.5 py-2.5 rounded-xl text-xs">
            <span>إجمالي سعر الزبون:</span>
            <span id="nt-q-summary-sell" class="text-base font-black text-amber-300">${totals.totalSell.toLocaleString("en-US")} ${escapeHtml(sym)}</span>
          </div>
          <div class="flex items-center justify-between bg-slate-900 px-3.5 py-2.5 rounded-xl text-xs">
            <span>إجمالي سعر النت:</span>
            <span id="nt-q-summary-net" class="text-sm font-black text-rose-300">${totals.totalNet.toLocaleString("en-US")} ${escapeHtml(sym)}</span>
          </div>
          <div class="flex items-center justify-between bg-slate-900 px-3.5 py-2.5 rounded-xl text-xs">
            <span>الربح:</span>
            <span id="nt-q-summary-profit" class="text-lg font-black ${totals.profit >= 0 ? "text-emerald-400" : "text-rose-400"}">${totals.profit >= 0 ? "+" : ""}${totals.profit.toLocaleString("en-US")} ${escapeHtml(sym)}</span>
          </div>
          <label class="flex items-center gap-2 text-xs font-bold pt-1">
            <input id="nt-q-use-manual-total" type="checkbox" ${d.useManualTotalSell ? "checked" : ""} onchange="ntRefreshQuotePriceSummary()" />
            <span>سعر إجمالي مخصص</span>
          </label>
          <input id="nt-q-manual-total" type="number" step="any" value="${escapeHtml(d.manualTotalSellPrice)}" oninput="ntRefreshQuotePriceSummary()" placeholder="سعر مخصص..." class="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs font-black text-amber-300" dir="ltr" />
        </div>

        <div class="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
          <h3 class="text-sm font-black text-slate-900">🗂️ العروض المحفوظة</h3>
          <input type="text" value="${escapeHtml(ntQuoteSearchQuery)}" oninput="ntQuoteSearchQuery = this.value; ntRenderSavedQuotesList();" placeholder="بحث..." class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold" />
          <div id="nt-saved-quotes-list" class="space-y-2.5 max-h-[420px] overflow-y-auto"></div>
        </div>
      </div>
    </div>
  `;
  ntRenderSavedQuotesList();
  ntSetActiveQuotePasteTarget(ntActiveQuotePasteTarget.kind, ntActiveQuotePasteTarget.index);
}
window.ntRenderQuoteBuilderWorkspace = ntRenderQuoteBuilderWorkspace;

window.addEventListener("DOMContentLoaded", async () => {
  renderStationsEditor();
  await loadBookings();
  ntRenderQuoteBuilderWorkspace();
  try {
    const res = await apiRequest("/api/quotes");
    ntQuotesList = Array.isArray(res?.quotes) ? res.quotes.map(ntNormalizeQuoteStructure) : [];
    ntRenderSavedQuotesList();
  } catch (_) {}
});
