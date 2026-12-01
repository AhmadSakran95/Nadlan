window.currentStations = [];

// =======================================================================
// إضافة الطيران والفندق (إضافة سريعة + بحث + ربط بمحطات الحجز وعرض السعر)
// =======================================================================
let ntLastFlightSearchResults = [];
let ntLastHotelSearchResults = [];

function ntToggleFlightHotelDrawer(openState = null) {
  const drawer = document.getElementById("nt-flight-hotel-addon-panel");
  if (!drawer) return;
  const shouldOpen = openState === null ? drawer.classList.contains("hidden") : Boolean(openState);
  if (shouldOpen) {
    drawer.classList.remove("hidden");
    drawer.scrollIntoView({ behavior: "smooth", block: "start" });
  } else {
    drawer.classList.add("hidden");
  }
}

function ntQuickAddFlightStation() {
  const from = (document.getElementById("nt-fh-quick-flight-from")?.value || "").trim().toUpperCase();
  const to = (document.getElementById("nt-fh-quick-flight-to")?.value || "").trim().toUpperCase();
  const flightNo = (document.getElementById("nt-fh-quick-flight-no")?.value || "").trim().toUpperCase();
  const dep = (document.getElementById("nt-fh-quick-flight-dep")?.value || "").trim();
  const baggage = (document.getElementById("nt-fh-quick-flight-baggage")?.value || "").trim();
  const notes = (document.getElementById("nt-fh-quick-flight-notes")?.value || "").trim();

  if (!from && !to && !flightNo) {
    showToast("يرجى إدخال بيانات رحلة الطيران أولاً");
    return;
  }

  if (typeof syncStationsFromDom === "function") syncStationsFromDom();
  const st = typeof createStationObject === "function"
    ? createStationObject("flight")
    : { id: "st-" + Date.now(), type: "flight" };

  st.fromAirport = from;
  st.toAirport = to;
  st.flightNumber = flightNo;
  st.departureText = dep;
  st.baggage = baggage || "23 كجم + حقيبة يد";
  st.notes = notes;

  if (Array.isArray(window.currentStations)) {
    window.currentStations.push(st);
  }
  if (typeof renderStationsEditor === "function") renderStationsEditor();

  const mappedCity = typeof mapAirportCodeToCity === "function" ? mapAirportCodeToCity(to) : "";
  const destInput = document.getElementById("main-destination");
  if (mappedCity && destInput && !destInput.value.trim()) destInput.value = mappedCity;

  showToast(`✈️ تمت إضافة رحلة الطيران ${flightNo || `${from} -> ${to}`}`);
}

function ntQuickAddHotelStation() {
  const name = (document.getElementById("nt-fh-quick-hotel-name")?.value || "").trim();
  const stars = (document.getElementById("nt-fh-quick-hotel-stars")?.value || "5 نجوم").trim();
  const nights = (document.getElementById("nt-fh-quick-hotel-nights")?.value || "").trim();
  const checkIn = (document.getElementById("nt-fh-quick-hotel-checkin")?.value || "").trim();
  const checkOut = (document.getElementById("nt-fh-quick-hotel-checkout")?.value || "").trim();
  const city = (document.getElementById("nt-fh-quick-hotel-city")?.value || "").trim();
  const notes = (document.getElementById("nt-fh-quick-hotel-notes")?.value || "").trim();

  if (!name) {
    showToast("يرجى إدخال اسم الفندق أولاً");
    return;
  }

  if (typeof syncStationsFromDom === "function") syncStationsFromDom();
  const st = typeof createStationObject === "function"
    ? createStationObject("hotel")
    : { id: "st-" + Date.now(), type: "hotel" };

  st.name = name;
  st.stars = stars;
  st.nights = nights;
  st.checkIn = checkIn;
  st.checkOut = checkOut;
  st.notes = notes;

  if (Array.isArray(window.currentStations)) {
    window.currentStations.push(st);
  }
  if (typeof renderStationsEditor === "function") renderStationsEditor();

  const destInput = document.getElementById("main-destination");
  if (city && destInput && !destInput.value.trim()) destInput.value = city;

  showToast(`🏨 تمت إضافة فندق ${name}`);
}

async function ntSearchFlightsAddon() {
  const from = (document.getElementById("nt-fh-flight-from")?.value || "").trim().toUpperCase();
  const to = (document.getElementById("nt-fh-flight-to")?.value || "").trim().toUpperCase();
  const date = (document.getElementById("nt-fh-flight-date")?.value || "").trim();
  const returnDate = (document.getElementById("nt-fh-flight-return")?.value || "").trim();
  const adults = parseInt(document.getElementById("nt-fh-flight-adults")?.value || "1", 10) || 1;
  const resultsEl = document.getElementById("nt-fh-flights-results");

  if (!from || !to) {
    showToast("يرجى إدخال رمز مطار المغادرة والوصول");
    return;
  }

  if (resultsEl) {
    resultsEl.innerHTML = `<div class="text-xs font-bold text-slate-500 py-3 text-center">⏳ جاري البحث عن رحلات الطيران...</div>`;
  }

  try {
    const qs = new URLSearchParams({ from, to, date, returnDate, adults: String(adults) });
    const res = await fetch(`/api/flights?${qs.toString()}`);
    const data = await res.json().catch(() => ({}));
    const list = Array.isArray(data?.flights) ? data.flights : [];
    ntLastFlightSearchResults = list;

    if (!resultsEl) return;
    resultsEl.innerHTML = list
      .map((f, idx) => `
        <div class="p-3 rounded-2xl border border-sky-200 bg-sky-50/40 flex flex-wrap items-center justify-between gap-2">
          <div class="space-y-0.5">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="text-xs font-black text-slate-900">✈️ ${escapeHtml(f.airline || "طيران")}</span>
              <span class="px-2 py-0.5 rounded-full bg-sky-100 text-sky-900 text-[11px] font-black" dir="ltr">${escapeHtml(f.flightNumber || "")}</span>
            </div>
            <p class="text-[11px] font-bold text-slate-700" dir="ltr">${escapeHtml(f.from || from)} ➔ ${escapeHtml(f.to || to)} | ${escapeHtml(f.departTime || "")} - ${escapeHtml(f.arriveTime || "")}</p>
          </div>
          <button type="button" onclick="ntAddFlightResultToBooking(${idx})" class="px-3 py-1.5 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-xs font-black cursor-pointer">
            + إضافة للحجز
          </button>
        </div>
      `)
      .join("");
  } catch (_) {
    if (resultsEl) {
      resultsEl.innerHTML = `<div class="text-xs font-bold text-rose-600 py-3 text-center">تعذر البحث عن الرحلات حالياً</div>`;
    }
  }
}

function ntAddFlightResultToBooking(idx) {
  const f = ntLastFlightSearchResults[idx];
  if (!f) return;
  if (typeof syncStationsFromDom === "function") syncStationsFromDom();
  const st = typeof createStationObject === "function" ? createStationObject("flight") : { id: "st-" + Date.now(), type: "flight" };
  st.fromAirport = String(f.from || "").trim().toUpperCase();
  st.toAirport = String(f.to || "").trim().toUpperCase();
  st.flightNumber = String(f.flightNumber || "").trim().toUpperCase();
  st.baggage = String(f.baggage || "").trim();
  const datePart = (document.getElementById("nt-fh-flight-date")?.value || "").trim();
  st.departureText = [datePart, f.departTime].filter(Boolean).join(" ").trim();
  st.notes = `${f.airline || ""} (${f.stops || ""})`.trim();
  if (Array.isArray(window.currentStations)) window.currentStations.push(st);
  if (typeof renderStationsEditor === "function") renderStationsEditor();
  showToast(`✈️ تمت إضافة رحلة ${st.flightNumber || st.toAirport}`);
}

async function ntSearchHotelsAddon() {
  const city = (document.getElementById("nt-fh-hotel-city")?.value || "").trim();
  const checkIn = (document.getElementById("nt-fh-hotel-checkin")?.value || "").trim();
  const checkOut = (document.getElementById("nt-fh-hotel-checkout")?.value || "").trim();
  const guests = parseInt(document.getElementById("nt-fh-hotel-guests")?.value || "2", 10) || 2;
  const resultsEl = document.getElementById("nt-fh-hotels-results");

  if (!city) {
    showToast("يرجى إدخال اسم المدينة للبحث عن الفنادق");
    return;
  }

  if (resultsEl) {
    resultsEl.innerHTML = `<div class="text-xs font-bold text-slate-500 py-3 text-center">⏳ جاري البحث عن الفنادق...</div>`;
  }

  try {
    const qs = new URLSearchParams({ city, checkIn, checkOut, guests: String(guests) });
    const res = await fetch(`/api/hotels?${qs.toString()}`);
    const data = await res.json().catch(() => ({}));
    const list = Array.isArray(data?.hotels) ? data.hotels : [];
    ntLastHotelSearchResults = list;

    if (!resultsEl) return;
    resultsEl.innerHTML = list
      .map((h, idx) => `
        <div class="p-3 rounded-2xl border border-indigo-200 bg-indigo-50/40 flex flex-wrap items-center justify-between gap-2">
          <div class="space-y-0.5">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="text-xs font-black text-slate-900">🏨 ${escapeHtml(h.name || "فندق")}</span>
              <span class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[11px] font-black">${escapeHtml(h.stars || "5 نجوم")}</span>
            </div>
            <p class="text-[11px] font-bold text-slate-700">📍 ${escapeHtml(h.area || city)} • ${escapeHtml(h.board || "إفطار")}</p>
          </div>
          <button type="button" onclick="ntAddHotelResultToBooking(${idx})" class="px-3 py-1.5 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-xs font-black cursor-pointer">
            + إضافة للحجز
          </button>
        </div>
      `)
      .join("");
  } catch (_) {
    if (resultsEl) {
      resultsEl.innerHTML = `<div class="text-xs font-bold text-rose-600 py-3 text-center">تعذر البحث عن الفنادق حالياً</div>`;
    }
  }
}

function ntAddHotelResultToBooking(idx) {
  const h = ntLastHotelSearchResults[idx];
  if (!h) return;
  if (typeof syncStationsFromDom === "function") syncStationsFromDom();
  const st = typeof createStationObject === "function" ? createStationObject("hotel") : { id: "st-" + Date.now(), type: "hotel" };
  st.name = String(h.name || "").trim();
  st.stars = String(h.stars || "5 نجوم").trim();
  st.checkIn = (document.getElementById("nt-fh-hotel-checkin")?.value || "").trim();
  st.checkOut = (document.getElementById("nt-fh-hotel-checkout")?.value || "").trim();
  st.notes = `${h.board || ""} • ${h.area || ""}`.trim();
  if (Array.isArray(window.currentStations)) window.currentStations.push(st);
  if (typeof renderStationsEditor === "function") renderStationsEditor();
  showToast(`🏨 تمت إضافة فندق ${st.name}`);
}

function ntInjectFlightHotelAddonModule() {
  const adminSec = document.getElementById("admin-section");
  if (!adminSec) return;

  if (!document.getElementById("nt-flight-hotel-addon-panel")) {
    const panel = document.createElement("div");
    panel.id = "nt-flight-hotel-addon-panel";
    panel.className = "mb-6 rounded-3xl bg-white border-2 border-sky-300/80 p-5 sm:p-6 shadow-md space-y-5";
    panel.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
        <div>
          <h3 class="text-base sm:text-lg font-black text-slate-900">✈️🏨 إضافة فندق وطيران</h3>
          <p class="text-xs font-bold text-slate-500">إضافة سريعة أو بحث عن رحلات الطيران والفنادق وإضافتها مباشرة إلى الحجز</p>
        </div>
        <button type="button" onclick="ntToggleFlightHotelDrawer(false)" class="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-extrabold cursor-pointer">
          إخفاء / إظهار
        </button>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <!-- إضافة وبحث طيران -->
        <div class="rounded-2xl border border-sky-200 bg-slate-50/70 p-4 space-y-3">
          <h4 class="text-sm font-black text-sky-950">✈️ إضافة طيران</h4>
          <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <input id="nt-fh-quick-flight-from" type="text" placeholder="من مطار (TLV)" class="px-3 py-2 rounded-xl border border-slate-300 text-xs font-extrabold uppercase bg-white" />
            <input id="nt-fh-quick-flight-to" type="text" placeholder="إلى مطار (IST)" class="px-3 py-2 rounded-xl border border-slate-300 text-xs font-extrabold uppercase bg-white" />
            <input id="nt-fh-quick-flight-no" type="text" placeholder="رقم الرحلة (TK 789)" class="px-3 py-2 rounded-xl border border-slate-300 text-xs font-extrabold uppercase bg-white" />
            <input id="nt-fh-quick-flight-dep" type="text" placeholder="موعد الإقلاع" class="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
            <input id="nt-fh-quick-flight-baggage" type="text" placeholder="الحقائب (23 كجم)" class="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
            <input id="nt-fh-quick-flight-notes" type="text" placeholder="ملاحظات الطيران" class="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
          </div>
          <button type="button" onclick="ntQuickAddFlightStation()" class="w-full px-4 py-2 rounded-xl bg-sky-700 hover:bg-sky-800 text-white text-xs font-black cursor-pointer">
            + إضافة رحلة الطيران للحجز
          </button>

          <div class="pt-2 border-t border-slate-200 space-y-2">
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <input id="nt-fh-flight-from" type="text" placeholder="من (TLV)" class="px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs font-extrabold uppercase bg-white" />
              <input id="nt-fh-flight-to" type="text" placeholder="إلى (IST)" class="px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs font-extrabold uppercase bg-white" />
              <input id="nt-fh-flight-date" type="text" placeholder="تاريخ الذهاب" class="px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
              <input id="nt-fh-flight-return" type="text" placeholder="تاريخ العودة" class="px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
            </div>
            <div class="flex items-center gap-2">
              <input id="nt-fh-flight-adults" type="number" min="1" max="9" value="2" class="w-16 px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs font-black bg-white" />
              <button type="button" onclick="ntSearchFlightsAddon()" class="flex-1 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold cursor-pointer">
                🔍 بحث عن رحلات
              </button>
            </div>
            <div id="nt-fh-flights-results" class="space-y-2 max-h-56 overflow-y-auto"></div>
          </div>
        </div>

        <!-- إضافة وبحث فندق -->
        <div class="rounded-2xl border border-indigo-200 bg-slate-50/70 p-4 space-y-3">
          <h4 class="text-sm font-black text-indigo-950">🏨 إضافة فندق</h4>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input id="nt-fh-quick-hotel-name" type="text" placeholder="اسم الفندق" class="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
            <select id="nt-fh-quick-hotel-stars" class="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white">
              <option value="5 نجوم">5 نجوم</option>
              <option value="4 نجوم">4 نجوم</option>
              <option value="3 نجوم">3 نجوم</option>
            </select>
            <input id="nt-fh-quick-hotel-nights" type="text" placeholder="عدد الليالي" class="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
            <input id="nt-fh-quick-hotel-checkin" type="text" placeholder="تاريخ الدخول" class="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
            <input id="nt-fh-quick-hotel-checkout" type="text" placeholder="تاريخ الخروج" class="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
            <input id="nt-fh-quick-hotel-city" type="text" placeholder="المدينة" class="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
          </div>
          <input id="nt-fh-quick-hotel-notes" type="text" placeholder="ملاحظات الفندق (إفطار / غرفة / رقم الحجز)" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
          <button type="button" onclick="ntQuickAddHotelStation()" class="w-full px-4 py-2 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-black cursor-pointer">
            + إضافة الفندق للحجز
          </button>

          <div class="pt-2 border-t border-slate-200 space-y-2">
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input id="nt-fh-hotel-city" type="text" placeholder="المدينة" class="px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
              <input id="nt-fh-hotel-checkin" type="text" placeholder="دخول" class="px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
              <input id="nt-fh-hotel-checkout" type="text" placeholder="خروج" class="px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
            </div>
            <div class="flex items-center gap-2">
              <input id="nt-fh-hotel-guests" type="number" min="1" max="10" value="2" class="w-16 px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs font-black bg-white" />
              <button type="button" onclick="ntSearchHotelsAddon()" class="flex-1 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold cursor-pointer">
                🔍 بحث عن فنادق
              </button>
            </div>
            <div id="nt-fh-hotels-results" class="space-y-2 max-h-56 overflow-y-auto"></div>
          </div>
        </div>
      </div>
    `;
    adminSec.insertBefore(panel, adminSec.firstChild);
  }
}

window.addEventListener("DOMContentLoaded", () => {
  setTimeout(() => {
    ntInjectFlightHotelAddonModule();
  }, 200);
});
