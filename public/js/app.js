// =======================================================================
// الثوابت وحالة التطبيق
// =======================================================================
const STORAGE_KEY = "ndl_bookings_v1";
const DEST_CACHE_PREFIX = "ndl_dest_info_verified_v4_";
const GEMINI_MODEL = "gemini-2.5-flash";

const AIRPORT_TO_CITY = {
  BUS: "باتومي",
  TBS: "تبليسي",
  IST: "إسطنبول",
  SAW: "إسطنبول",
  AYT: "أنطاليا",
  TZX: "طرابزون",
  DXB: "دبي",
  DWC: "دبي",
  AUH: "أبوظبي",
  SHJ: "الشارقة",
  AMM: "عمّان",
  CAI: "القاهرة",
  DOH: "الدوحة",
  JED: "جدة",
  RUH: "الرياض",
  TLV: "تل أبيب",
  LCA: "لارنكا",
  ATH: "أثينا",
  CDG: "باريس",
  LHR: "لندن",
  AMS: "أمستردام",
  FRA: "فرانكفورت",
  FCO: "روما",
  MXP: "ميلانو",
  BCN: "برشلونة",
  MAD: "مدريد",
  VIE: "فيينا",
  ZRH: "زيورخ",
  PRG: "براغ",
  BUD: "بودابست",
  OTP: "بوخارست",
  SOF: "صوفيا",
  BEG: "بلغراد",
  TIA: "تيرانا",
  JFK: "نيويورك",
  LAX: "لوس أنجلوس"
};

const AIRLINE_CHECKIN_DIRECTORY = {
  KL: { name: "KLM", url: "https://www.klm.com/check-in" },
  AF: { name: "Air France", url: "https://www.airfrance.com/check-in" },
  TK: { name: "Turkish Airlines", url: "https://www.turkishairlines.com/en-int/flights/manage-booking/" },
  EK: { name: "Emirates", url: "https://www.emirates.com/ae/arabic/manage-booking/online-check-in/" },
  QR: { name: "Qatar Airways", url: "https://www.qatarairways.com/en/services-activities/check-in-online.html" },
  EY: { name: "Etihad Airways", url: "https://www.etihad.com/en/manage/check-in" },
  RJ: { name: "Royal Jordanian", url: "https://www.rj.com/en/online-check-in" },
  LH: { name: "Lufthansa", url: "https://www.lufthansa.com/xx/en/online-check-in" },
  BA: { name: "British Airways", url: "https://www.britishairways.com/travel/olci/public/en_gb" },
  FZ: { name: "flydubai", url: "https://www.flydubai.com/en/plan/check-in" },
  G9: { name: "Air Arabia", url: "https://www.airarabia.com/en/online-check-in" },
  MS: { name: "EgyptAir", url: "https://www.egyptair.com/en/fly/Pages/Check-In.aspx" },
  SV: { name: "Saudia", url: "https://www.saudia.com/before-flying/check-in-information" },
  PC: { name: "Pegasus Airlines", url: "https://www.flypgs.com/en/online-check-in" },
  W6: { name: "Wizz Air", url: "https://wizzair.com/en-gb/check-in" },
  FR: { name: "Ryanair", url: "https://www.ryanair.com/gb/en/check-in" },
  U2: { name: "easyJet", url: "https://www.easyjet.com/en/check-in" },
  LY: { name: "El Al", url: "https://www.elal.com/eng/flightinfo/checkin" },
  IZ: { name: "Arkia", url: "https://www.arkia.com/check-in" },
  "6H": { name: "Israir", url: "https://www.israir.co.il/check-in" }
};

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

// =======================================================================
// أدوات مساعدة عامة
// =======================================================================
function showToast(msg) {
  const banner = document.getElementById("toast-banner");
  const textEl = document.getElementById("toast-message");
  if (!banner || !textEl) return;
  textEl.textContent = msg;
  banner.classList.remove("hidden");
  banner.classList.add("flex");
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(hideToast, 4000);
}

function hideToast() {
  const banner = document.getElementById("toast-banner");
  if (!banner) return;
  banner.classList.add("hidden");
  banner.classList.remove("flex");
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function getTodayFormatted() {
  const now = new Date();
  return now.toLocaleDateString("ar-EG", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric"
  });
}

function mapAirportCodeToCity(codeOrText) {
  const clean = String(codeOrText || "").trim().toUpperCase();
  const match = clean.match(/\b([A-Z]{3})\b/);
  const code = match ? match[1] : clean;
  return AIRPORT_TO_CITY[code] || "";
}

function generateNextNdlCode() {
  let maxNum = 9;
  for (const b of bookings) {
    const m = String(b.pnr || "").toUpperCase().match(/^NDL(\d+)$/);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return `NDL${maxNum + 1}`;
}

function copyTextToClipboard(text, successMsg = "تم النسخ بنجاح") {
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
    showToast(successMsg);
  } catch (err) {
    showToast("تعذر النسخ تلقائياً");
  }
}

// =======================================================================
// استدعاء Gemini مع إعادة محاولة (Exponential Backoff)
// =======================================================================
async function callGeminiApi(payload, maxRetries = 3) {
  let delay = 1000;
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
        throw new Error(`Gemini API HTTP ${res.status}`);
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

function extractGeminiText(result) {
  const parts = result?.candidates?.[0]?.content?.parts || [];
  return parts.map((p) => p.text || "").join("\n").trim();
}

function parseJsonLoose(rawText) {
  if (!rawText) return null;
  const cleaned = rawText
    .replace(/```json\s*/gi, "")
    .replace(/```\s*/g, "")
    .trim();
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

// =======================================================================
// إدارة الحجوزات عبر قاعدة بيانات Railway PostgreSQL
// =======================================================================
async function apiRequest(url, options = {}) {
  const authHeaders = adminAuthToken
    ? { Authorization: `Bearer ${adminAuthToken}` }
    : {};
  const response = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...authHeaders,
      ...(options.headers || {})
    }
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || `تعذر الاتصال بالخادم (${response.status})`);
  }
  return payload;
}

async function loadBookings() {
  try {
    let result = await apiRequest("/api/bookings");
    bookings = Array.isArray(result.bookings) ? result.bookings : [];

    const legacyRaw = localStorage.getItem(STORAGE_KEY);
    if (bookings.length === 0 && legacyRaw) {
      let legacyBookings = [];
      try { legacyBookings = JSON.parse(legacyRaw); } catch (_) {}
      if (Array.isArray(legacyBookings) && legacyBookings.length) {
        for (const booking of legacyBookings) {
          await apiRequest("/api/bookings", {
            method: "POST",
            body: JSON.stringify(booking)
          });
        }
        result = await apiRequest("/api/bookings");
        bookings = Array.isArray(result.bookings) ? result.bookings : [];
      }
    }

    localStorage.removeItem(STORAGE_KEY);
  } catch (err) {
    bookings = [];
    console.error("Bookings database load failed:", err);
    showToast("تعذر تحميل الحجوزات من قاعدة البيانات. تأكدي من ربط PostgreSQL في Railway.");
  }
}

// =======================================================================
// حماية قسم الإدارة وتعديل الحساب وإدارة الموظفين والصلاحيات
// =======================================================================
function normalizeAdminRole(role) {
  const r = String(role || "staff").trim().toLowerCase();
  if (r === "admin" || r === "superadmin" || r === "مدير") return "admin";
  if (r === "viewer" || r === "مشاهد") return "viewer";
  return "staff";
}

function getAdminRoleLabel(role) {
  const norm = normalizeAdminRole(role);
  if (norm === "admin") return "مدير نظام (صلاحية كاملة)";
  if (norm === "viewer") return "مشاهد (عرض فقط)";
  return "موظف حجوزات (إدارة الحجوزات)";
}

function syncAdminSessionBadge() {
  const badge = document.getElementById("admin-active-user-badge");
  const curUserEl = document.getElementById("current-account-username");
  const curNameEl = document.getElementById("current-account-display-name");
  const curRoleEl = document.getElementById("current-account-role");

  const username = currentAdminAccount?.username || "admin";
  const displayName = currentAdminAccount?.displayName || currentAdminAccount?.fullName || username;
  const roleLabel = getAdminRoleLabel(currentAdminAccount?.role || "admin");

  if (badge) {
    badge.textContent = `👤 المستخدم الحالي: ${displayName} (@${username})`;
  }
  if (curUserEl && document.activeElement !== curUserEl) {
    curUserEl.value = username;
  }
  if (curNameEl && document.activeElement !== curNameEl) {
    curNameEl.value = displayName;
  }
  if (curRoleEl) {
    curRoleEl.textContent = roleLabel;
  }
}

function openAdminCodeModal() {
  if (adminUnlocked) {
    switchPortal("admin");
    return;
  }
  const modal = document.getElementById("admin-code-modal");
  const userInput = document.getElementById("admin-username-input");
  const passInput = document.getElementById("admin-code-input");
  const errEl = document.getElementById("admin-code-error");
  if (errEl) errEl.classList.add("hidden");
  if (userInput) {
    userInput.value = "";
    setTimeout(() => userInput.focus(), 50);
  }
  if (passInput) passInput.value = "";
  if (modal) {
    modal.classList.remove("hidden");
    modal.classList.add("flex");
  }
}

function closeAdminCodeModal() {
  const modal = document.getElementById("admin-code-modal");
  if (modal) {
    modal.classList.add("hidden");
    modal.classList.remove("flex");
  }
}

async function submitAdminCode(event) {
  event.preventDefault();
  const userInput = document.getElementById("admin-username-input");
  const passInput = document.getElementById("admin-code-input");
  const errEl = document.getElementById("admin-code-error");
  const username = (userInput?.value || "").trim();
  const password = passInput?.value || "";

  if (!username || !password) {
    if (errEl) {
      errEl.textContent = "يرجى إدخال اسم المستخدم وكلمة المرور";
      errEl.classList.remove("hidden");
    }
    return;
  }

  try {
    const res = await apiRequest("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password })
    });
    const account = res?.user || res?.data?.user || null;
    if ((res?.ok || res?.token || account) && account) {
      if (account.isActive === false || account.is_active === false) {
        if (errEl) {
          errEl.textContent = "هذا الحساب معطّل حالياً";
          errEl.classList.remove("hidden");
        }
        return;
      }
      adminUnlocked = true;
      currentAdminAccount = {
        ...account,
        displayName: account.displayName || account.fullName || account.username,
        role: normalizeAdminRole(account.role || "admin")
      };
      if (res.token) adminAuthToken = res.token;
      if (errEl) errEl.classList.add("hidden");
      closeAdminCodeModal();
      syncAdminSessionBadge();
      await fetchAdminUsers();
      switchPortal("admin");
      showToast(`أهلاً بك ${currentAdminAccount.displayName || currentAdminAccount.username}`);
    } else if (errEl) {
      errEl.textContent = res?.error || "اسم المستخدم أو كلمة المرور غير صحيحة";
      errEl.classList.remove("hidden");
    }
  } catch (err) {
    if (errEl) {
      errEl.textContent = err.message || "اسم المستخدم أو كلمة المرور غير صحيحة";
      errEl.classList.remove("hidden");
    }
  }
}

async function updateCurrentAdminAccount(event) {
  event.preventDefault();
  const usernameInput = document.getElementById("current-account-username");
  const displayNameInput = document.getElementById("current-account-display-name");
  const currentPassInput = document.getElementById("current-account-current-password");
  const newPassInput = document.getElementById("current-account-new-password");

  const nextUsername = (usernameInput?.value || "").trim();
  const nextDisplayName = (displayNameInput?.value || "").trim();
  const currentPassword = currentPassInput?.value || "";
  const newPassword = newPassInput?.value || "";

  if (!nextUsername || nextUsername.length < 3) {
    showToast("اسم المستخدم يجب أن يكون 3 أحرف على الأقل");
    return;
  }
  if (newPassword && newPassword.length < 6) {
    showToast("كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل");
    return;
  }

  const payload = {
    username: nextUsername,
    displayName: nextDisplayName || nextUsername,
    fullName: nextDisplayName || nextUsername,
    ...(currentPassword ? { currentPassword } : {}),
    ...(newPassword ? { newPassword, password: newPassword } : {})
  };

  try {
    let updatedUser = null;
    let profileUpdated = false;
    for (const url of [
      "/api/auth/profile",
      currentAdminAccount?.id ? `/api/auth/users/${encodeURIComponent(currentAdminAccount.id)}` : null,
      currentAdminAccount?.id ? `/api/users/${encodeURIComponent(currentAdminAccount.id)}` : null
    ].filter(Boolean)) {
      try {
        const method = url.endsWith("/profile") ? "PUT" : "PATCH";
        const res = await apiRequest(url, {
          method,
          body: JSON.stringify(payload)
        });
        updatedUser = res?.user || res?.data?.user || res?.data || null;
        if (res?.token) adminAuthToken = res.token;
        profileUpdated = true;
        break;
      } catch (e) {
        const msg = String(e?.message || "");
        if (!msg.includes("404")) {
          throw e;
        }
      }
    }
    if (!profileUpdated) {
      throw new Error("تعذر تحديث بيانات الحساب الحالي (مسار التحديث غير متوفر في الخادم)");
    }

    currentAdminAccount = {
      ...(currentAdminAccount || {}),
      ...(updatedUser || {}),
      username: updatedUser?.username || nextUsername,
      displayName: updatedUser?.displayName || updatedUser?.fullName || nextDisplayName || nextUsername,
      role: normalizeAdminRole(updatedUser?.role || currentAdminAccount?.role || "admin")
    };

    if (currentPassInput) currentPassInput.value = "";
    if (newPassInput) newPassInput.value = "";
    syncAdminSessionBadge();
    await fetchAdminUsers();
    showToast("تم حفظ تعديل بيانات الحساب الحالي بنجاح");
  } catch (err) {
    showToast(err.message || "فشل تحديث بيانات الحساب الحالي");
  }
}

function extractUsersArrayFromResponse(res) {
  if (!res) return [];
  if (Array.isArray(res)) return res;
  if (Array.isArray(res.users)) return res.users;
  if (Array.isArray(res.data)) return res.data;
  if (Array.isArray(res.data?.users)) return res.data.users;
  return [];
}

async function fetchAdminUsers() {
  const endpoints = ["/api/auth/users", "/api/users"];
  let foundList = null;

  for (const ep of endpoints) {
    try {
      const res = await apiRequest(ep);
      const list = extractUsersArrayFromResponse(res);
      if (Array.isArray(list)) {
        foundList = list;
        if (list.length > 0) break;
      }
    } catch (err) {
      console.warn("Users fetch failed for", ep, err?.message || err);
    }
  }

  const rawList = Array.isArray(foundList) ? foundList : [];
  adminUsersList = rawList.map((u) => ({
    ...u,
    id: u.id ?? u._id ?? u.userId ?? u.username,
    displayName: u.displayName || u.fullName || u.name || u.username,
    role: normalizeAdminRole(u.role),
    isActive: u.isActive !== false && u.is_active !== false
  }));

  if (adminUsersList.length === 0 && currentAdminAccount?.username) {
    adminUsersList = [
      {
        ...currentAdminAccount,
        id: currentAdminAccount.id ?? currentAdminAccount.username,
        displayName: currentAdminAccount.displayName || currentAdminAccount.fullName || currentAdminAccount.username,
        role: normalizeAdminRole(currentAdminAccount.role || "admin"),
        isActive: currentAdminAccount.isActive !== false && currentAdminAccount.is_active !== false
      }
    ];
  }

  renderAdminUsersList();
}

function resetAdminUserForm() {
  editingAdminUserId = null;
  const dispEl = document.getElementById("new-user-display-name");
  const userEl = document.getElementById("new-user-username");
  const passEl = document.getElementById("new-user-password");
  const roleEl = document.getElementById("new-user-role");
  const activeEl = document.getElementById("new-user-active");
  const submitBtn = document.getElementById("admin-user-submit-btn");
  const cancelBtn = document.getElementById("admin-user-cancel-edit-btn");

  if (dispEl) dispEl.value = "";
  if (userEl) userEl.value = "";
  if (passEl) passEl.value = "";
  if (roleEl) roleEl.value = "staff";
  if (activeEl) activeEl.checked = true;
  if (submitBtn) submitBtn.textContent = "➕ إضافة حساب موظف";
  if (cancelBtn) cancelBtn.classList.add("hidden");
}

function startEditAdminUser(userId) {
  const target = adminUsersList.find((u) => String(u.id) === String(userId));
  if (!target) return;

  editingAdminUserId = target.id;
  const dispEl = document.getElementById("new-user-display-name");
  const userEl = document.getElementById("new-user-username");
  const passEl = document.getElementById("new-user-password");
  const roleEl = document.getElementById("new-user-role");
  const activeEl = document.getElementById("new-user-active");
  const submitBtn = document.getElementById("admin-user-submit-btn");
  const cancelBtn = document.getElementById("admin-user-cancel-edit-btn");

  if (dispEl) dispEl.value = target.displayName || target.username || "";
  if (userEl) userEl.value = target.username || "";
  if (passEl) passEl.value = "";
  if (roleEl) roleEl.value = normalizeAdminRole(target.role);
  if (activeEl) activeEl.checked = target.isActive !== false;
  if (submitBtn) submitBtn.textContent = "💾 حفظ تعديل الحساب";
  if (cancelBtn) cancelBtn.classList.remove("hidden");

  userEl?.focus();
  showToast(`جاري تعديل حساب @${target.username}`);
}

async function toggleAdminUserActive(userId, nextActive) {
  if (!userId) return;
  try {
    try {
      await apiRequest(`/api/auth/users/${encodeURIComponent(userId)}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: Boolean(nextActive) })
      });
    } catch (_) {
      await apiRequest(`/api/users/${encodeURIComponent(userId)}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: Boolean(nextActive) })
      });
    }
    await fetchAdminUsers();
    showToast(nextActive ? "تم تفعيل الحساب بنجاح" : "تم تعطيل الحساب بنجاح");
  } catch (err) {
    showToast(err.message || "تعذر تحديث حالة الحساب");
  }
}

function renderAdminUsersList() {
  const listEl = document.getElementById("admin-users-list");
  const countBadge = document.getElementById("admin-users-count-badge");
  const pillCount = document.getElementById("admin-users-pill-count");

  if (countBadge) {
    countBadge.textContent = `${adminUsersList.length} ${adminUsersList.length === 1 ? "حساب" : "حسابات"}`;
  }
  if (pillCount) {
    pillCount.textContent = String(adminUsersList.length);
  }
  if (!listEl) return;

  if (!adminUsersList.length) {
    listEl.innerHTML = `<div class="text-xs text-slate-400 text-center py-6 bg-slate-50 rounded-2xl border border-slate-200">لا توجد حسابات مضافة بعد</div>`;
    return;
  }

  listEl.innerHTML = adminUsersList
    .map((u) => {
      const isSelf = currentAdminAccount && String(currentAdminAccount.username || "").toLowerCase() === String(u.username || "").toLowerCase();
      const isActive = u.isActive !== false;
      const roleNorm = normalizeAdminRole(u.role);
      const roleBadgeCls =
        roleNorm === "admin"
          ? "bg-amber-100 text-amber-900 border-amber-300"
          : roleNorm === "viewer"
          ? "bg-slate-200 text-slate-800 border-slate-300"
          : "bg-sky-100 text-sky-900 border-sky-300";

      return `
        <div class="p-4 rounded-2xl border ${isActive ? "border-slate-200 bg-slate-50/80" : "border-rose-200 bg-rose-50/40 opacity-85"} flex flex-wrap items-center justify-between gap-3">
          <div class="space-y-1">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="text-sm font-black text-slate-900">${escapeHtml(u.displayName || u.username)}</span>
              <span class="px-2.5 py-0.5 rounded-full bg-brand-100 text-brand-800 text-[11px] font-black" dir="ltr">@${escapeHtml(u.username)}</span>
              <span class="px-2.5 py-0.5 rounded-full border text-[11px] font-black ${roleBadgeCls}">${escapeHtml(getAdminRoleLabel(roleNorm))}</span>
              <span class="px-2 py-0.5 rounded-full text-[10px] font-black ${isActive ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800"}">${isActive ? "نشط" : "معطّل"}</span>
              ${isSelf ? `<span class="px-2 py-0.5 rounded-full bg-brand-900 text-white text-[10px] font-black">الحساب الحالي</span>` : ""}
            </div>
            <p class="text-[11px] text-slate-500 font-bold">كلمة المرور مخفية ومشفرة • الصلاحية: ${escapeHtml(getAdminRoleLabel(roleNorm))}</p>
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onclick="startEditAdminUser('${escapeHtml(u.id)}')"
              class="px-3 py-1.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 text-xs font-extrabold cursor-pointer"
            >
              ✏️ تعديل
            </button>
            ${
              !isSelf
                ? `
                  <button
                    type="button"
                    onclick="toggleAdminUserActive('${escapeHtml(u.id)}', ${!isActive})"
                    class="px-3 py-1.5 rounded-xl ${isActive ? "bg-slate-200 hover:bg-slate-300 text-slate-800" : "bg-emerald-600 hover:bg-emerald-700 text-white"} text-xs font-extrabold cursor-pointer"
                  >
                    ${isActive ? "تعطيل" : "تفعيل"}
                  </button>
                  <button
                    type="button"
                    onclick="deleteAdminAccount('${escapeHtml(u.id)}')"
                    class="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-extrabold cursor-pointer"
                  >
                    حذف
                  </button>
                `
                : ""
            }
          </div>
        </div>
      `;
    })
    .join("");
}

async function sendAdminUserMutation(userId, payload, isEdit) {
  const candidates = isEdit && userId
    ? [
        { url: `/api/auth/users/${encodeURIComponent(userId)}`, method: "PATCH", body: payload },
        { url: `/api/users/${encodeURIComponent(userId)}`, method: "PATCH", body: payload },
        { url: `/api/auth/users/${encodeURIComponent(userId)}`, method: "PUT", body: payload },
        { url: `/api/users/${encodeURIComponent(userId)}`, method: "PUT", body: payload },
        { url: "/api/auth/users", method: "POST", body: { id: userId, ...payload } },
        { url: "/api/users", method: "POST", body: { id: userId, ...payload } }
      ]
    : [
        { url: "/api/auth/users", method: "POST", body: payload },
        { url: "/api/users", method: "POST", body: payload }
      ];

  let lastNon404Error = null;
  for (const c of candidates) {
    try {
      return await apiRequest(c.url, {
        method: c.method,
        body: JSON.stringify(c.body)
      });
    } catch (err) {
      const msg = String(err?.message || "");
      if (!msg.includes("404")) {
        lastNon404Error = err;
        break;
      }
    }
  }

  if (lastNon404Error) throw lastNon404Error;
  throw new Error("المسار غير موجود في الباك إند (404) — تأكد من تعريف مسار المستخدمين في السيرفر");
}

async function createAdminAccount(event) {
  event.preventDefault();
  const displayName = document.getElementById("new-user-display-name")?.value.trim() || "";
  const username = document.getElementById("new-user-username")?.value.trim() || "";
  const password = document.getElementById("new-user-password")?.value || "";
  const role = normalizeAdminRole(document.getElementById("new-user-role")?.value || "staff");
  const isActive = document.getElementById("new-user-active")?.checked !== false;

  if (!username) {
    showToast("يرجى إدخال اسم المستخدم");
    return;
  }
  if (!editingAdminUserId && !password) {
    showToast("يرجى إدخال كلمة المرور للحساب الجديد");
    return;
  }

  const bodyPayload = {
    displayName: displayName || username,
    fullName: displayName || username,
    username,
    role,
    isActive,
    ...(password ? { password } : {})
  };

  try {
    if (editingAdminUserId) {
      await sendAdminUserMutation(editingAdminUserId, bodyPayload, true);
      resetAdminUserForm();
      await fetchAdminUsers();
      showToast("تم تعديل حساب الموظف وصلاحياته بنجاح");
    } else {
      const savedResp = await sendAdminUserMutation(null, bodyPayload, false);
      const createdObj = savedResp?.user || savedResp?.data?.user || savedResp?.data || null;
      resetAdminUserForm();
      await fetchAdminUsers();
      const existsAfterFetch = adminUsersList.some(
        (u) => String(u.username || "").toLowerCase() === username.toLowerCase()
      );
      if (!existsAfterFetch) {
        adminUsersList.push({
          id: createdObj?.id || createdObj?._id || `usr-${Date.now()}`,
          username: createdObj?.username || username,
          displayName: createdObj?.displayName || createdObj?.fullName || (displayName || username),
          role: normalizeAdminRole(createdObj?.role || role),
          isActive: isActive
        });
        renderAdminUsersList();
      }
      showToast("تم إضافة الحساب الجديد بنجاح");
    }
  } catch (err) {
    showToast(err.message || "تعذر حفظ بيانات الحساب");
  }
}
function switchPortal(portal) {
  if (portal === "admin" && !adminUnlocked) {
    openAdminCodeModal();
    return;
  }

  const adminSec = document.getElementById("admin-section");
  const custSec = document.getElementById("customer-section");
  const adminBtn = document.getElementById("tab-admin-btn");
  const custBtn = document.getElementById("tab-customer-btn");

  if (portal === "admin") {
    adminSec.classList.remove("hidden");
    custSec.classList.add("hidden");
    adminBtn.className = "px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold transition bg-amber-400 text-slate-950 shadow cursor-pointer";
    custBtn.className = "px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold transition text-slate-200 hover:bg-white/10 cursor-pointer";
    ntEnsureAccountAndRoleManagementUI();
    syncAdminSessionBadge();
    renderBookingsList();
  } else {
    adminSec.classList.add("hidden");
    custSec.classList.remove("hidden");
    custBtn.className = "px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold transition bg-amber-400 text-slate-950 shadow cursor-pointer";
    adminBtn.className = "px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold transition text-slate-200 hover:bg-white/10 cursor-pointer";
    renderQuickDemoBookings();
    if (activeCustomerBooking) {
      renderCustomerDashboard(activeCustomerBooking);
    }
  }
}

// =======================================================================
// محطات الرحلة في قسم الإدارة (إضافة، حذف، تحريك، قالب قياسي)
// =======================================================================
function createStationObject(type) {
  const id = "st-" + Math.random().toString(36).slice(2, 9);
  if (type === "flight") {
    return {
      id,
      type: "flight",
      fromAirport: "",
      toAirport: "",
      flightNumber: "",
      airlinePnr: "",
      baggage: "",
      departureText: "",
      notes: ""
    };
  }
  if (type === "hotel") {
    return {
      id,
      type: "hotel",
      name: "",
      stars: "5 نجوم",
      checkIn: "",
      checkOut: "",
      nights: "",
      notes: ""
    };
  }
  if (type === "transfer") {
    return {
      id,
      type: "transfer",
      fromLocation: "",
      toLocation: "",
      pickupTime: "",
      notes: ""
    };
  }
  return {
    id,
    type: "tour",
    title: "",
    dateText: "",
    notes: ""
  };
}

function addStation(type) {
  syncStationsFromDom();
  currentStations.push(createStationObject(type));
  renderStationsEditor();
}

function removeStation(index) {
  syncStationsFromDom();
  currentStations.splice(index, 1);
  renderStationsEditor();
}

function moveStation(index, direction) {
  syncStationsFromDom();
  const target = index + direction;
  if (target < 0 || target >= currentStations.length) return;
  const temp = currentStations[index];
  currentStations[index] = currentStations[target];
  currentStations[target] = temp;
  renderStationsEditor();
}

function applyStandardTemplate() {
  syncStationsFromDom();
  currentStations = [
    createStationObject("transfer"),
    createStationObject("flight"),
    createStationObject("transfer"),
    createStationObject("hotel"),
    createStationObject("tour"),
    createStationObject("transfer"),
    createStationObject("flight")
  ];
  renderStationsEditor();
  showToast("تم تطبيق القالب القياسي لمحطات الرحلة");
}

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
      st.stars = document.getElementById(`st-${i}-stars`)?.value.trim() || "";
      st.checkIn = document.getElementById(`st-${i}-checkin`)?.value.trim() || "";
      st.checkOut = document.getElementById(`st-${i}-checkout`)?.value.trim() || "";
      st.nights = document.getElementById(`st-${i}-nights`)?.value.trim() || "";
      st.notes = document.getElementById(`st-${i}-notes`)?.value.trim() || "";
    } else if (st.type === "transfer") {
      st.fromLocation = document.getElementById(`st-${i}-fromloc`)?.value.trim() || "";
      st.toLocation = document.getElementById(`st-${i}-toloc`)?.value.trim() || "";
      st.pickupTime = document.getElementById(`st-${i}-time`)?.value.trim() || "";
      st.notes = document.getElementById(`st-${i}-notes`)?.value.trim() || "";
    } else if (st.type === "tour") {
      st.title = document.getElementById(`st-${i}-title`)?.value.trim() || "";
      st.dateText = document.getElementById(`st-${i}-date`)?.value.trim() || "";
      st.notes = document.getElementById(`st-${i}-notes`)?.value.trim() || "";
    }
  }
}

function renderStationsEditor() {
  const container = document.getElementById("stations-container");
  if (!container) return;

  if (!currentStations.length) {
    container.innerHTML = `<div class="text-xs text-slate-400 bg-slate-50 border border-slate-200 rounded-2xl p-4 text-center">لا توجد محطات بعد. اضغط على (+ طيران / + فندق / + توصيل / + جولة) أو (القالب القياسي).</div>`;
    return;
  }

  container.innerHTML = currentStations
    .map((st, idx) => {
      const badgeMap = {
        flight: { label: "✈️ محطة طيران", cls: "bg-sky-100 text-sky-900" },
        hotel: { label: "🏨 محطة فندق", cls: "bg-indigo-100 text-indigo-900" },
        transfer: { label: "🚐 محطة توصيل", cls: "bg-amber-100 text-amber-900" },
        tour: { label: "🗺️ جولة سياحية", cls: "bg-emerald-100 text-emerald-900" }
      };
      const badge = badgeMap[st.type] || { label: "محطة", cls: "bg-slate-100 text-slate-800" };

      let fieldsHtml = "";
      if (st.type === "flight") {
        fieldsHtml = `
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label class="block text-[11px] font-bold text-slate-600 mb-1">من مطار (رمز)</label>
              <input id="st-${idx}-from" type="text" value="${escapeHtml(st.fromAirport)}" placeholder="TLV" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-extrabold uppercase" />
            </div>
            <div>
              <label class="block text-[11px] font-bold text-slate-600 mb-1">إلى مطار (رمز)</label>
              <input id="st-${idx}-to" type="text" value="${escapeHtml(st.toAirport)}" onchange="onFlightToAirportChange(${idx})" placeholder="BUS" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-extrabold uppercase" />
            </div>
            <div>
              <label class="block text-[11px] font-bold text-slate-600 mb-1">تاريخ السفر</label>
              <input id="st-${idx}-dep" type="text" value="${escapeHtml(st.departureText)}" placeholder="2026-11-26 10:30" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold" />
            </div>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5 mt-2.5">
            <div>
              <label class="block text-[11px] font-bold text-slate-600 mb-1">رقم الطيران</label>
              <input id="st-${idx}-flightno" type="text" value="${escapeHtml(st.flightNumber)}" placeholder="KL 462" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-extrabold uppercase" />
            </div>
            <div>
              <label class="block text-[11px] font-bold text-slate-600 mb-1">PNR شركة الطيران</label>
              <input id="st-${idx}-apnr" type="text" value="${escapeHtml(st.airlinePnr)}" placeholder="ABC123" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-extrabold uppercase" />
            </div>
            <div>
              <label class="block text-[11px] font-bold text-slate-600 mb-1">الحقائب</label>
              <input id="st-${idx}-baggage" type="text" value="${escapeHtml(st.baggage)}" placeholder="23 كجم + حقيبة يد" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold" />
            </div>
          </div>
          <div class="mt-2.5">
            <label class="block text-[11px] font-bold text-slate-600 mb-1">ملاحظات / تفاصيل العودة</label>
            <input id="st-${idx}-notes" type="text" value="${escapeHtml(st.notes)}" placeholder="مثال: ذهاب وعودة" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold" />
          </div>
        `;
      } else if (st.type === "hotel") {
        fieldsHtml = `
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label class="block text-[11px] font-bold text-slate-600 mb-1">اسم الفندق</label>
              <input id="st-${idx}-name" type="text" value="${escapeHtml(st.name)}" placeholder="اسم الفندق" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold" />
            </div>
            <div>
              <label class="block text-[11px] font-bold text-slate-600 mb-1">تصنيف الفندق (كم نجمة)</label>
              <select id="st-${idx}-stars" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white">
                <option value="5 نجوم" ${st.stars === "5 نجوم" ? "selected" : ""}>5 نجوم (★★★★★)</option>
                <option value="4 نجوم" ${st.stars === "4 نجوم" ? "selected" : ""}>4 نجوم (★★★★)</option>
                <option value="3 نجوم" ${st.stars === "3 نجوم" ? "selected" : ""}>3 نجوم (★★★)</option>
                <option value="نجمتان" ${st.stars === "نجمتان" ? "selected" : ""}>نجمتان (★★)</option>
                <option value="نجمة واحدة" ${st.stars === "نجمة واحدة" ? "selected" : ""}>نجمة واحدة (★)</option>
              </select>
            </div>
            <div>
              <label class="block text-[11px] font-bold text-slate-600 mb-1">عدد الليالي</label>
              <input id="st-${idx}-nights" type="text" value="${escapeHtml(st.nights)}" placeholder="مثال: 5 ليالي" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold" />
            </div>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5 mt-2.5">
            <div>
              <label class="block text-[11px] font-bold text-slate-600 mb-1">تاريخ الدخول</label>
              <input id="st-${idx}-checkin" type="text" value="${escapeHtml(st.checkIn)}" placeholder="2026-11-26" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold" />
            </div>
            <div>
              <label class="block text-[11px] font-bold text-slate-600 mb-1">تاريخ الخروج</label>
              <input id="st-${idx}-checkout" type="text" value="${escapeHtml(st.checkOut)}" placeholder="2026-12-01" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold" />
            </div>
            <div>
              <label class="block text-[11px] font-bold text-slate-600 mb-1">ملاحظات الفندق</label>
              <input id="st-${idx}-notes" type="text" value="${escapeHtml(st.notes)}" placeholder="إفطار / رقم الحجز" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold" />
            </div>
          </div>
        `;
      } else if (st.type === "transfer") {
        fieldsHtml = `
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label class="block text-[11px] font-bold text-slate-600 mb-1">من</label>
              <input id="st-${idx}-fromloc" type="text" value="${escapeHtml(st.fromLocation)}" placeholder="المطار / الفندق" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold" />
            </div>
            <div>
              <label class="block text-[11px] font-bold text-slate-600 mb-1">إلى</label>
              <input id="st-${idx}-toloc" type="text" value="${escapeHtml(st.toLocation)}" placeholder="الفندق / المطار" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold" />
            </div>
            <div>
              <label class="block text-[11px] font-bold text-slate-600 mb-1">الوقت / السيارة</label>
              <input id="st-${idx}-time" type="text" value="${escapeHtml(st.pickupTime)}" placeholder="وقت الاستقبال" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold" />
            </div>
          </div>
          <div class="mt-2.5">
            <label class="block text-[11px] font-bold text-slate-600 mb-1">ملاحظات التوصيل</label>
            <input id="st-${idx}-notes" type="text" value="${escapeHtml(st.notes)}" placeholder="ملاحظات إضافية" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold" />
          </div>
        `;
      } else {
        fieldsHtml = `
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label class="block text-[11px] font-bold text-slate-600 mb-1">عنوان الجولة / النشاط</label>
              <input id="st-${idx}-title" type="text" value="${escapeHtml(st.title)}" placeholder="جولة في المدينة" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold" />
            </div>
            <div>
              <label class="block text-[11px] font-bold text-slate-600 mb-1">التاريخ</label>
              <input id="st-${idx}-date" type="text" value="${escapeHtml(st.dateText)}" placeholder="2026-11-28" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold" />
            </div>
          </div>
          <div class="mt-2.5">
            <label class="block text-[11px] font-bold text-slate-600 mb-1">ملاحظات الجولة</label>
            <input id="st-${idx}-notes" type="text" value="${escapeHtml(st.notes)}" placeholder="تفاصيل إضافية" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold" />
          </div>
        `;
      }

      return `
        <div class="bg-slate-50 border border-slate-200 rounded-2xl p-4">
          <div class="flex items-center justify-between gap-2 mb-3">
            <div class="flex items-center gap-2">
              <span class="w-6 h-6 rounded-lg bg-slate-900 text-white text-xs font-black flex items-center justify-center">${idx + 1}</span>
              <span class="px-2.5 py-0.5 rounded-full text-xs font-extrabold ${badge.cls}">${badge.label}</span>
            </div>
            <div class="flex items-center gap-1">
              <button type="button" onclick="moveStation(${idx}, -1)" class="px-2 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-xs font-bold cursor-pointer" title="تحريك لأعلى">↑</button>
              <button type="button" onclick="moveStation(${idx}, 1)" class="px-2 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-xs font-bold cursor-pointer" title="تحريك لأسفل">↓</button>
              <button type="button" onclick="removeStation(${idx})" class="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-bold cursor-pointer" title="حذف">✕</button>
            </div>
          </div>
          ${fieldsHtml}
          ${ntAdminVoucherUi(idx, st.type)}
        </div>
      `;
    })
    .join("");
}

function onFlightToAirportChange(idx) {
  const toVal = document.getElementById(`st-${idx}-to`)?.value.trim().toUpperCase() || "";
  const mappedCity = mapAirportCodeToCity(toVal);
  const destInput = document.getElementById("main-destination");
  if (mappedCity && destInput && !destInput.value.trim()) {
    destInput.value = mappedCity;
  }
}

// =======================================================================
// استخراج تلقائي من ملف PDF أو صورة (رفع ملف أو لصق صورة مباشرة Ctrl+V)
// =======================================================================
let pasteExtractTargetType = null;
let pasteModalSelectedFile = null;

function setPasteExtractTarget(targetType) {
  pasteExtractTargetType = targetType || null;
}

function openPasteExtractModal(targetType = null) {
  if (targetType) {
    pasteExtractTargetType = targetType;
  }
  pasteModalSelectedFile = null;

  const modal = document.getElementById("paste-extract-modal");
  const selectEl = document.getElementById("paste-extract-type-select");
  const previewWrap = document.getElementById("paste-extract-preview-wrap");
  const previewImg = document.getElementById("paste-extract-preview-img");
  const confirmBtn = document.getElementById("paste-extract-confirm-btn");
  const hintEl = document.getElementById("paste-extract-hint");

  if (selectEl && pasteExtractTargetType) {
    selectEl.value = pasteExtractTargetType;
  }
  if (previewWrap) previewWrap.classList.add("hidden");
  if (previewImg) previewImg.src = "";
  if (confirmBtn) confirmBtn.disabled = true;
  if (hintEl) {
    hintEl.textContent = "اضغط Ctrl+V (أو Cmd+V على Mac) في أي مكان داخل هذه النافذة للصق الصورة مباشرة من الحافظة.";
  }

  if (modal) {
    modal.classList.remove("hidden");
    modal.classList.add("flex");
  }
}

function closePasteExtractModal() {
  pasteModalSelectedFile = null;
  const modal = document.getElementById("paste-extract-modal");
  if (modal) {
    modal.classList.add("hidden");
    modal.classList.remove("flex");
  }
}

function triggerExtract(targetType) {
  extractTargetType = targetType;
  pasteExtractTargetType = targetType;
  const fileInput = document.getElementById("extract-file-input");
  if (fileInput) {
    fileInput.value = "";
    fileInput.click();
  }
}

window.addEventListener("DOMContentLoaded", () => {
  const extractFileInput = document.getElementById("extract-file-input");
  if (extractFileInput && !extractFileInput.dataset.ntBound) {
    extractFileInput.dataset.ntBound = "1";
    extractFileInput.addEventListener("change", async (event) => {
      const pickedFile = event?.target?.files?.[0];
      if (!pickedFile) return;
      const chosenType = extractTargetType || pasteExtractTargetType || "flight";
      await processExtractedFile(pickedFile, chosenType);
    });
  }
});

function fileToBase64Data(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || "");
      const base64 = res.includes(",") ? res.split(",")[1] : res;
      resolve(base64);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function extractImageFileFromClipboardEvent(event) {
  const clipboardData = event?.clipboardData || window.clipboardData;
  if (!clipboardData) return null;

  const items = Array.from(clipboardData.items || []);
  for (const item of items) {
    if (item.kind === "file" && String(item.type || "").toLowerCase().startsWith("image/")) {
      const file = item.getAsFile();
      if (file) {
        const ext = (file.type.split("/")[1] || "png").replace("+xml", "").split(";")[0];
        return new File([file], `pasted-${Date.now()}.${ext}`, {
          type: file.type || "image/png"
        });
      }
    }
  }

  const files = Array.from(clipboardData.files || []);
  const imgFile = files.find((f) => String(f.type || "").toLowerCase().startsWith("image/"));
  if (imgFile) {
    const ext = (imgFile.type.split("/")[1] || "png").replace("+xml", "").split(";")[0];
    return new File([imgFile], imgFile.name || `pasted-${Date.now()}.${ext}`, {
      type: imgFile.type || "image/png"
    });
  }

  return null;
}

async function processExtractedFile(file, targetType) {
  if (!file) return;
  extractTargetType = targetType || extractTargetType || "flight";

  // حفظ ملف/صورة الاستخراج كفاوشر في الذاكرة ليُرسل مع الحجز إلى قاعدة البيانات
  try {
    const voucherDataUrl = await ntFileToDataUrl(file);
    const vRecord = {
      name: file.name,
      stationType: extractTargetType,
      mimeType: file.type || (file.name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "image/png"),
      dataUrl: voucherDataUrl
    };
    ntSessionVouchers[extractTargetType] = vRecord;
    const matchedIdx = currentStations.findIndex((s) => s.type === extractTargetType);
    if (matchedIdx !== -1) {
      ntSessionVouchers["idx_" + matchedIdx] = vRecord;
    }
  } catch (_) {}

  syncStationsFromDom();
  const statusBox = document.getElementById("extract-status");
  const statusText = document.getElementById("extract-status-text");
  if (statusBox) statusBox.classList.remove("hidden");
  if (statusText) statusText.textContent = `جاري تحليل "${file.name}" واستخراج البيانات...`;

  try {
    const base64Data = await fileToBase64Data(file);
    const mimeType = file.type || (file.name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "image/png");

    let prompt = "";
    if (extractTargetType === "flight") {
      prompt = `استخرج بيانات تذكرة الطيران بدقة وأرجع JSON فقط بدون أي نص إضافي أو علامات markdown.
إذا كانت رحلة الذهاب أو العودة تحتوي على كونيكشين (أكثر من طائرة/مقطع)، ضع كل طائرة كعنصر مستقل بالترتيب في outboundSegments و returnSegments:
{
  "passengers": ["اسم المسافر 1", "اسم المسافر 2"],
  "finalDestinationCity": "المدينة النهائية للوجهة إن وجدت",
  "outboundSegments": [
    {
      "fromAirport": "رمز مطار الإقلاع مثل TLV",
      "toAirport": "رمز مطار الوصول أو التوقف مثل IST",
      "flightNumber": "رقم الطائرة مثل TK 789",
      "airlinePnr": "رمز PNR إن وجد",
      "baggage": "الحقائب إن وجدت",
      "departureText": "تاريخ ووقت الإقلاع",
      "connectionAfter": "إذا كان هناك كونيكشين بعد هذه الطائرة اكتب: كونيكشين عبر IST (مدة التوقف ...)"
    }
  ],
  "isRoundTrip": true,
  "returnSegments": [
    {
      "fromAirport": "رمز مطار الإقلاع في العودة",
      "toAirport": "رمز مطار الوصول أو التوقف في العودة",
      "flightNumber": "رقم الطائرة في العودة",
      "airlinePnr": "رمز PNR إن وجد",
      "baggage": "الحقائب إن وجدت",
      "departureText": "تاريخ ووقت الإقلاع في العودة",
      "connectionAfter": "إذا كان هناك كونيكشين بعد هذه الطائرة اكتب: كونيكشين عبر ... (مدة التوقف ...)"
    }
  ],
  "fromAirport": "رمز مطار بداية الذهاب",
  "toAirport": "رمز مطار نهاية الذهاب",
  "flightNumber": "رقم أول رحلة ذهاب",
  "airlinePnr": "رمز PNR",
  "baggage": "الحقائب",
  "departureText": "موعد أول إقلاع",
  "returnFromAirport": "رمز مطار بداية العودة",
  "returnToAirport": "رمز مطار نهاية العودة",
  "returnFlightNumber": "رقم أول رحلة عودة",
  "returnAirlinePnr": "رمز PNR العودة",
  "returnDepartureText": "موعد أول إقلاع في العودة",
  "returnBaggage": "حقائب العودة"
}`;
    } else if (extractTargetType === "hotel") {
      prompt = `استخرج بيانات حجز الفندق بدقة وأرجع JSON فقط بدون أي نص إضافي بالشكل التالي:
{
  "hotelName": "اسم الفندق",
  "city": "المدينة",
  "checkIn": "تاريخ الدخول",
  "checkOut": "تاريخ الخروج",
  "nights": "عدد الليالي",
  "notes": "ملاحظات مثل الإفطار أو رقم الحجز"
}`;
    } else {
      prompt = `استخرج بيانات حجز التوصيل أو المواصلات بدقة وأرجع JSON فقط بدون أي نص إضافي بالشكل التالي:
{
  "fromLocation": "نقطة الانطلاق",
  "toLocation": "نقطة الوصول",
  "pickupTime": "التاريخ والوقت أو نوع السيارة",
  "notes": "ملاحظات إضافية"
}`;
    }

    const payload = {
      contents: [
        {
          role: "user",
          parts: [
            { text: prompt },
            { inlineData: { mimeType, data: base64Data } }
          ]
        }
      ],
      generationConfig: {
        responseMimeType: "application/json"
      }
    };

    const result = await callGeminiApi(payload);
    const rawText = extractGeminiText(result);
    let data = parseJsonLoose(rawText);

    if (!data) {
      const fallbackResult = await callGeminiApi({
        contents: [
          {
            role: "user",
            parts: [
              { text: `${prompt}\nأرجع JSON صالح فقط بدون أي نص إضافي.` },
              { inlineData: { mimeType, data: base64Data } }
            ]
          }
        ]
      });
      data = parseJsonLoose(extractGeminiText(fallbackResult));
    }

    if (!data || typeof data !== "object") {
      showToast("لم يتمكن النظام من قراءة البيانات من الملف، يمكنك إدخالها يدوياً");
      return;
    }

    if (extractTargetType === "flight") {
      applyExtractedFlightData(data);
    } else if (extractTargetType === "hotel") {
      applyExtractedHotelData(data);
    } else {
      applyExtractedTransferData(data);
    }

    try {
      const idxAfter = currentStations.findIndex((s) => s.type === extractTargetType);
      if (idxAfter !== -1 && ntSessionVouchers[extractTargetType]) {
        ntSessionVouchers["idx_" + idxAfter] = ntSessionVouchers[extractTargetType];
      }
    } catch (_) {}

    renderStationsEditor();
    showToast("تم استخراج البيانات وتعبئتها بنجاح");
  } catch (err) {
    console.error("Extract error:", err);
    showToast(err?.message ? `فشل الاستخراج: ${err.message}` : "حدث خطأ أثناء استخراج البيانات من الصورة");
  } finally {
    if (statusBox) statusBox.classList.add("hidden");
  }
}
async function confirmPastedImageExtraction() {
  if (!pasteModalSelectedFile) {
    showToast("يرجى لصق صورة أولاً باستخدام Ctrl+V");
    return;
  }
  const selectEl = document.getElementById("paste-extract-type-select");
  const chosenType = selectEl?.value || pasteExtractTargetType || "flight";
  const fileToProcess = pasteModalSelectedFile;
  closePasteExtractModal();
  await processExtractedFile(fileToProcess, chosenType);
}

document.addEventListener("paste", async (event) => {
  const adminSec = document.getElementById("admin-section");
  const isAdminVisible = adminSec && !adminSec.classList.contains("hidden");
  if (!isAdminVisible) return;

  const activeTag = document.activeElement?.tagName?.toLowerCase() || "";
  const isTypingInTextInput =
    (activeTag === "input" && !["file", "checkbox", "radio", "button"].includes((document.activeElement.type || "").toLowerCase())) ||
    activeTag === "textarea" ||
    activeTag === "select" ||
    document.activeElement?.isContentEditable;

  const pastedImage = extractImageFileFromClipboardEvent(event);
  if (!pastedImage) return;

  const pasteModal = document.getElementById("paste-extract-modal");
  const isPasteModalOpen = pasteModal && !pasteModal.classList.contains("hidden");

  if (!isPasteModalOpen && isTypingInTextInput && !pasteExtractTargetType) {
    return;
  }

  event.preventDefault();

  if (isPasteModalOpen) {
    pasteModalSelectedFile = pastedImage;
    const previewWrap = document.getElementById("paste-extract-preview-wrap");
    const previewImg = document.getElementById("paste-extract-preview-img");
    const confirmBtn = document.getElementById("paste-extract-confirm-btn");
    const hintEl = document.getElementById("paste-extract-hint");
    try {
      const url = await ntFileToDataUrl(pastedImage);
      if (previewImg) previewImg.src = url;
      if (previewWrap) previewWrap.classList.remove("hidden");
      if (confirmBtn) confirmBtn.disabled = false;
      if (hintEl) hintEl.textContent = `تم التقاط الصورة (${pastedImage.name}). اختر نوع الاستخراج واضغط "استخراج الآن".`;
    } catch (_) {
      showToast("تعذر معاينة الصورة الملصوقة");
    }
    return;
  }

  if (pasteExtractTargetType) {
    await processExtractedFile(pastedImage, pasteExtractTargetType);
  } else {
    openPasteExtractModal("flight");
    pasteModalSelectedFile = pastedImage;
    const previewWrap = document.getElementById("paste-extract-preview-wrap");
    const previewImg = document.getElementById("paste-extract-preview-img");
    const confirmBtn = document.getElementById("paste-extract-confirm-btn");
    const hintEl = document.getElementById("paste-extract-hint");
    try {
      const url = await ntFileToDataUrl(pastedImage);
      if (previewImg) previewImg.src = url;
      if (previewWrap) previewWrap.classList.remove("hidden");
      if (confirmBtn) confirmBtn.disabled = false;
      if (hintEl) hintEl.textContent = `تم التقاط الصورة (${pastedImage.name}). اختر نوع الاستخراج واضغط "استخراج الآن".`;
    } catch (_) {}
  }
});

function buildFlightSegmentStation(seg, fallbackPnr, fallbackBaggage, legLabel, connNote) {
  const st = createStationObject("flight");
  st.fromAirport = String(seg.fromAirport || "").trim().toUpperCase();
  st.toAirport = String(seg.toAirport || "").trim().toUpperCase();
  st.flightNumber = String(seg.flightNumber || "").trim().toUpperCase();
  st.airlinePnr = String(seg.airlinePnr || fallbackPnr || "").trim().toUpperCase();
  st.baggage = String(seg.baggage || fallbackBaggage || "").trim();
  st.departureText = String(seg.departureText || "").trim();

  const noteParts = [];
  if (legLabel) noteParts.push(legLabel);
  if (connNote) noteParts.push(connNote);
  if (seg.notes) noteParts.push(String(seg.notes).trim());
  st.notes = noteParts.join(" • ");
  return st;
}

function applyExtractedFlightData(data) {
  if (Array.isArray(data.passengers) && data.passengers.length > 0) {
    const cleanPassengers = data.passengers.map((p) => String(p || "").trim()).filter(Boolean);
    if (cleanPassengers.length > 0) {
      const paxInput = document.getElementById("passengers-list-input");
      if (paxInput) paxInput.value = cleanPassengers.join("\n");

      const firstInput = document.getElementById("customer-first-name");
      const lastInput = document.getElementById("customer-last-name");
      const mainNameParts = cleanPassengers[0].split(/\s+/).filter(Boolean);
      if (firstInput && !firstInput.value.trim() && mainNameParts.length > 0) {
        firstInput.value = mainNameParts[0];
      }
      if (lastInput && !lastInput.value.trim() && mainNameParts.length > 1) {
        lastInput.value = mainNameParts.slice(1).join(" ");
      }
    }
  }

  let rawOutbound = Array.isArray(data.outboundSegments)
    ? data.outboundSegments.filter((s) => s && (s.fromAirport || s.toAirport || s.flightNumber || s.departureText))
    : [];

  if (!rawOutbound.length && (data.fromAirport || data.toAirport || data.flightNumber || data.departureText)) {
    rawOutbound = [
      {
        fromAirport: data.fromAirport,
        toAirport: data.toAirport,
        flightNumber: data.flightNumber,
        airlinePnr: data.airlinePnr,
        baggage: data.baggage,
        departureText: data.departureText
      }
    ];
  }

  const hasReturn = Boolean(
    data.isRoundTrip ||
      (Array.isArray(data.returnSegments) && data.returnSegments.length > 0) ||
      data.returnFlightNumber ||
      data.returnDepartureText ||
      data.returnFromAirport ||
      data.returnToAirport
  );

  let rawReturn = Array.isArray(data.returnSegments)
    ? data.returnSegments.filter((s) => s && (s.fromAirport || s.toAirport || s.flightNumber || s.departureText))
    : [];

  if (!rawReturn.length && hasReturn) {
    const lastOutTo = rawOutbound.length ? rawOutbound[rawOutbound.length - 1].toAirport : data.toAirport;
    const firstOutFrom = rawOutbound.length ? rawOutbound[0].fromAirport : data.fromAirport;
    rawReturn = [
      {
        fromAirport: data.returnFromAirport || lastOutTo,
        toAirport: data.returnToAirport || firstOutFrom,
        flightNumber: data.returnFlightNumber,
        airlinePnr: data.returnAirlinePnr || data.airlinePnr,
        baggage: data.returnBaggage || data.baggage,
        departureText: data.returnDepartureText
      }
    ];
  }

  const finalOutTo = rawOutbound.length ? String(rawOutbound[rawOutbound.length - 1].toAirport || "").trim().toUpperCase() : String(data.toAirport || "").trim().toUpperCase();
  const mappedCity = mapAirportCodeToCity(finalOutTo);
  const destInput = document.getElementById("main-destination");
  if (destInput) {
    if (data.finalDestinationCity && !destInput.value.trim()) {
      destInput.value = String(data.finalDestinationCity).trim();
    } else if (mappedCity) {
      destInput.value = mappedCity;
    }
  }

  const generatedFlightStations = [];

  rawOutbound.forEach((seg, idx) => {
    const isConnected = rawOutbound.length > 1;
    const legLabel = isConnected
      ? `ذهاب (طائرة ${idx + 1} من ${rawOutbound.length})`
      : hasReturn
      ? "رحلة الذهاب"
      : "رحلة طيران";

    let connNote = "";
    if (idx < rawOutbound.length - 1) {
      const nextSeg = rawOutbound[idx + 1] || {};
      const hubCode = String(seg.toAirport || nextSeg.fromAirport || "").trim().toUpperCase();
      connNote = seg.connectionAfter
        ? String(seg.connectionAfter).trim()
        : `كونيكشين عبر ${hubCode || "مطار التوقف"}`;
    } else if (isConnected) {
      connNote = "وصول الوجهة بعد الكونيكشين";
    }

    generatedFlightStations.push(
      buildFlightSegmentStation(seg, data.airlinePnr, data.baggage, legLabel, connNote)
    );
  });

  rawReturn.forEach((seg, idx) => {
    const isConnected = rawReturn.length > 1;
    const legLabel = isConnected
      ? `عودة (طائرة ${idx + 1} من ${rawReturn.length})`
      : "رحلة العودة";

    let connNote = "";
    if (idx < rawReturn.length - 1) {
      const nextSeg = rawReturn[idx + 1] || {};
      const hubCode = String(seg.toAirport || nextSeg.fromAirport || "").trim().toUpperCase();
      connNote = seg.connectionAfter
        ? String(seg.connectionAfter).trim()
        : `كونيكشين عبر ${hubCode || "مطار التوقف"}`;
    } else if (isConnected) {
      connNote = "وصول العودة بعد الكونيكشين";
    }

    generatedFlightStations.push(
      buildFlightSegmentStation(seg, data.returnAirlinePnr || data.airlinePnr, data.returnBaggage || data.baggage, legLabel, connNote)
    );
  });

  if (generatedFlightStations.length > 0) {
    const firstFlightIdx = currentStations.findIndex((s) => s.type === "flight");
    const nonFlightStations = currentStations.filter((s) => s.type !== "flight");
    if (firstFlightIdx === -1) {
      currentStations = [...generatedFlightStations, ...nonFlightStations];
    } else {
      const before = currentStations.slice(0, firstFlightIdx).filter((s) => s.type !== "flight");
      const after = currentStations.slice(firstFlightIdx).filter((s) => s.type !== "flight");
      currentStations = [...before, ...generatedFlightStations, ...after];
    }
  }
}

function applyExtractedHotelData(data) {
  let hotelIdx = currentStations.findIndex((s) => s.type === "hotel" && !s.name);
  if (hotelIdx === -1) {
    currentStations.push(createStationObject("hotel"));
    hotelIdx = currentStations.length - 1;
  }
  const st = currentStations[hotelIdx];
  st.name = String(data.hotelName || "").trim();
  const rawStars = String(data.stars || data.starRating || "").trim();
  if (rawStars) {
    st.stars = rawStars.includes("نجم") ? rawStars : `${rawStars} نجوم`;
  } else if (!st.stars) {
    st.stars = "5 نجوم";
  }
  st.checkIn = String(data.checkIn || "").trim();
  st.checkOut = String(data.checkOut || "").trim();
  st.nights = String(data.nights || "").trim();
  st.notes = String(data.notes || "").trim();

  const destInput = document.getElementById("main-destination");
  if (data.city && destInput && !destInput.value.trim()) {
    destInput.value = String(data.city).trim();
  }
}

function applyExtractedTransferData(data) {
  let trIdx = currentStations.findIndex((s) => s.type === "transfer" && !s.fromLocation && !s.toLocation);
  if (trIdx === -1) {
    currentStations.push(createStationObject("transfer"));
    trIdx = currentStations.length - 1;
  }
  const st = currentStations[trIdx];
  st.fromLocation = String(data.fromLocation || "").trim();
  st.toLocation = String(data.toLocation || "").trim();
  st.pickupTime = String(data.pickupTime || "").trim();
  st.notes = String(data.notes || "").trim();
}

// =======================================================================
// حفظ وتعديل وعرض الحجوزات في قسم الإدارة
// =======================================================================
async function saveBooking() {
  syncStationsFromDom();

  const firstName = document.getElementById("customer-first-name")?.value.trim() || "";
  const lastName = document.getElementById("customer-last-name")?.value.trim() || "";
  const destInput = document.getElementById("main-destination");
  let destination = destInput?.value.trim() || "";

  if (!destination) {
    const firstFlight = currentStations.find((s) => s.type === "flight" && s.toAirport);
    if (firstFlight) {
      destination = mapAirportCodeToCity(firstFlight.toAirport) || firstFlight.toAirport;
      if (destInput) destInput.value = destination;
    }
  }

  if (!firstName || !lastName) {
    showToast("يرجى إدخال الاسم الأول واسم العائلة للزبون الرئيسي");
    return;
  }

  const rawPax = document.getElementById("passengers-list-input")?.value || "";
  let passengers = rawPax
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const mainFullName = `${firstName} ${lastName}`.trim();
  if (!passengers.length) {
    passengers = [mainFullName];
  }

  const notes = document.getElementById("booking-notes-input")?.value.trim() || "";

  const editingId = document.getElementById("editing-booking-id")?.value.trim() || "";
  let pnr = document.getElementById("booking-pnr")?.value.trim().toUpperCase() || "";
  if (!pnr) {
    pnr = generateNextNdlCode();
  }

  const creatorLabel = currentAdminAccount?.displayName || currentAdminAccount?.username || "الإدارة";
  const existingForCreator = editingId ? bookings.find((b) => b.id === editingId) : null;
  const bookingObj = {
    id: editingId || "b-" + Date.now(),
    pnr,
    firstName,
    lastName,
    destination: destination || "وجهة السفر",
    passengers,
    notes,
    createdBy: existingForCreator?.createdBy || creatorLabel,
    updatedBy: creatorLabel,
    stations: JSON.parse(JSON.stringify(currentStations))
  };

  try {
    const existingBooking = bookings.find((b) => b.id === bookingObj.id || (bookingObj.pnr && b.pnr === bookingObj.pnr));
    const mergedVouchers = {
      ...(existingBooking && existingBooking.vouchers && typeof existingBooking.vouchers === "object" ? existingBooking.vouchers : {}),
      ...(typeof ntSessionVouchers === "object" ? ntSessionVouchers : {})
    };
    if (Object.keys(mergedVouchers).length > 0) {
      bookingObj.vouchers = mergedVouchers;
    }

    await apiRequest("/api/bookings", {
      method: "POST",
      body: JSON.stringify(bookingObj)
    });
    const idx = bookings.findIndex((b) => b.id === editingId);
    if (idx !== -1) bookings[idx] = bookingObj;
    else bookings.unshift(bookingObj);

    showToast(editingId
      ? `تم تحديث حجز ${mainFullName} (${pnr}) في قاعدة البيانات`
      : `تم حفظ الحجز باسم ${mainFullName} برمز ${pnr} في قاعدة البيانات`);
    renderBookingsList();
    renderGeneratedMessage(bookingObj);
    resetAdminForm();
  } catch (err) {
    console.error("Booking save failed:", err);
    showToast(err.message || "تعذر حفظ الحجز في قاعدة البيانات");
  }
}

function editBooking(bookingId) {
  const b = bookings.find((item) => item.id === bookingId);
  if (!b) return;
  ntSessionVouchers = (b.vouchers && typeof b.vouchers === "object") ? { ...b.vouchers } : {};

  document.getElementById("editing-booking-id").value = b.id;
  document.getElementById("customer-first-name").value = b.firstName || "";
  document.getElementById("customer-last-name").value = b.lastName || "";
  document.getElementById("main-destination").value = b.destination || "";
  document.getElementById("booking-pnr").value = b.pnr || "";
  document.getElementById("passengers-list-input").value = (b.passengers || []).join("\n");
  const notesInput = document.getElementById("booking-notes-input");
  if (notesInput) notesInput.value = b.notes || "";

  currentStations = JSON.parse(JSON.stringify(b.stations || []));
  renderStationsEditor();

  document.getElementById("form-heading").textContent = `تعديل حجز: ${b.firstName} ${b.lastName} (${b.pnr})`;
  document.getElementById("btn-cancel-edit").classList.remove("hidden");
  window.scrollTo({ top: 0, behavior: "smooth" });
  showToast(`تم تحميل بيانات حجز ${b.firstName} ${b.lastName} للتعديل`);
}

function cancelEditBooking() {
  resetAdminForm();
  showToast("تم إلغاء وضع التعديل");
}

function resetAdminForm() {
  ntSessionVouchers = {};
  document.getElementById("editing-booking-id").value = "";
  document.getElementById("customer-first-name").value = "";
  document.getElementById("customer-last-name").value = "";
  document.getElementById("main-destination").value = "";
  document.getElementById("booking-pnr").value = "";
  document.getElementById("passengers-list-input").value = "";
  const notesInput = document.getElementById("booking-notes-input");
  if (notesInput) notesInput.value = "";
  currentStations = [];
  renderStationsEditor();
  document.getElementById("form-heading").textContent = "إضافة حجز جديد";
  document.getElementById("btn-cancel-edit").classList.add("hidden");
}

let ntPendingDeleteBookingId = null;

function ntEnsureDeletePopModal() {
  let modal = document.getElementById("nt-delete-confirm-modal");
  if (modal) return modal;

  modal = document.createElement("div");
  modal.id = "nt-delete-confirm-modal";
  modal.setAttribute("dir", "rtl");
  modal.className = "fixed inset-0 z-50 hidden items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4";
  modal.innerHTML = `
    <div id="nt-delete-modal-card" class="w-full max-w-sm rounded-3xl bg-white border border-slate-200 shadow-2xl p-6 text-center space-y-4 transform transition-all duration-200 scale-95 opacity-0">
      <div class="w-12 h-12 rounded-2xl bg-rose-100 text-rose-600 mx-auto flex items-center justify-center text-2xl font-black">🗑️</div>
      <div class="space-y-1">
        <h3 class="text-lg font-black text-slate-900">مسح</h3>
        <p id="nt-delete-target-label" class="text-xs font-bold text-slate-500">هل تريد مسح هذا الحجز؟</p>
      </div>
      <div class="grid grid-cols-2 gap-2.5 pt-1">
        <button
          id="nt-delete-yes-btn"
          type="button"
          onclick="ntConfirmDeleteBooking()"
          class="px-4 py-2.5 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-black shadow-sm transition active:scale-95 cursor-pointer"
        >
          نعم
        </button>
        <button
          id="nt-delete-no-btn"
          type="button"
          onclick="ntCloseDeletePopModal(true)"
          class="px-4 py-2.5 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-sm font-black transition active:scale-95 cursor-pointer"
        >
          لا
        </button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  return modal;
}

function ntCloseDeletePopModal(showCancelToast = false) {
  ntPendingDeleteBookingId = null;
  const modal = document.getElementById("nt-delete-confirm-modal");
  const card = document.getElementById("nt-delete-modal-card");
  if (card) {
    card.classList.remove("scale-100", "opacity-100");
    card.classList.add("scale-95", "opacity-0");
  }
  if (modal) {
    setTimeout(() => {
      modal.classList.add("hidden");
      modal.classList.remove("flex");
    }, 140);
  }
  if (showCancelToast) {
    showToast("تم إلغاء المسح");
  }
}

async function ntConfirmDeleteBooking() {
  const bookingId = ntPendingDeleteBookingId;
  ntCloseDeletePopModal(false);
  if (!bookingId) return;

  try {
    await apiRequest(`/api/bookings/${encodeURIComponent(bookingId)}`, { method: "DELETE" });
    bookings = bookings.filter((b) => b.id !== bookingId);
    renderBookingsList();
    showToast("تم المسح بنجاح");
  } catch (err) {
    console.error("Booking delete failed:", err);
    showToast(err.message || "تعذر المسح من قاعدة البيانات");
  }
}

async function deleteBooking(bookingId) {
  const target = bookings.find((b) => b.id === bookingId);
  const label = target
    ? `${target.firstName || ""} ${target.lastName || ""} (${target.pnr || bookingId})`.trim()
    : `الحجز (${bookingId})`;

  ntPendingDeleteBookingId = bookingId;
  const modal = ntEnsureDeletePopModal();
  const card = document.getElementById("nt-delete-modal-card");
  const labelEl = document.getElementById("nt-delete-target-label");
  if (labelEl) {
    labelEl.textContent = label;
  }
  modal.classList.remove("hidden");
  modal.classList.add("flex");
  requestAnimationFrame(() => {
    if (card) {
      card.classList.remove("scale-95", "opacity-0");
      card.classList.add("scale-100", "opacity-100");
    }
  });
}

function ntBuildDirectBookingLink(b) {
  const origin = window.location && window.location.origin && window.location.origin !== "null"
    ? window.location.origin
    : "";
  const pathname = window.location && window.location.pathname ? window.location.pathname : "/";
  const baseUrl = `${origin}${pathname}`;
  const params = new URLSearchParams();
  if (b && b.pnr) params.set("pnr", String(b.pnr).trim().toUpperCase());
  if (b && b.lastName) params.set("lastName", String(b.lastName).trim());
  const qs = params.toString();
  return qs ? `${baseUrl}?${qs}` : baseUrl;
}

function ntConsumeDirectBookingLinkFromUrl() {
  try {
    const params = new URLSearchParams(window.location.search || "");
    const pnrParam = (params.get("pnr") || "").trim().toUpperCase();
    const lastParam = (params.get("lastName") || "").trim();
    if (!pnrParam && !lastParam) return false;

    const pnrInput = document.getElementById("login-pnr");
    const lastInput = document.getElementById("login-last-name");
    if (pnrInput && pnrParam) pnrInput.value = pnrParam;
    if (lastInput && lastParam) lastInput.value = lastParam;

    if (pnrParam && lastParam && Array.isArray(bookings) && bookings.length > 0) {
      const found = bookings.find(
        (item) =>
          String(item.pnr || "").trim().toUpperCase() === pnrParam &&
          String(item.lastName || "").trim().toLowerCase() === lastParam.toLowerCase()
      );
      if (found && typeof openBookingInCustomerPortal === "function") {
        openBookingInCustomerPortal(found.id);
        return true;
      }
    }
  } catch (_) {}
  return false;
}

function renderGeneratedMessage(b) {
  const box = document.getElementById("generated-message-box");
  const pre = document.getElementById("generated-message-text");
  if (!box || !pre) return;

  const directLink = ntBuildDirectBookingLink(b);
  const lines = [
    `مرحباً ${b.firstName} ${b.lastName}، أهلاً بك في ندلان تورز (Nadlantours) ✈️`,
    `تم تأكيد حجز رحلتك إلى: ${b.destination}`,
    `رمز الدخول / PNR: ${b.pnr}`,
    `اسم العائلة للدخول: ${b.lastName}`,
    `عدد المسافرين: ${(b.passengers || []).length}`,
    `رابط الدخول المباشر لحجزك: ${directLink}`,
    ...(b.notes ? [`ملاحظات: ${b.notes}`] : [])
  ];

  pre.textContent = lines.join("\n");
  box.classList.remove("hidden");
}

function copyGeneratedMessage() {
  const pre = document.getElementById("generated-message-text");
  if (!pre?.textContent) return;
  copyTextToClipboard(pre.textContent, "تم نسخ رسالة الزبون");
}

function renderBookingsList() {
  const listEl = document.getElementById("bookings-list");
  const badgeEl = document.getElementById("bookings-count-badge");
  const searchQuery = (document.getElementById("bookings-search-input")?.value || "")
    .trim()
    .toLowerCase();
  if (!listEl) return;

  const filtered = searchQuery
    ? bookings.filter((b) => {
        const haystack = [
          b.firstName,
          b.lastName,
          `${b.firstName || ""} ${b.lastName || ""}`,
          b.pnr,
          b.destination,
          b.notes
        ]
          .join(" ")
          .toLowerCase();
        return haystack.includes(searchQuery);
      })
    : bookings;

  if (badgeEl) {
    badgeEl.textContent = searchQuery
      ? `${filtered.length} من ${bookings.length}`
      : `${bookings.length} ${bookings.length === 1 ? "حجز" : "حجوزات"}`;
  }

  if (!filtered.length) {
    const emptyMsg = searchQuery
      ? "لا توجد نتائج مطابقة للبحث"
      : "لا توجد حجوزات محفوظة حالياً";
    listEl.innerHTML = `<div class="text-xs text-slate-400 text-center py-8 bg-slate-50 rounded-2xl border border-slate-200">${emptyMsg}</div>`;
    return;
  }

  listEl.innerHTML = filtered
    .map((b) => {
      const paxCount = (b.passengers || []).length;
      const notesHtml = b.notes
        ? `<p class="text-xs text-amber-900 bg-amber-50 border border-amber-200/80 rounded-xl px-3 py-2 font-bold">📝 ${escapeHtml(b.notes)}</p>`
        : "";

      return `
        <div class="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 hover:bg-white transition space-y-3">
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="flex items-center gap-2 flex-wrap">
                <span class="text-sm font-black text-slate-900">${escapeHtml(b.firstName)} ${escapeHtml(b.lastName)}</span>
                <span class="px-2.5 py-0.5 rounded-full bg-brand-100 text-brand-800 text-xs font-black">${escapeHtml(b.pnr)}</span>
              </div>
              <p class="text-xs text-slate-600 mt-0.5">الوجهة: <strong class="text-slate-900">${escapeHtml(b.destination)}</strong> • المسافرون: <strong>${paxCount}</strong></p>
              <p class="text-[11px] text-brand-900 font-extrabold mt-1">👤 أنشأ الحجز: <span class="px-2 py-0.5 rounded-lg bg-brand-50 border border-brand-200">${escapeHtml(b.createdBy || "الإدارة")}</span>${b.updatedBy && b.updatedBy !== b.createdBy ? ` • آخر تعديل: <strong>${escapeHtml(b.updatedBy)}</strong>` : ""}</p>
            </div>
          </div>
          ${notesHtml}
          <div class="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onclick="editBooking('${escapeHtml(b.id)}')"
              class="px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 text-xs font-extrabold cursor-pointer"
            >
              ✏️ تعديل الحجز
            </button>
            <button
              type="button"
              onclick="openBookingInCustomerPortal('${escapeHtml(b.id)}')"
              class="px-3 py-1.5 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-xs font-extrabold cursor-pointer"
            >
              🧳 فتح بوابة الزبون
            </button>
            <button
              type="button"
              onclick="deleteBooking('${escapeHtml(b.id)}')"
              class="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold cursor-pointer"
            >
              حذف
            </button>
          </div>
        </div>
      `;
    })
    .join("");
}

// =======================================================================
// بوابة الزبون والشيك إن (24 ساعة أو أقل + شركة الطيران من رقم الرحلة)
// =======================================================================
function renderQuickDemoBookings() {
  const box = document.getElementById("quick-demo-bookings");
  if (!box) return;
  box.innerHTML = "";
  box.classList.add("hidden");
  if (box.parentElement && box.parentElement.id !== "customer-login-card") {
    const parentText = (box.parentElement.textContent || "").trim();
    if (parentText.includes("تجرب") || parentText.includes("سريع") || parentText.includes("دخول")) {
      box.parentElement.classList.add("hidden");
    }
  }
}

function loginCustomerPortal() {
  const pnrInput = document.getElementById("login-pnr")?.value.trim().toUpperCase() || "";
  const lastInput = document.getElementById("login-last-name")?.value.trim() || "";
  const errBox = document.getElementById("login-error-msg");

  if (!pnrInput || !lastInput) {
    if (errBox) {
      errBox.textContent = "يرجى إدخال رمز PNR واسم العائلة معاً.";
      errBox.classList.remove("hidden");
    }
    return;
  }

  const found = bookings.find(
    (b) =>
      String(b.pnr || "").trim().toUpperCase() === pnrInput &&
      String(b.lastName || "").trim().toLowerCase() === lastInput.toLowerCase()
  );

  if (!found) {
    if (errBox) {
      errBox.textContent = "لم يتم العثور على حجز مطابق لرمز PNR واسم العائلة.";
      errBox.classList.remove("hidden");
    }
    return;
  }

  if (errBox) errBox.classList.add("hidden");
  openBookingInCustomerPortal(found.id);
}


// =======================================================================
// شاشة التحميل التفاعلية للزبون (طيران + لوجو NADLANTOURS)
// =======================================================================
let ntLoadingOverlayTimer = null;

function ntEnsureBookingLoadingOverlay() {
  let overlay = document.getElementById("nt-booking-loading-overlay");
  if (overlay) return overlay;

  const styleId = "nt-booking-loading-styles";
  if (!document.getElementById(styleId)) {
    const style = document.createElement("style");
    style.id = styleId;
    style.textContent = `
      @keyframes ntPlaneFly {
        0% { transform: translateX(65px) translateY(8px) rotate(-8deg); opacity: 0; }
        20% { opacity: 1; }
        50% { transform: translateX(0px) translateY(-4px) rotate(0deg); opacity: 1; }
        80% { opacity: 1; }
        100% { transform: translateX(-65px) translateY(8px) rotate(8deg); opacity: 0; }
      }
      @keyframes ntRunwayDash {
        0% { stroke-dashoffset: 0; }
        100% { stroke-dashoffset: -48; }
      }
      @keyframes ntPulseGlow {
        0%, 100% { transform: scale(1); box-shadow: 0 0 0 0 rgba(251, 191, 36, 0.35); }
        50% { transform: scale(1.03); box-shadow: 0 0 28px 6px rgba(251, 191, 36, 0.25); }
      }
      .nt-plane-anim {
        animation: ntPlaneFly 2.4s ease-in-out infinite;
      }
      .nt-runway-anim {
        stroke-dasharray: 8 8;
        animation: ntRunwayDash 1.1s linear infinite;
      }
      .nt-logo-pulse {
        animation: ntPulseGlow 2.2s ease-in-out infinite;
      }
    `;
    document.head.appendChild(style);
  }

  overlay = document.createElement("div");
  overlay.id = "nt-booking-loading-overlay";
  overlay.setAttribute("dir", "rtl");
  overlay.className = "fixed inset-0 z-[9999] hidden items-center justify-center bg-gradient-to-br from-slate-950 via-blue-950 to-slate-900 text-white p-6 transition-opacity duration-300";
  overlay.innerHTML = `
    <div class="w-full max-w-md text-center space-y-6">
      <div class="nt-logo-pulse mx-auto w-24 h-24 rounded-3xl bg-white/10 border border-amber-400/40 backdrop-blur-md flex flex-col items-center justify-center shadow-2xl">
        <span class="text-3xl font-black tracking-wider text-amber-400">NT</span>
        <span class="text-[9px] font-extrabold tracking-[0.2em] text-white/90 mt-0.5">NADLANTOURS</span>
      </div>

      <div class="space-y-1">
        <h2 class="text-xl sm:text-2xl font-black tracking-wide text-white">
          NADLAN<span class="text-amber-400">TOURS</span>
        </h2>
        <p id="nt-loading-dest-label" class="text-xs sm:text-sm font-bold text-amber-200/90">
          نجهّز تفاصيل رحلتك الآن...
        </p>
      </div>

      <div class="relative mx-auto w-64 h-20 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center overflow-hidden">
        <svg viewBox="0 0 240 70" class="w-full h-full">
          <path d="M 20 50 Q 120 20 220 50" fill="none" stroke="rgba(251, 191, 36, 0.45)" stroke-width="2.5" class="nt-runway-anim" />
          <circle cx="24" cy="50" r="4" fill="#fbbf24" />
          <circle cx="216" cy="50" r="4" fill="#38bdf8" />
        </svg>
        <div class="nt-plane-anim absolute inset-0 flex items-center justify-center pointer-events-none">
          <svg viewBox="0 0 24 24" class="w-9 h-9 text-amber-400 drop-shadow-[0_4px_10px_rgba(251,191,36,0.5)]" fill="currentColor">
            <path d="M21 16v-2l-8-5V3.5c0-.83-.67-1.5-1.5-1.5S10 2.67 10 3.5V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z" transform="rotate(-90 12 12)"/>
          </svg>
        </div>
      </div>

      <div class="space-y-2.5 max-w-xs mx-auto">
        <div class="w-full h-2 rounded-full bg-white/10 overflow-hidden p-0.5">
          <div id="nt-loading-progress-bar" class="h-full w-1/5 rounded-full bg-gradient-to-l from-amber-400 via-yellow-300 to-sky-400 transition-all duration-300"></div>
        </div>
        <p id="nt-loading-step-text" class="text-xs font-extrabold text-slate-200">
          ✈️ جاري تحميل تذاكر الطيران والفنادق...
        </p>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  return overlay;
}

function ntShowBookingLoadingOverlay(destination = "") {
  const overlay = ntEnsureBookingLoadingOverlay();
  const destLabel = document.getElementById("nt-loading-dest-label");
  const stepText = document.getElementById("nt-loading-step-text");
  const bar = document.getElementById("nt-loading-progress-bar");

  if (destLabel) {
    destLabel.textContent = destination
      ? `نجهّز ملف رحلتك إلى ${destination}...`
      : "نجهّز تفاصيل رحلتك الآن...";
  }
  if (bar) bar.style.width = "22%";
  if (stepText) stepText.textContent = "✈️ جاري تحميل تذاكر الطيران والفنادق...";

  overlay.classList.remove("hidden", "opacity-0");
  overlay.classList.add("flex", "opacity-100");

  const steps = [
    { pct: "48%", text: "🌤️ جاري جلب حالة الطقس لـ 5 أيام..." },
    { pct: "74%", text: "🍽️ جاري تجهيز المطاعم العربية والفعاليات..." },
    { pct: "92%", text: "💱 جاري تحديث أسعار العملات والمصروف..." }
  ];
  let idx = 0;
  clearInterval(ntLoadingOverlayTimer);
  ntLoadingOverlayTimer = setInterval(() => {
    if (idx < steps.length) {
      if (bar) bar.style.width = steps[idx].pct;
      if (stepText) stepText.textContent = steps[idx].text;
      idx++;
    }
  }, 550);
}

function ntHideBookingLoadingOverlay() {
  clearInterval(ntLoadingOverlayTimer);
  const overlay = document.getElementById("nt-booking-loading-overlay");
  const bar = document.getElementById("nt-loading-progress-bar");
  const stepText = document.getElementById("nt-loading-step-text");
  if (!overlay) return;

  if (bar) bar.style.width = "100%";
  if (stepText) stepText.textContent = "✅ رحلتك جاهزة بالكامل!";

  setTimeout(() => {
    overlay.classList.remove("opacity-100");
    overlay.classList.add("opacity-0");
    setTimeout(() => {
      overlay.classList.add("hidden");
      overlay.classList.remove("flex");
    }, 280);
  }, 220);
}

async function openBookingInCustomerPortal(bookingId) {
  const found = bookings.find((b) => b.id === bookingId);
  if (!found) return;

  ntShowBookingLoadingOverlay(found.destination || "");

  try {
    activeCustomerBooking = found;
    switchPortal("customer");
    document.getElementById("customer-login-card").classList.add("hidden");
    document.getElementById("customer-dashboard").classList.remove("hidden");

    renderCustomerDashboard(found);
    renderCustomerNotesCard(found);
    initAiChatForBooking(found);

    await Promise.race([
      fetchDestinationIntelligence(found.destination),
      new Promise((resolve) => setTimeout(resolve, 4500))
    ]);
  } finally {
    ntHideBookingLoadingOverlay();
  }
}

function logoutCustomerPortal() {
  activeCustomerBooking = null;
  document.getElementById("customer-dashboard").classList.add("hidden");
  document.getElementById("customer-login-card").classList.remove("hidden");
  document.getElementById("login-pnr").value = "";
  document.getElementById("login-last-name").value = "";
}

function resolveAirlineCheckinInfo(flightNumber, notesOrCarrier) {
  const numStr = String(flightNumber || "").trim().toUpperCase();
  const extraStr = String(notesOrCarrier || "").trim().toUpperCase();

  const codeMatch = numStr.match(/^([A-Z0-9]{2})\s*\d+/);
  if (codeMatch && AIRLINE_CHECKIN_DIRECTORY[codeMatch[1]]) {
    return AIRLINE_CHECKIN_DIRECTORY[codeMatch[1]];
  }

  for (const [code, info] of Object.entries(AIRLINE_CHECKIN_DIRECTORY)) {
    const nameUpper = info.name.toUpperCase();
    if (
      numStr.startsWith(code) ||
      extraStr.includes(nameUpper) ||
      new RegExp(`\\b${code}\\b`).test(extraStr)
    ) {
      return info;
    }
  }

  const fallbackQuery = encodeURIComponent(`${flightNumber || notesOrCarrier || "airline"} online check in`);
  const label = flightNumber || notesOrCarrier || "شركة الطيران";
  return {
    name: label,
    url: `https://www.google.com/search?q=${fallbackQuery}`
  };
}

function getCheckinFlightCodes(booking) {
  const flightStations = (booking.stations || []).filter((s) => s.type === "flight");
  const outboundStop = flightStations[0] || null;
  const returnStop = flightStations.length > 1 ? flightStations[flightStations.length - 1] : null;

  const outboundPnr = (outboundStop?.airlinePnr || booking.pnr || "").trim().toUpperCase();
  let returnPnr = "";
  if (returnStop) {
    const rCode = (returnStop.airlinePnr || "").trim().toUpperCase();
    if (rCode && rCode !== outboundPnr) {
      returnPnr = rCode;
    }
  }

  return {
    outboundStop,
    returnStop,
    outboundPnr,
    returnPnr,
    lastName: booking.lastName || ""
  };
}

function parseFlexibleDateTime(rawVal) {
  if (!rawVal) return null;
  const str = String(rawVal).trim();
  if (!str) return null;

const monthsMap = {
  jan: 1, january: 1, جانفي: 1, يناير: 1,
  feb: 2, february: 2, فيفري: 2, فبراير: 2,
  mar: 3, march: 3, مارس: 3, آذار: 3,
  apr: 4, april: 4, أفريل: 4, أبريل: 4, نيسان: 4,
  may: 5, ماي: 5, مايو: 5, أيار: 5,
  jun: 6, june: 6, جوان: 6, يونيو: 6, حزيران: 6,
  jul: 7, july: 7, جويلية: 7, يوليو: 7, تموز: 7,
  aug: 8, august: 8, أوت: 8, أغسطس: 8, آب: 8,
  sep: 9, sept: 9, september: 9, سبتمبر: 9, أيلول: 9,
  oct: 10, october: 10, أكتوبر: 10, "تشرين الأول": 10,
  nov: 11, november: 11, نوفمبر: 11, "تشرين الثاني": 11,
  dec: 12, december: 12, ديسمبر: 12, "كانون الأول": 12
};
  
  let year = null;
  let month = null;
  let day = null;
  let hour = null;
  let minute = null;
  let second = 0;

  const time12Match = str.match(
    /(?:^|[\sT,@\-–|])(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm|ص|م|صباحا|صباحاً|مساء|مساءً)\b/i
  );
  const time24Match = str.match(
    /(?:^|[\sT,@\-–|])(\d{1,2}):(\d{2})(?::(\d{2}))?(?!\s*(?:am|pm|ص|م|صباحا|صباحاً|مساء|مساءً))\b/i
  );

  if (time12Match) {
    let h = parseInt(time12Match[1], 10);
    minute = parseInt(time12Match[2], 10);
    second = time12Match[3] ? parseInt(time12Match[3], 10) : 0;
    const mer = time12Match[4].toLowerCase();
    const isPm = mer === "pm" || mer === "م" || mer === "مساء" || mer === "مساءً";
    const isAm = mer === "am" || mer === "ص" || mer === "صباحا" || mer === "صباحاً";
    if (isPm && h < 12) h += 12;
    if (isAm && h === 12) h = 0;
    hour = h;
  } else if (time24Match) {
    hour = parseInt(time24Match[1], 10);
    minute = parseInt(time24Match[2], 10);
    second = time24Match[3] ? parseInt(time24Match[3], 10) : 0;
  }

  const cleanedForDate = str
    .replace(/\b(?:sun|mon|tue|wed|thu|fri|sat|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b,?/gi, " ")
    .replace(/(?:^|[\sT,@\-–|])\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm|ص|م|صباحا|صباحاً|مساء|مساءً)?/gi, " ")
    .trim();

  const ymdMatch = cleanedForDate.match(/\b(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})\b/);
  const dmyMatch = cleanedForDate.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})\b/);
  const monthDayYearMatch = cleanedForDate.match(
    /\b([A-Za-z\u0600-\u06FF]+)[,\s]+(\d{1,2})(?:st|nd|rd|th)?(?:[,\s]+(\d{4}))?\b/i
  );
  const dayMonthYearMatch = cleanedForDate.match(
    /\b(\d{1,2})(?:st|nd|rd|th)?[\s,/-]+([A-Za-z\u0600-\u06FF]+)(?:[,\s/-]+(\d{4}))?\b/i
  );

  if (ymdMatch) {
    year = parseInt(ymdMatch[1], 10);
    month = parseInt(ymdMatch[2], 10);
    day = parseInt(ymdMatch[3], 10);
  } else if (dmyMatch) {
    const p1 = parseInt(dmyMatch[1], 10);
    const p2 = parseInt(dmyMatch[2], 10);
    year = parseInt(dmyMatch[3], 10);
    if (p1 > 12) {
      day = p1;
      month = p2;
    } else if (p2 > 12) {
      month = p1;
      day = p2;
    } else {
      day = p1;
      month = p2;
    }
  } else if (monthDayYearMatch && monthsMap[monthDayYearMatch[1].toLowerCase()]) {
    month = monthsMap[monthDayYearMatch[1].toLowerCase()];
    day = parseInt(monthDayYearMatch[2], 10);
    year = monthDayYearMatch[3] ? parseInt(monthDayYearMatch[3], 10) : null;
  } else if (dayMonthYearMatch && monthsMap[dayMonthYearMatch[2].toLowerCase()]) {
    day = parseInt(dayMonthYearMatch[1], 10);
    month = monthsMap[dayMonthYearMatch[2].toLowerCase()];
    year = dayMonthYearMatch[3] ? parseInt(dayMonthYearMatch[3], 10) : null;
  }

  if (day && month && !year) {
    const now = new Date();
    year = now.getFullYear();
    const hTest = hour ?? 9;
    const mTest = minute ?? 0;
    const candidate = new Date(year, month - 1, day, hTest, mTest, second);
    if (candidate.getTime() < now.getTime() - 7 * 24 * 3600 * 1000) {
      year += 1;
    }
  }

  if (year && month && day) {
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const hasTime = hour !== null && minute !== null && !Number.isNaN(hour) && !Number.isNaN(minute);
    const dt = new Date(
      year,
      month - 1,
      day,
      hasTime ? hour : 9,
      hasTime ? minute : 0,
      hasTime ? second : 0
    );
    if (Number.isNaN(dt.getTime())) return null;
    return {
      date: dt,
      timestamp: dt.getTime(),
      year,
      month,
      day,
      hour: hasTime ? hour : null,
      minute: hasTime ? minute : null,
      hasTime
    };
  }

  const parsedNative = Date.parse(str);
  if (!Number.isNaN(parsedNative)) {
    const dt = new Date(parsedNative);
    return {
      date: dt,
      timestamp: dt.getTime(),
      year: dt.getFullYear(),
      month: dt.getMonth() + 1,
      day: dt.getDate(),
      hour: dt.getHours(),
      minute: dt.getMinutes(),
      hasTime: true
    };
  }

  return null;
}

function formatArabicDepartureDisplay(rawVal) {
  if (!rawVal) return "غير محدد";
  const parsed = parseFlexibleDateTime(rawVal);
  if (!parsed) return String(rawVal).trim();

  const dd = String(parsed.day).padStart(2, "0");
  const mm = String(parsed.month).padStart(2, "0");
  const datePart = `${dd}-${mm}-${parsed.year}`;

  if (!parsed.hasTime) {
    return datePart;
  }

  const period = parsed.hour >= 12 ? "مساءً" : "صباحاً";
  const hh = String(parsed.hour).padStart(2, "0");
  const minStr = String(parsed.minute).padStart(2, "0");

  return `${datePart} | ${hh}:${minStr} ${period}`;
}

function parseDepartureDateToTimestamp(departureText) {
  const parsed = parseFlexibleDateTime(departureText);
  return parsed ? parsed.timestamp : null;
}

function renderCheckinAlertBanner(booking) {
  const banner = document.getElementById("checkin-alert-banner");
  const badgeEl = document.getElementById("checkin-alert-badge");
  const titleEl = document.getElementById("checkin-alert-title");
  const descEl = document.getElementById("checkin-alert-desc");
  const codesEl = document.getElementById("checkin-alert-codes");
  const checkinLinkBtn = document.getElementById("btn-airline-checkin-link");
  const checkinNameSpan = document.getElementById("btn-airline-checkin-name");
  const copyCheckinBtn = document.getElementById("btn-copy-checkin-info");
  if (!banner || !booking) return;

  const codes = getCheckinFlightCodes(booking);
  const airlineInfo = resolveAirlineCheckinInfo(
    codes.outboundStop?.flightNumber,
    codes.outboundStop?.notes
  );

  const depTs = parseDepartureDateToTimestamp(codes.outboundStop?.departureText);
  const hoursLeft = depTs !== null ? (depTs - Date.now()) / (1000 * 3600) : null;

  if (hoursLeft !== null && hoursLeft <= 24) {
    banner.classList.remove("hidden");
    banner.className = "bg-gradient-to-l from-amber-400 via-amber-300 to-yellow-300 text-slate-950 rounded-3xl p-4 sm:p-5 shadow-lg border-2 border-amber-500 flex flex-wrap items-center justify-between gap-4";
    if (badgeEl) badgeEl.textContent = "🔥 فتح الشيك إن!";
    if (titleEl) titleEl.textContent = "رحلتك اقتربت وبوابة الشيك إن مفتوحة الآن!";
    if (descEl) {
      descEl.textContent = `أتمم تسجيل الدخول (Check-in) الآن باستخدام رمز PNR واسم العائلة (${codes.lastName}) لتأكيد مقعدك.`;
    }
    if (codesEl) {
      const badges = [
        `<span class="px-3 py-1 rounded-xl bg-slate-950 text-amber-300">PNR الذهاب: ${escapeHtml(codes.outboundPnr)}</span>`,
        `<span class="px-3 py-1 rounded-xl bg-white text-slate-900 border border-amber-500">اسم العائلة: ${escapeHtml(codes.lastName)}</span>`
      ];
      if (codes.returnPnr) {
        badges.push(
          `<span class="px-3 py-1 rounded-xl bg-brand-900 text-white">PNR العودة: ${escapeHtml(codes.returnPnr)}</span>`
        );
      }
      codesEl.innerHTML = badges.join("");
    }
    if (copyCheckinBtn) copyCheckinBtn.classList.remove("hidden");
    if (checkinLinkBtn && airlineInfo?.url) {
      checkinLinkBtn.href = airlineInfo.url;
      checkinLinkBtn.classList.remove("hidden");
      checkinLinkBtn.classList.add("inline-flex");
      if (checkinNameSpan) checkinNameSpan.textContent = `(${airlineInfo.name})`;
    }
    return;
  }

  if (hoursLeft !== null && hoursLeft > 24) {
    const daysLeft = Math.max(1, Math.ceil(hoursLeft / 24));
    const dayWord = daysLeft === 1 ? "يوم" : daysLeft <= 10 ? "أيام" : "يوماً";

    banner.classList.remove("hidden");
    banner.className = "bg-gradient-to-l from-slate-950 via-brand-900 to-slate-900 text-white rounded-3xl p-4 sm:p-5 shadow-lg border border-amber-400/40 flex flex-wrap items-center justify-between gap-4";
    if (badgeEl) {
      badgeEl.className = "px-3 py-1 rounded-full bg-amber-400 text-slate-950 text-xs font-black";
      badgeEl.textContent = "⏳ العد التنازلي للرحلة";
    }
    if (titleEl) {
      titleEl.className = "text-base sm:text-lg font-black text-white";
      titleEl.textContent = `متبقي على رحلتك ${daysLeft} ${dayWord}!`;
    }
    if (descEl) {
      descEl.className = "text-xs sm:text-sm text-slate-100 font-bold mt-1";
      descEl.textContent = `باقي على موعد إقلاع رحلتك ${daysLeft} ${dayWord} (${codes.outboundStop?.departureText ? formatArabicDepartureDisplay(codes.outboundStop.departureText) : "الموعد المحدد"}) — سيُفتح الشيك إن قبل الرحلة بـ 24 ساعة أو أقل.`;
    }
    if (codesEl) {
      codesEl.innerHTML = `
        <span class="px-3 py-1.5 rounded-xl bg-amber-400 text-slate-950 text-xs font-black shadow-2xs">⏳ باقي ${daysLeft} ${dayWord}</span>
        <span class="px-3 py-1.5 rounded-xl bg-amber-300/20 text-amber-200 border border-amber-300/50 text-xs font-black">الوجهة: ${escapeHtml(booking.destination)}</span>
      `;
    }
    if (copyCheckinBtn) copyCheckinBtn.classList.add("hidden");
    if (checkinLinkBtn) {
      checkinLinkBtn.classList.add("hidden");
      checkinLinkBtn.classList.remove("inline-flex");
    }
    return;
  }

  banner.classList.add("hidden");
}

function copyCheckinCodesInfo() {
  if (!activeCustomerBooking) return;
  const codes = getCheckinFlightCodes(activeCustomerBooking);
  const lines = [
    `بيانات الشيك إن — ندلان تورز:`,
    `PNR الذهاب: ${codes.outboundPnr}`,
    `اسم العائلة: ${codes.lastName}`
  ];
  if (codes.returnPnr) {
    lines.push(`PNR العودة: ${codes.returnPnr}`);
  }
  copyTextToClipboard(lines.join("\n"), "تم نسخ بيانات الشيك إن");
}

function renderCustomerNotesCard(booking) {
  const notesCard = document.getElementById("customer-notes-card");
  const notesTextEl = document.getElementById("customer-notes-text");
  if (!notesCard || !notesTextEl) return;

  const cleanNotes = String((booking && booking.notes) || "").trim();
  if (cleanNotes) {
    notesTextEl.textContent = cleanNotes;
    notesCard.classList.remove("hidden");
    notesCard.classList.add("block");
  } else {
    notesTextEl.textContent = "";
    notesCard.classList.add("hidden");
    notesCard.classList.remove("block");
  }
}

function renderCustomerDashboard(booking) {
  document.getElementById("customer-welcome-name").textContent = `${booking.firstName} ${booking.lastName}`;
  document.getElementById("customer-pnr-badge").textContent = `PNR: ${booking.pnr}`;

  const destBadge = document.getElementById("customer-dest-badge");
  destBadge.innerHTML = `
    <span>الوجهة: <strong>${escapeHtml(booking.destination)}</strong></span>
    <span id="dest-loading-dots" class="inline-flex items-center gap-0.5 text-brand-700 mr-1">
      <span class="loading-dot"></span><span class="loading-dot"></span><span class="loading-dot"></span>
    </span>
  `;

  renderCheckinAlertBanner(booking);
  renderCustomerNotesCard(booking);

  const notesCard = document.getElementById("customer-notes-card");
  const notesTextEl = document.getElementById("customer-notes-text");
  if (notesCard && notesTextEl) {
    const cleanNotes = String(booking.notes || "").trim();
    if (cleanNotes) {
      notesTextEl.textContent = cleanNotes;
      notesCard.classList.remove("hidden");
    } else {
      notesTextEl.textContent = "";
      notesCard.classList.add("hidden");
    }
  }

  const stagesList = document.getElementById("customer-stages-list");
  const countEl = document.getElementById("customer-stages-count");
  const stations = booking.stations || [];

  if (countEl) {
    countEl.textContent = `${stations.length} ${stations.length === 1 ? "محطة" : "محطات"}`;
  }

  if (!stations.length) {
    stagesList.innerHTML = `<div class="bg-white rounded-3xl p-6 text-center text-xs text-slate-500 border border-slate-200">لا توجد محطات مسجلة في هذا الحجز حالياً.</div>`;
    return;
  }

  function getFlightLegDirection(st, flightIdxInAllFlights, totalFlightsCount) {
    const notes = String(st.notes || "").toLowerCase();
    if (notes.includes("عودة") || notes.includes("return")) return "return";
    if (notes.includes("ذهاب") || notes.includes("outbound")) return "outbound";
    if (totalFlightsCount === 4) {
      return flightIdxInAllFlights < 2 ? "outbound" : "return";
    }
    return "outbound";
  }

  function isConnectionBetweenFlights(currSt, nextSt, currFlightOrder, nextFlightOrder, totalFlightsCount) {
    if (!currSt || !nextSt || currSt.type !== "flight" || nextSt.type !== "flight") return false;
    const dir1 = getFlightLegDirection(currSt, currFlightOrder, totalFlightsCount);
    const dir2 = getFlightLegDirection(nextSt, nextFlightOrder, totalFlightsCount);
    if (dir1 !== dir2) return false;
    const n1 = String(currSt.notes || "").toLowerCase();
    const n2 = String(nextSt.notes || "").toLowerCase();
    if (n1.includes("كونيكشين") || n2.includes("كونيكشين")) return true;
    if (dir1 === "outbound" || dir1 === "return") return true;
    return false;
  }

  function renderSingleStationCard(st, idx) {
    if (st.type === "flight") {
      const checkinInfo = resolveAirlineCheckinInfo(st.flightNumber, st.notes);
      const fromCode = st.fromAirport || "—";
      const toCode = st.toAirport || "—";
      const fromCity = mapAirportCodeToCity(fromCode);
      const toCity = mapAirportCodeToCity(toCode);

      return `
        <div class="bg-white rounded-2xl border border-sky-200/90 p-4 sm:p-5 space-y-3.5 shadow-2xs">
          <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
            <div class="flex items-center gap-2">
              <span class="w-7 h-7 rounded-xl bg-sky-900 text-white text-xs font-black flex items-center justify-center">${idx + 1}</span>
              <span class="text-xs font-black text-sky-900 bg-sky-100 px-3 py-1 rounded-full">✈️ رحلة طيران</span>
            </div>
            <div class="flex items-center gap-2 text-sm font-black text-slate-900 bg-slate-50 px-3.5 py-1 rounded-2xl border border-slate-200">
              <span class="inline-flex items-center gap-2">
                <span>${escapeHtml(fromCode)}${fromCity ? ` (${escapeHtml(fromCity)})` : ""}</span>
                <svg viewBox="0 0 28 14" class="w-6 h-3.5 text-sky-600 shrink-0" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <line x1="25" y1="7" x2="3" y2="7" />
                  <polyline points="8,2 3,7 8,12" />
                </svg>
                <span>${escapeHtml(toCode)}${toCity ? ` (${escapeHtml(toCity)})` : ""}</span>
              </span>
            </div>
          </div>

          <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            <div class="bg-slate-50 border border-slate-200/80 rounded-2xl p-3">
              <span class="block text-[11px] font-bold text-slate-500">رقم الطيران</span>
              <span class="text-xs sm:text-sm font-black text-slate-900">${escapeHtml(st.flightNumber || "غير محدد")}</span>
            </div>
            <div class="bg-slate-50 border border-slate-200/80 rounded-2xl p-3">
              <span class="block text-[11px] font-bold text-slate-500">رمز PNR الطيران</span>
              <span class="text-xs sm:text-sm font-black text-brand-800">${escapeHtml(st.airlinePnr || booking.pnr || "—")}</span>
            </div>
            <div class="col-span-2 sm:col-span-1 bg-slate-50 border border-slate-200/80 rounded-2xl p-3">
              <span class="block text-[11px] font-bold text-slate-500">موعد الإقلاع</span>
              <span class="text-xs sm:text-sm font-black text-slate-900" dir="ltr">${escapeHtml(formatArabicDepartureDisplay(st.departureText))}</span>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div class="bg-sky-50/70 border border-sky-100 rounded-2xl p-3">
              <span class="block text-[11px] font-bold text-sky-800">🧳 الحقائب المسموحة</span>
              <span class="text-xs font-extrabold text-slate-900">${escapeHtml(st.baggage || "حسب تذكرة الطيران")}</span>
            </div>
            <div class="bg-slate-50 border border-slate-200/80 rounded-2xl p-3">
              <span class="block text-[11px] font-bold text-slate-500">📌 ملاحظات الرحلة</span>
              <span class="text-xs font-bold text-slate-800">${escapeHtml(st.notes || "رحلة مؤكدة")}</span>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div class="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onclick="openPassengersModal()"
                class="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 text-xs font-black transition cursor-pointer"
              >
                👥 المسافرين
              </button>
              ${
                checkinInfo?.url
                  ? `<a href="${escapeHtml(checkinInfo.url)}" target="_blank" rel="noopener noreferrer" class="px-4 py-2 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-xs font-extrabold transition inline-flex items-center gap-1.5">✈️ شيك إن (${escapeHtml(checkinInfo.name)})</a>`
                  : ""
              }
            </div>
          </div>
          ${ntCustomerVoucherUi(idx, "flight", booking)}
        </div>
      `;
    }

    if (st.type === "hotel") {
      const starsText = st.stars || "5 نجوم";
      const starsCountMatch = starsText.match(/(\d)/);
      const starsNum = starsCountMatch ? Math.min(5, Math.max(1, parseInt(starsCountMatch[1], 10))) : 5;
      const starsVisual = "★".repeat(starsNum);

      return `
        <div class="bg-white rounded-3xl border border-indigo-200/90 p-5 space-y-4 shadow-2xs">
          <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div class="flex items-center gap-2">
              <span class="w-7 h-7 rounded-xl bg-indigo-900 text-white text-xs font-black flex items-center justify-center">${idx + 1}</span>
              <span class="text-xs font-black text-indigo-900 bg-indigo-100 px-3 py-1 rounded-full">🏨 إقامة فندقية</span>
            </div>
            <div class="flex items-center gap-2 flex-wrap">
              <span class="px-3 py-1 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-xs font-black" title="${escapeHtml(starsText)}">${escapeHtml(starsText)} (${starsVisual})</span>
              ${
                st.nights
                  ? `<span class="px-3.5 py-1 rounded-xl bg-indigo-900 text-white text-xs font-black shadow-2xs">🌙 عدد الليالي: ${escapeHtml(st.nights)}</span>`
                  : ""
              }
            </div>
          </div>

          <div>
            <span class="block text-[11px] font-bold text-slate-500 mb-0.5">اسم الفندق</span>
            <h4 class="text-base font-black text-slate-900">${escapeHtml(st.name || "فندق")}</h4>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div class="bg-indigo-50/60 border border-indigo-100 rounded-2xl p-3">
              <span class="block text-[11px] font-bold text-indigo-800">📥 تاريخ الدخول (Check-in)</span>
              <span class="text-xs sm:text-sm font-black text-slate-900">${escapeHtml(st.checkIn || "غير محدد")}</span>
            </div>
            <div class="bg-indigo-50/60 border border-indigo-100 rounded-2xl p-3">
              <span class="block text-[11px] font-bold text-indigo-800">📤 تاريخ الخروج (Check-out)</span>
              <span class="text-xs sm:text-sm font-black text-slate-900">${escapeHtml(st.checkOut || "غير محدد")}</span>
            </div>
          </div>

          <div class="bg-slate-50 border border-slate-200/80 rounded-2xl p-3">
            <span class="block text-[11px] font-bold text-slate-500">📝 تفاصيل وملاحظات الإقامة</span>
            <span class="text-xs font-bold text-slate-800">${escapeHtml(st.notes || "إقامة مؤكدة")}</span>
          </div>
          ${ntCustomerVoucherUi(idx, "hotel", booking)}
        </div>
      `;
    }

    if (st.type === "transfer") {
      return `
        <div class="bg-white rounded-3xl border border-amber-200/90 p-5 space-y-3 shadow-2xs">
          <div class="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
            <div class="flex items-center gap-2">
              <span class="w-7 h-7 rounded-xl bg-amber-500 text-slate-950 text-xs font-black flex items-center justify-center">${idx + 1}</span>
              <span class="text-xs font-black text-amber-950 bg-amber-100 px-3 py-1 rounded-full">🚐 توصيل ومواصلات</span>
            </div>
            ${st.pickupTime ? `<span class="text-xs font-extrabold text-slate-700 bg-slate-100 px-3 py-1 rounded-full">${escapeHtml(st.pickupTime)}</span>` : ""}
          </div>
          <p class="text-sm font-black text-slate-900">${escapeHtml(st.fromLocation || "—")} <span class="text-amber-600 mx-1">➔</span> ${escapeHtml(st.toLocation || "—")}</p>
          ${st.notes ? `<p class="text-xs text-slate-600 font-bold bg-slate-50 px-3 py-2 rounded-xl border border-slate-200/70">${escapeHtml(st.notes)}</p>` : ""}
          ${ntCustomerVoucherUi(idx, "transfer", booking)}
        </div>
      `;
    }

    return `
      <div class="bg-white rounded-3xl border border-emerald-200/90 p-5 space-y-3 shadow-2xs">
        <div class="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
          <div class="flex items-center gap-2">
            <span class="w-7 h-7 rounded-xl bg-emerald-700 text-white text-xs font-black flex items-center justify-center">${idx + 1}</span>
            <span class="text-xs font-black text-emerald-900 bg-emerald-100 px-3 py-1 rounded-full">🗺️ جولة سياحية</span>
          </div>
          ${st.dateText ? `<span class="text-xs font-extrabold text-emerald-800 bg-emerald-50 px-3 py-1 rounded-full">${escapeHtml(st.dateText)}</span>` : ""}
        </div>
        <p class="text-sm font-black text-slate-900">${escapeHtml(st.title || "جولة سياحية")}</p>
        ${st.notes ? `<p class="text-xs text-slate-600 font-bold bg-slate-50 px-3 py-2 rounded-xl border border-slate-200/70">${escapeHtml(st.notes)}</p>` : ""}
      </div>
    `;
  }

  const allFlightIndices = stations
    .map((s, idx) => (s.type === "flight" ? idx : -1))
    .filter((idx) => idx !== -1);
  const totalFlightsCount = allFlightIndices.length;

  const renderedBlocks = [];
  let i = 0;
  while (i < stations.length) {
    const st = stations[i];
    if (st.type === "flight") {
      const currOrder = allFlightIndices.indexOf(i);
      const group = [{ st, idx: i, flightOrder: currOrder }];
      while (
        i + 1 < stations.length &&
        isConnectionBetweenFlights(
          stations[i],
          stations[i + 1],
          allFlightIndices.indexOf(i),
          allFlightIndices.indexOf(i + 1),
          totalFlightsCount
        )
      ) {
        i++;
        group.push({ st: stations[i], idx: i, flightOrder: allFlightIndices.indexOf(i) });
      }

      if (group.length > 1) {
        const groupDir = getFlightLegDirection(group[0].st, group[0].flightOrder, totalFlightsCount);
        const isReturnLeg = groupDir === "return";
        const legTitle = isReturnLeg
          ? "رحلة العودة كونيكشين"
          : "رحلة الذهاب كونيكشين";

        const innerHtml = group
          .map((item, gIdx) => {
            const cardHtml = renderSingleStationCard(item.st, item.idx);
            const hasDividerAfter = gIdx < group.length - 1;
            const hubCode = item.st.toAirport || group[gIdx + 1]?.st?.fromAirport || "";
            const dividerHtml = hasDividerAfter
              ? `<div class="my-2.5 flex items-center gap-2 text-[11px] font-black text-sky-900">
                  <div class="h-px flex-1 bg-sky-200"></div>
                  <span class="px-3 py-1 rounded-full bg-white border border-sky-200 shadow-2xs">🔄 كونيكشين${hubCode ? ` عبر ${escapeHtml(hubCode)}` : ""}</span>
                  <div class="h-px flex-1 bg-sky-200"></div>
                </div>`
              : "";
            return cardHtml + dividerHtml;
          })
          .join("");

        renderedBlocks.push(`
          <div class="rounded-3xl bg-sky-50/50 border border-sky-200 p-3 sm:p-4 space-y-2 shadow-2xs">
            <div class="flex items-center justify-between px-1 pb-1">
              <span class="text-xs font-black text-sky-950">✈️ ${escapeHtml(legTitle)}</span>
              <span class="text-[11px] font-extrabold text-sky-800 bg-sky-100 px-2.5 py-0.5 rounded-full">مقاطع متصلة</span>
            </div>
            ${innerHtml}
          </div>
        `);
      } else {
        renderedBlocks.push(renderSingleStationCard(st, i));
      }
      i++;
    } else {
      renderedBlocks.push(renderSingleStationCard(st, i));
      i++;
    }
  }

  stagesList.innerHTML = renderedBlocks.join("");
}

// =======================================================================
// نافذة المسافرين (Popup)
// =======================================================================
function openPassengersModal() {
  const modal = document.getElementById("passengers-modal");
  const listEl = document.getElementById("passengers-modal-list");
  if (!modal || !listEl || !activeCustomerBooking) return;

  const pax = activeCustomerBooking.passengers || [];
  if (!pax.length) {
    listEl.innerHTML = `<div class="text-xs text-slate-500 text-center py-4">لا توجد أسماء مسافرين مسجلة</div>`;
  } else {
    listEl.innerHTML = pax
      .map(
        (name, i) => `
        <div class="flex items-center justify-between px-4 py-2.5 rounded-2xl bg-slate-50 border border-slate-200">
          <span class="text-sm font-black text-slate-900">${escapeHtml(name)}</span>
          <span class="text-xs font-extrabold text-brand-700 bg-brand-50 px-2.5 py-0.5 rounded-full">مسافر #${i + 1}</span>
        </div>
      `
      )
      .join("");
  }

  modal.classList.remove("hidden");
  modal.classList.add("flex");
}

function closePassengersModal() {
  const modal = document.getElementById("passengers-modal");
  if (!modal) return;
  modal.classList.add("hidden");
  modal.classList.remove("flex");
}

// =======================================================================
// جلب الطقس من /api/weather + معلومات الوجهة بالذكاء الاصطناعي
// =======================================================================
function getWeatherIconFromCode(code) {
  const c = Number(code);
  if (c === 0) return "☀️";
  if ([1, 2].includes(c)) return "⛅";
  if (c === 3) return "☁️";
  if ([45, 48].includes(c)) return "🌫️";
  if ([51, 53, 55, 61, 63, 80, 81].includes(c)) return "🌦️";
  if ([65, 82].includes(c)) return "🌧️";
  if ([71, 73, 75, 77, 85, 86].includes(c)) return "❄️";
  if ([95, 96, 99].includes(c)) return "⛈️";
  return "🌤️";
}

function formatWeatherDayLabel(dateStr, index) {
  if (index === 0) return "اليوم";
  if (index === 1) return "غداً";
  if (!dateStr) return `اليوم ${index + 1}`;
  const dt = new Date(`${dateStr}T12:00:00`);
  if (Number.isNaN(dt.getTime())) return dateStr;
  return dt.toLocaleDateString("ar-EG", { weekday: "short", day: "numeric", month: "short" });
}

async function fetchWeatherFromApi(city) {
  const weatherGrid = document.getElementById("weather-5days-grid");
  const cityLabel = document.getElementById("weather-city-label");
  if (cityLabel) cityLabel.textContent = city;

  try {
    const res = await fetch(`/api/weather?city=${encodeURIComponent(city)}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !Array.isArray(data.days) || !data.days.length) {
      return null;
    }

    const formattedDays = data.days.slice(0, 5).map((d, idx) => ({
      day: formatWeatherDayLabel(d.date, idx),
      temp: `${d.maxTemp}° / ${d.minTemp}°C`,
      condition: d.condition || "معتدل",
      icon: getWeatherIconFromCode(d.code)
    }));

    if (weatherGrid) {
      weatherGrid.innerHTML = formattedDays
        .map(
          (item) => `
          <div class="rounded-2xl bg-slate-50 border border-slate-200 p-3.5 text-center space-y-1.5">
            <p class="text-xs font-extrabold text-slate-600">${escapeHtml(item.day)}</p>
            <div class="text-2xl">${escapeHtml(item.icon)}</div>
            <p class="text-sm sm:text-base font-black text-slate-900" dir="ltr">${escapeHtml(item.temp)}</p>
            <p class="text-xs font-bold text-brand-800">${escapeHtml(item.condition)}</p>
          </div>
        `
        )
        .join("");
    }

    if (cityLabel && data.city) {
      cityLabel.textContent = data.country ? `${data.city} — ${data.country}` : data.city;
    }

    return formattedDays;
  } catch (err) {
    console.warn("Weather API fallback:", err);
    return null;
  }
}

// =======================================================================
// محول العملات المجاني (Frankfurter API + كاش في الذاكرة)
// =======================================================================
const CURRENCY_CACHE_TTL_MS = 2 * 60 * 60 * 1000;
const currencyRateCache = new Map();
let activeCurrencyRate = null;
let lastKnownDestinationCity = "";
let activeDirectFromCode = "USD";
let activeDirectToCode = "ILS";
let activeDirectRate = null;

const CURRENCY_CATALOG = [
  { code: "THB", labelAr: "بات تايلندي", symbol: "฿", usdPerUnit: 0.0285 },
  { code: "ILS", labelAr: "شيكل جديد", symbol: "₪", usdPerUnit: 1 / 3.72 },
  { code: "USD", labelAr: "دولار أمريكي", symbol: "$", usdPerUnit: 1 },
  { code: "EUR", labelAr: "يورو", symbol: "€", usdPerUnit: 1.09 },
  { code: "GBP", labelAr: "جنيه إسترليني", symbol: "£", usdPerUnit: 1.27 },
  { code: "AED", labelAr: "درهم إماراتي", symbol: "د.إ", usdPerUnit: 1 / 3.6725 },
  { code: "SAR", labelAr: "ريال سعودي", symbol: "ر.س", usdPerUnit: 1 / 3.75 },
  { code: "TRY", labelAr: "ليرة تركية", symbol: "₺", usdPerUnit: 1 / 34.5 },
  { code: "GEL", labelAr: "لاري جورجي", symbol: "₾", usdPerUnit: 1 / 2.75 },
  { code: "RUB", labelAr: "روبل روسي", symbol: "₽", usdPerUnit: 1 / 98.0 },
  { code: "CHF", labelAr: "فرنك سويسري", symbol: "CHF", usdPerUnit: 1.14 },
  { code: "JOD", labelAr: "دينار أردني", symbol: "د.أ", usdPerUnit: 1.41 },
  { code: "EGP", labelAr: "جنيه مصري", symbol: "ج.م", usdPerUnit: 1 / 49.5 }
];

const DESTINATION_CURRENCY_MAP = [
  { match: ["تايلاند", "بانكوك", "بوكيت", "شيانغ ماي", "باتايا", "كرابي", "thailand", "bangkok", "phuket", "chiang mai", "pattaya", "krabi"], code: "THB" },
  { match: ["موسكو", "روسيا", "moscow", "russia", "سان بطرسبرغ", "petersburg"], code: "RUB" },
  { match: ["باتومي", "تبليسي", "جورجيا", "batumi", "tbilisi", "georgia"], code: "GEL" },
  { match: ["إسطنبول", "اسطنبول", "أنطاليا", "طرابزون", "تركيا", "istanbul", "antalya", "trabzon", "turkey"], code: "TRY" },
  { match: ["لندن", "بريطانيا", "المملكة المتحدة", "london", "uk", "united kingdom"], code: "GBP" },
  { match: ["دبي", "أبوظبي", "الشارقة", "الإمارات", "dubai", "abu dhabi", "sharjah", "uae"], code: "AED" },
  { match: ["الرياض", "جدة", "السعودية", "riyadh", "jeddah", "saudi"], code: "SAR" },
  { match: ["عمّان", "عمان", "الأردن", "amman", "jordan"], code: "JOD" },
  { match: ["القاهرة", "شرم الشيخ", "مصر", "cairo", "sharm", "egypt"], code: "EGP" },
  { match: ["نيويورك", "لوس أنجلوس", "أمريكا", "الولايات المتحدة", "new york", "los angeles", "usa"], code: "USD" },
  { match: ["زيورخ", "سويسرا", "zurich", "switzerland"], code: "CHF" },
  { match: ["تل أبيب", "إسرائيل", "tel aviv"], code: "ILS" },
  { match: ["باريس", "روما", "ميلانو", "برشلونة", "مدريد", "فيينا", "براغ", "بودابست", "أثينا", "أمستردام", "فرانكفورت", "لارنكا", "رودس", "paris", "rome", "milan", "barcelona", "madrid", "vienna", "prague", "budapest", "athens", "amsterdam", "frankfurt", "larnaca", "rhodes", "greece", "germany", "france", "italy", "spain"], code: "EUR" }
];

function getCurrencyMeta(code) {
  const clean = String(code || "USD").toUpperCase();
  return CURRENCY_CATALOG.find((c) => c.code === clean) || { code: clean, labelAr: clean, symbol: clean, usdPerUnit: 1 };
}

function detectDestinationCurrencyCode(cityOrDest) {
  const text = String(cityOrDest || "").trim().toLowerCase();
  if (!text) return "EUR";
  for (const entry of DESTINATION_CURRENCY_MAP) {
    if (entry.match.some((k) => text.includes(k))) {
      return entry.code;
    }
  }
  return "EUR";
}

function ensureCurrencySelectHasAllCurrencies() {
  const selects = [
    document.getElementById("currency-from-select"),
    document.getElementById("currency-to-select"),
    document.getElementById("nt-direct-from-select"),
    document.getElementById("nt-direct-to-select")
  ];
  for (const sel of selects) {
    if (!sel) continue;
    const existing = new Set(Array.from(sel.options).map((o) => o.value));
    for (const item of CURRENCY_CATALOG) {
      if (!existing.has(item.code)) {
        const opt = document.createElement("option");
        opt.value = item.code;
        opt.textContent = `${item.labelAr} (${item.code})`;
        sel.appendChild(opt);
      }
    }
  }
}

function convertDestinationCurrency() {
  const amountEl = document.getElementById("currency-amount-input");
  const fromEl = document.getElementById("currency-from-select");
  const toEl = document.getElementById("currency-to-select");
  const resultEl = document.getElementById("currency-result-text");
  if (!amountEl || !fromEl || !toEl || !resultEl) return;

  const amount = parseFloat(amountEl.value);
  const fromCode = fromEl.value || "ILS";
  const toCode = toEl.value || "EUR";

  if (Number.isNaN(amount) || amount < 0) {
    resultEl.textContent = `0.00 ${toCode}`;
    return;
  }

  if (fromCode === toCode) {
    resultEl.textContent = `${amount.toFixed(2)} ${toCode}`;
    return;
  }

  if (typeof activeCurrencyRate !== "number" || activeCurrencyRate <= 0) {
    resultEl.textContent = `— ${toCode}`;
    return;
  }

  const converted = amount * activeCurrencyRate;
  resultEl.textContent = `${converted.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${toCode}`;
}

// أسعار مرجعية احتياطية مقابل USD لضمان توفر البات التايلندي (THB) وباقي العملات دائماً
const FALLBACK_RATES_PER_USD = {
  USD: 1,
  EUR: 0.92,
  GBP: 0.79,
  ILS: 3.72,
  AED: 3.6725,
  SAR: 3.75,
  TRY: 34.5,
  GEL: 2.75,
  RUB: 98.0,
  CHF: 0.88,
  THB: 35.1,
  JOD: 0.709,
  EGP: 49.5
};

function computeFallbackRate(fromCode, toCode) {
  const f = FALLBACK_RATES_PER_USD[fromCode];
  const t = FALLBACK_RATES_PER_USD[toCode];
  if (typeof f === "number" && typeof t === "number" && f > 0) {
    return t / f;
  }
  return null;
}

async function fetchJsonWithTimeout(url, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data) throw new Error(`HTTP ${res.status}`);
    return data;
  } finally {
    clearTimeout(timer);
  }
}

async function resolvePairRate(fromCode, toCode) {
  if (fromCode === toCode) {
    return { rate: 1, date: "نفس العملة" };
  }
  const cacheKey = `${fromCode}_${toCode}`;
  const cached = currencyRateCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CURRENCY_CACHE_TTL_MS) {
    return { rate: cached.rate, date: cached.date || "محدّث (كاش)" };
  }

  try {
    const srvData = await fetchJsonWithTimeout(`/api/rates?from=${encodeURIComponent(fromCode)}&to=${encodeURIComponent(toCode)}`);
    if (typeof srvData?.rates?.[toCode] === "number" && srvData.rates[toCode] > 0) {
      const rate = srvData.rates[toCode];
      const date = srvData.cached ? "محدّث (كاش)" : "محدّث الآن";
      currencyRateCache.set(cacheKey, { rate, date, ts: Date.now() });
      return { rate, date };
    }
  } catch (_) {}

  try {
    const altData = await fetchJsonWithTimeout(`https://open.er-api.com/v6/latest/${encodeURIComponent(fromCode)}`);
    if (typeof altData?.rates?.[toCode] === "number" && altData.rates[toCode] > 0) {
      const rate = altData.rates[toCode];
      const date = altData.time_last_update_utc ? altData.time_last_update_utc.slice(0, 16) : "محدّث";
      currencyRateCache.set(cacheKey, { rate, date, ts: Date.now() });
      return { rate, date };
    }
  } catch (_) {}

  const fb = computeFallbackRate(fromCode, toCode);
  if (fb) {
    return { rate: fb, date: "سعر مرجعي تقديري" };
  }
  return null;
}

async function fetchAndConvertCurrency(overrideToCode = null) {
  ensureCurrencySelectHasAllCurrencies();
  const fromEl = document.getElementById("currency-from-select");
  const toEl = document.getElementById("currency-to-select");
  const badgeEl = document.getElementById("currency-rate-badge");
  const metaEl = document.getElementById("currency-meta-text");
  if (!fromEl || !toEl) return;

  if (overrideToCode && Array.from(toEl.options).some((o) => o.value === overrideToCode)) {
    toEl.value = overrideToCode;
  }

  const fromCode = fromEl.value || "ILS";
  const toCode = toEl.value || "EUR";

  if (fromCode === toCode) {
    activeCurrencyRate = 1;
    if (badgeEl) badgeEl.textContent = `1 ${fromCode} = 1.0000 ${toCode}`;
    if (metaEl) metaEl.textContent = "نفس العملة المختارة";
    convertDestinationCurrency();
    return;
  }

  const quickFallback = computeFallbackRate(fromCode, toCode);
  if (quickFallback && !activeCurrencyRate) {
    activeCurrencyRate = quickFallback;
    convertDestinationCurrency();
  }
  if (badgeEl) badgeEl.textContent = "جاري التحديث...";

  const resolved = await resolvePairRate(fromCode, toCode);
  if (resolved && typeof resolved.rate === "number" && resolved.rate > 0) {
    activeCurrencyRate = resolved.rate;
    if (badgeEl) badgeEl.textContent = `1 ${fromCode} ≈ ${resolved.rate.toFixed(4)} ${toCode}`;
    if (metaEl) metaEl.textContent = `تاريخ السعر: ${resolved.date}`;
    convertDestinationCurrency();
    return;
  }

  activeCurrencyRate = null;
  if (badgeEl) badgeEl.textContent = "تعذر جلب السعر حالياً";
  if (metaEl) metaEl.textContent = "حاول مجدداً بعد قليل";
  convertDestinationCurrency();
}

function swapCurrencyDirection() {
  const fromEl = document.getElementById("currency-from-select");
  const toEl = document.getElementById("currency-to-select");
  if (!fromEl || !toEl) return;
  const tmp = fromEl.value;
  fromEl.value = toEl.value;
  toEl.value = tmp;
  fetchAndConvertCurrency();
}

// =======================================================================
// محول ثنائي فوري (اكتب في الخانة الأولى أو الثانية فيتحول تلقائياً)
// + تقدير تقريبي لمصروف الطعام والتاكسي حسب عدد الأشخاص في الحجز
// =======================================================================
async function ntSyncDirectRate(fromCode, toCode) {
  activeDirectFromCode = fromCode;
  activeDirectToCode = toCode;
  if (fromCode === toCode) {
    activeDirectRate = 1;
    return 1;
  }
  const fb = computeFallbackRate(fromCode, toCode);
  if (fb) activeDirectRate = fb;
  const resolved = await resolvePairRate(fromCode, toCode);
  if (resolved && resolved.rate > 0) {
    activeDirectRate = resolved.rate;
  }
  return activeDirectRate;
}

async function ntOnDirectFromChange() {
  const fromEl = document.getElementById("nt-direct-from-select");
  const toEl = document.getElementById("nt-direct-to-select");
  const leftInput = document.getElementById("nt-direct-from-amount");
  if (!fromEl || !toEl || !leftInput) return;
  await ntSyncDirectRate(fromEl.value, toEl.value);
  ntConvertFromLeft(leftInput.value);
}

async function ntOnDirectToChange() {
  const fromEl = document.getElementById("nt-direct-from-select");
  const toEl = document.getElementById("nt-direct-to-select");
  const rightInput = document.getElementById("nt-direct-to-amount");
  if (!fromEl || !toEl || !rightInput) return;
  await ntSyncDirectRate(fromEl.value, toEl.value);
  ntConvertFromRight(rightInput.value);
}

function ntConvertFromLeft(rawVal) {
  const fromEl = document.getElementById("nt-direct-from-select");
  const toEl = document.getElementById("nt-direct-to-select");
  const rightInput = document.getElementById("nt-direct-to-amount");
  const infoEl = document.getElementById("nt-direct-rate-info");
  if (!fromEl || !toEl || !rightInput) return;

  const fromCode = fromEl.value || "USD";
  const toCode = toEl.value || "ILS";
  const rate = (fromCode === toCode)
    ? 1
    : (activeDirectFromCode === fromCode && activeDirectToCode === toCode && activeDirectRate)
      ? activeDirectRate
      : (computeFallbackRate(fromCode, toCode) || 1);

  const num = parseFloat(rawVal);
  if (Number.isNaN(num)) {
    rightInput.value = "";
  } else {
    const out = num * rate;
    rightInput.value = (Math.round(out * 100) / 100).toFixed(2);
  }
  if (infoEl) {
    infoEl.textContent = `1 ${fromCode} ≈ ${rate.toFixed(4)} ${toCode}`;
  }
}

function ntConvertFromRight(rawVal) {
  const fromEl = document.getElementById("nt-direct-from-select");
  const toEl = document.getElementById("nt-direct-to-select");
  const leftInput = document.getElementById("nt-direct-from-amount");
  const infoEl = document.getElementById("nt-direct-rate-info");
  if (!fromEl || !toEl || !leftInput) return;

  const fromCode = fromEl.value || "USD";
  const toCode = toEl.value || "ILS";
  const rate = (fromCode === toCode)
    ? 1
    : (activeDirectFromCode === fromCode && activeDirectToCode === toCode && activeDirectRate)
      ? activeDirectRate
      : (computeFallbackRate(fromCode, toCode) || 1);

  const num = parseFloat(rawVal);
  if (Number.isNaN(num)) {
    leftInput.value = "";
  } else {
    const out = rate > 0 ? num / rate : 0;
    leftInput.value = (Math.round(out * 100) / 100).toFixed(2);
  }
  if (infoEl) {
    infoEl.textContent = `1 ${fromCode} ≈ ${rate.toFixed(4)} ${toCode}`;
  }
}

function ntGetDestinationDailyUsdPerPerson(destCity) {
  const cleanCity = String(destCity || "").trim();
  const text = cleanCity.toLowerCase();
  if (/تايلاند|بانكوك|بوكيت|شيانغ|باتايا|thailand|bangkok|phuket|chiang|pattaya/.test(text)) {
    return { foodPerPerson: 24, taxiPerPerson: 11, label: cleanCity || "تايلاند" };
  }
  if (/جورجيا|باتومي|تبليسي|georgia|batumi|tbilisi/.test(text)) {
    return { foodPerPerson: 25, taxiPerPerson: 10, label: cleanCity || "جورجيا" };
  }
  if (/تركيا|إسطنبول|اسطنبول|أنطاليا|طرابزون|turkey|istanbul|antalya|trabzon/.test(text)) {
    return { foodPerPerson: 28, taxiPerPerson: 12, label: cleanCity || "تركيا" };
  }
  if (/دبي|أبوظبي|الشارقة|الإمارات|dubai|abu dhabi|uae/.test(text)) {
    return { foodPerPerson: 48, taxiPerPerson: 22, label: cleanCity || "الإمارات" };
  }
  if (/لندن|باريس|روما|ميلانو|برشلونة|مدريد|فيينا|براغ|بودابست|أثينا|أمستردام|زيورخ|london|paris|rome|milan|barcelona|madrid|vienna|prague|budapest|athens|amsterdam|zurich/.test(text)) {
    return { foodPerPerson: 55, taxiPerPerson: 24, label: cleanCity || "الوجهة" };
  }
  return { foodPerPerson: 35, taxiPerPerson: 15, label: cleanCity || "الوجهة" };
}

function ntHideTopCurrencyConverterCard() {
  const topCard =
    document.getElementById("currency-converter-card") ||
    document.getElementById("currency-amount-input")?.closest("section, div.rounded-3xl, div.bg-white");
  if (topCard && !topCard.closest("#nt-quick-tools-container")) {
    topCard.style.display = "none";
  }
}

function ntEnsureExpenseEstimatorCard(destCity, booking) {
  ntHideTopCurrencyConverterCard();
  const currencySection =
    document.getElementById("currency-converter-card") ||
    document.getElementById("currency-amount-input")?.closest("section, div.rounded-3xl, div.bg-white") ||
    document.getElementById("weather-5days-grid")?.parentElement?.parentElement;

  const paxCount = Math.max(1, (booking?.passengers && booking.passengers.length) || 1);
  const destCode = detectDestinationCurrencyCode(destCity);
  const destMeta = getCurrencyMeta(destCode);
  const perDay = ntGetDestinationDailyUsdPerPerson(destCity);

  // حساب إجمالي يومي تقريبي للشخص ولجميع الأشخاص في الحجز (بدون تسوق: طعام + تاكسي فقط)
  const personDailyUsd = perDay.foodPerPerson + perDay.taxiPerPerson;
  const groupDailyUsd = personDailyUsd * paxCount;
  const groupFoodDailyUsd = perDay.foodPerPerson * paxCount;
  const groupTaxiDailyUsd = perDay.taxiPerPerson * paxCount;

  const destRate = computeFallbackRate("USD", destCode) || 1;
  const ilsRate = computeFallbackRate("USD", "ILS") || 3.72;

  const groupDailyLocal = Math.round(groupDailyUsd * destRate);
  const groupDailyIls = Math.round(groupDailyUsd * ilsRate);

  let host = document.getElementById("nt-quick-tools-container");
  if (!host) {
    host = document.createElement("div");
    host.id = "nt-quick-tools-container";
    host.className = "mt-5 space-y-4";
    if (currencySection && currencySection.parentElement) {
      currencySection.insertAdjacentElement("afterend", host);
    } else {
      const dash = document.getElementById("customer-dashboard");
      if (dash) dash.appendChild(host);
    }
  }

  host.innerHTML = `
    <div class="rounded-3xl bg-white border border-slate-200 p-4 sm:p-5 shadow-2xs space-y-3.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 class="text-sm sm:text-base font-black text-slate-900">⚡ تحويل سريع متبادل بين عملتين</h4>
          <p class="text-[11px] font-bold text-slate-500">اكتب المبلغ في أي خانة وسيظهر التحويل تلقائياً في الخانة الأخرى (يشمل البات التايلندي THB والشيكل والعملات الرئيسية)</p>
        </div>
        <span id="nt-direct-rate-info" class="px-3 py-1 rounded-full bg-brand-50 text-brand-900 border border-brand-200 text-xs font-black" dir="ltr">1 USD ≈ ${ilsRate.toFixed(4)} ILS</span>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div class="rounded-2xl border border-slate-200 bg-slate-50 p-3 flex items-center justify-between gap-2">
          <select id="nt-direct-from-select" onchange="ntOnDirectFromChange()" class="bg-transparent text-xs sm:text-sm font-black text-slate-900 focus:outline-none cursor-pointer">
            ${CURRENCY_CATALOG.map((c) => `<option value="${c.code}" ${c.code === "ILS" ? "selected" : ""}>${c.labelAr} (${c.code})</option>`).join("")}
          </select>
          <span class="h-6 w-px bg-slate-300"></span>
          <input
            id="nt-direct-from-amount"
            type="number"
            step="any"
            value="100"
            oninput="ntConvertFromLeft(this.value)"
            class="w-28 sm:w-32 text-left bg-transparent text-sm sm:text-base font-black text-slate-950 focus:outline-none"
            dir="ltr"
          />
        </div>

        <div class="rounded-2xl border border-slate-200 bg-slate-50 p-3 flex items-center justify-between gap-2">
          <select id="nt-direct-to-select" onchange="ntOnDirectToChange()" class="bg-transparent text-xs sm:text-sm font-black text-slate-900 focus:outline-none cursor-pointer">
            ${CURRENCY_CATALOG.map((c) => `<option value="${c.code}" ${c.code === destCode ? "selected" : ""}>${c.labelAr} (${c.code})</option>`).join("")}
          </select>
          <span class="h-6 w-px bg-slate-300"></span>
          <input
            id="nt-direct-to-amount"
            type="number"
            step="any"
            oninput="ntConvertFromRight(this.value)"
            class="w-28 sm:w-32 text-left bg-transparent text-sm sm:text-base font-black text-brand-900 focus:outline-none"
            dir="ltr"
          />
        </div>
      </div>
    </div>

    <div class="rounded-3xl bg-gradient-to-br from-slate-900 via-brand-950 to-slate-900 text-white p-4 sm:p-5 shadow-sm border border-amber-400/30 space-y-3.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span class="inline-block px-2.5 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[11px] font-black mb-1">💡 تقدير تقريبي للمصروف اليومي</span>
          <h4 class="text-sm sm:text-base font-black text-white">مصروف الطعام والتاكسي لـ (${paxCount} ${paxCount === 1 ? "شخص" : paxCount === 2 ? "شخصين" : "أشخاص"}) في ${escapeHtml(destCity || "الوجهة")}</h4>
        </div>
        <span class="px-3 py-1 rounded-xl bg-white/10 text-amber-200 text-xs font-black">بدون تسوق</span>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div class="rounded-2xl bg-white/10 border border-white/15 p-3">
          <span class="block text-[11px] text-slate-200 font-bold">المتوسط اليومي لـ ${paxCount} ${paxCount === 1 ? "شخص" : "أشخاص"} (بالدولار)</span>
          <span class="text-base sm:text-lg font-black text-amber-300" dir="ltr">~$${groupDailyUsd} / يوم</span>
          <span class="block text-[11px] text-slate-300 mt-0.5">حوالي $${personDailyUsd} للشخص الواحد يومياً</span>
        </div>

        <div class="rounded-2xl bg-white/10 border border-white/15 p-3">
          <span class="block text-[11px] text-slate-200 font-bold">بعملة الوجهة (${escapeHtml(destMeta.labelAr)} ${destCode})</span>
          <span class="text-base sm:text-lg font-black text-emerald-300" dir="ltr">~${groupDailyLocal.toLocaleString("en-US")} ${destCode} / يوم</span>
          <span class="block text-[11px] text-slate-300 mt-0.5">طعام: ~$${groupFoodDailyUsd} • تاكسي: ~$${groupTaxiDailyUsd}</span>
        </div>

        <div class="rounded-2xl bg-white/10 border border-white/15 p-3">
          <span class="block text-[11px] text-slate-200 font-bold">المقابل التقريبي بالشيكل (ILS)</span>
          <span class="text-base sm:text-lg font-black text-sky-300" dir="ltr">~${groupDailyIls.toLocaleString("en-US")} ₪ / يوم</span>
          <span class="block text-[11px] text-slate-300 mt-0.5">يتغير حسب مستوى المطاعم والتنقل</span>
        </div>
      </div>

      <p class="text-[11px] sm:text-xs text-amber-100/95 bg-amber-400/10 border border-amber-300/25 rounded-2xl px-3.5 py-2.5 leading-relaxed">
        ⚠️ <strong>تنويه للزبون:</strong> هذا الحساب <strong>تقريبي واسترشادي فقط</strong> لوجبات الطعام اليومية والتنقل بالتاكسي لعدد (${paxCount}) مسافرين في الحجز ولا يشمل التسوق أو الجولات أو الفنادق، وقد يختلف المصروف الفعلي حسب اختيار المطاعم والمسافات.
      </p>
    </div>
  `;

  ensureCurrencySelectHasAllCurrencies();
  const directFromSel = document.getElementById("nt-direct-from-select");
  const directToSel = document.getElementById("nt-direct-to-select");
  if (directFromSel) directFromSel.value = "ILS";
  if (directToSel && Array.from(directToSel.options).some((o) => o.value === destCode)) {
    directToSel.value = destCode;
  }
  ntSyncDirectRate("ILS", destCode).then(() => {
    const leftVal = document.getElementById("nt-direct-from-amount")?.value || "100";
    ntConvertFromLeft(leftVal);
  });
}

window.addEventListener("DOMContentLoaded", () => {
  setTimeout(() => {
    ensureCurrencySelectHasAllCurrencies();
    ntEnsureExpenseEstimatorCard(lastKnownDestinationCity || "تايلاند", activeCustomerBooking);
  }, 150);
});

// =======================================================================
// جلب المطاعم العربية أولاً ثم الحلال مع استبعاد المغلقة نهائياً وتدقيق التصنيف ومنع الأسماء الوهمية
// =======================================================================
const HALAL_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const halalPlacesCache = new Map();
const ntRestaurantViewState = new Map(); // cityKey -> { allItems, visibleCount, city }

const NT_ARABIC_CUISINE_KEYWORDS = [
  "arabic", "arab", "middle eastern", "lebanese", "syrian", "palestinian",
  "jordanian", "egyptian", "yemeni", "moroccan", "iraqi", "tunisian", "libyan",
  "levantine", "shawarma", "falafel", "kebab", "hummus", "mandi", "mashawi",
  "عربي", "عربية", "شامي", "شامية", "لبناني", "لبنانية", "سوري", "سورية",
  "فلسطيني", "فلسطينية", "مصري", "مصرية", "يمني", "يمنية", "مغربي", "مغربية", "عراقي", "عراقية",
  "شاورما", "فلافل", "مشاوي", "مندي", "حمص", "كباب", "مناقيش", "كنافة"
];

const NT_NON_ARABIC_CUISINE_KEYWORDS = [
  "indian", "india", "tandoori", "biryani", "masala", "curry", "pakistani",
  "thai", "thailand", "pad thai", "tom yum",
  "chinese", "china", "dim sum", "noodle", "sushi", "japanese", "korean", "ramen",
  "italian", "pizza", "pasta", "french", "mexican", "taco", "burrito", "burger",
  "american", "steakhouse", "seafood", "greek", "persian", "iranian", "afghan",
  "turkish", "doner", "döner",
  "هندي", "هندية", "برياني", "تندوري", "تايلندي", "تايلندية", "صيني", "صينية",
  "ياباني", "كوري", "إيطالي", "ايطالي", "بيتزا", "باستا", "فرنسي", "مكسيكي",
  "برجر", "إيراني", "ايراني", "أفغاني", "تركي", "تركية", "دونر"
];

const NT_PERMANENTLY_CLOSED_PATTERNS = [
  /permanently\s*closed/i,
  /closed\s*permanently/i,
  /out\s*of\s*business/i,
  /no\s*longer\s*(open|operating|in\s*business)/i,
  /defunct/i,
  /ceased\s*operations/i,
  /مغلق\s*(نهائياً|نهائيا|للأبد|للابد|بشكل\s*دائم)/i,
  /مسكر\s*(نهائياً|نهائيا|للأبد|للابد|بشكل\s*دائم)/i,
  /متوقف\s*(نهائياً|نهائيا|عن\s*العمل)/i,
  /تم\s*(إغلاقه|اغلاقه|إغلاق\s*المطعم|اغلاق\s*المطعم)\s*(نهائياً|نهائيا)?/i,
  /\(closed\)/i,
  /\[closed\]/i
];

function ntIsRestaurantPermanentlyClosed(item) {
  if (!item || typeof item !== "object") return true;

  if (item.closed === true || item.isClosed === true || item.permanentlyClosed === true || item.is_closed === true) {
    return true;
  }

  const statusFields = [
    item.status,
    item.businessStatus,
    item.business_status,
    item.hours?.status,
    item.openStatus,
    item.open_status,
    item.state,
    item.availability
  ];
  for (const st of statusFields) {
    const s = String(st || "").trim().toLowerCase();
    if (!s) continue;
    if (
      s.includes("permanently_closed") ||
      s.includes("permanently closed") ||
      s.includes("closed_permanently") ||
      s === "closed" ||
      s.includes("out of business") ||
      s.includes("defunct") ||
      s.includes("مغلق نهائ") ||
      s.includes("مسكر نهائ")
    ) {
      return true;
    }
  }

  const textBlob = [
    item.name,
    item.title,
    item.cuisine,
    item.category,
    item.description,
    item.notes,
    item.address,
    item.location?.formatted_address,
    Array.isArray(item.categories)
      ? item.categories.map((c) => (typeof c === "string" ? c : c?.name || "")).join(" ")
      : ""
  ]
    .filter(Boolean)
    .join(" ");

  return NT_PERMANENTLY_CLOSED_PATTERNS.some((rx) => rx.test(textBlob));
}

function ntGetRestaurantCombinedText(item) {
  const name = String(item?.name || item?.title || "").toLowerCase();
  const cats = Array.isArray(item?.categories)
    ? item.categories.map((c) => (typeof c === "string" ? c : c?.name || "")).join(" ").toLowerCase()
    : `${item?.cuisine || ""} ${item?.category || ""}`.toLowerCase();
  const address = String(item?.address || item?.location?.formatted_address || "").toLowerCase();
  return { name, cats, address, full: `${name} ${cats} ${address}` };
}

function ntHasNonArabicCuisineConflict(item) {
  const { name, cats } = ntGetRestaurantCombinedText(item);
  const hasExplicitArabicIdentity = NT_ARABIC_CUISINE_KEYWORDS.some((kw) => name.includes(kw) || cats.includes(kw));
  const hasNonArabic = NT_NON_ARABIC_CUISINE_KEYWORDS.some((kw) => name.includes(kw) || cats.includes(kw));
  return hasNonArabic && !hasExplicitArabicIdentity;
}

// صرامة كاملة: يُعتبر المطعم عربياً فقط إذا كان اسمه أو مطبخه/تصنيفه يدل بوضوح على مطبخ عربي ولا يحمل تعارض مطبخ غير عربي
function ntIsStrictArabicRestaurant(item) {
  if (!item || ntHasNonArabicCuisineConflict(item)) return false;
  const { name, cats } = ntGetRestaurantCombinedText(item);
  return NT_ARABIC_CUISINE_KEYWORDS.some((kw) => name.includes(kw) || cats.includes(kw));
}

function ntScoreArabicRestaurant(item) {
  if (!ntIsStrictArabicRestaurant(item)) return -100;
  const { name, cats } = ntGetRestaurantCombinedText(item);
  let score = 0;
  for (const kw of NT_ARABIC_CUISINE_KEYWORDS) {
    if (name.includes(kw)) score += 6;
    if (cats.includes(kw)) score += 4;
  }
  return score;
}

function ntIsGenericOrPlaceholderName(name, city = "") {
  const clean = String(name || "").trim();
  if (!clean) return true;
  if (/^(مطعم\s+(الياسمين|البركة|السلام|الخير|الشرق|الواحة|الأناضول|الخليج)|بيت\s+(الشام|الأمانة)|مطبخ\s+(الواحة|الشرق|السلام)|سفرة\s+(العرب|الشرق|الخليج)|ركن\s+الضيافة|واحة\s+(الحلال|النكهات))(\s+(العربي|العربية|الحلال|للمأكولات العربية))?(\s*[—-]\s*.*)?$/i.test(clean)) {
    return true;
  }
  const c = String(city || "").trim();
  if (c && new RegExp(`^(مطعم|مطبخ|بيت|سفرة|ركن)\s+.*\s+[—-]\s*${c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i").test(clean)) {
    return true;
  }
  return false;
}

function ntSanitizeCuisineLabel(rawCuisine, item, isStrictArabic) {
  const txt = String(rawCuisine || "").trim();
  const lower = txt.toLowerCase();

  if (!isStrictArabic) {
    if (lower.includes("indian") || lower.includes("هندي")) return "مأكولات هندية حلال";
    if (lower.includes("thai") || lower.includes("تايلندي")) return "مأكولات تايلندية حلال";
    if (lower.includes("chinese") || lower.includes("صيني")) return "مأكولات صينية حلال";
    if (lower.includes("italian") || lower.includes("إيطالي") || lower.includes("ايطالي")) return "مأكولات إيطالية حلال";
    if (lower.includes("turkish") || lower.includes("تركي")) return "مأكولات تركية حلال";
    if (lower.includes("burger") || lower.includes("برجر")) return "برجر ومأكولات حلال";
    if (txt && !/عربي|عربية|arabic/i.test(txt)) return txt;
    return "مأكولات حلال";
  }

  return txt || "مأكولات عربية";
}

function ntRestaurantDedupKey(item, fallbackCity = "") {
  const name = String(item?.name || "").trim().toLowerCase().replace(/\s+/g, " ");
  const addr = String(item?.address || item?.location?.formatted_address || fallbackCity || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
  return `${name}__${addr}`;
}

function normalizeFoursquareRating(rawRating) {
  if (typeof rawRating === "number" && Number.isFinite(rawRating)) {
    const outOfFive = rawRating > 5 ? (rawRating / 2).toFixed(1) : rawRating.toFixed(1);
    return `${outOfFive} ★`;
  }
  if (typeof rawRating === "string" && rawRating.trim()) {
    return rawRating.trim().includes("★") ? rawRating.trim() : `${rawRating.trim()} ★`;
  }
  return "4.7 ★";
}

function ntFormatRestaurantItems(rawList, city, requestedMode = "halal") {
  const out = [];
  for (const item of rawList || []) {
    if (ntIsRestaurantPermanentlyClosed(item)) continue;

    const rawName = String(item?.name || item?.title || "").trim();
    if (!rawName || ntIsGenericOrPlaceholderName(rawName, city)) continue;

    const isNonArabicConflict = ntHasNonArabicCuisineConflict(item);
    // في وضع المطاعم العربية نستبعد أي تعارض غير عربي ونشترط هوية عربية حقيقية وصارمة
    if (requestedMode === "arabic" && isNonArabicConflict) continue;

    const strictArabic = ntIsStrictArabicRestaurant({
      ...item,
      name: rawName
    });

    if (requestedMode === "arabic" && !strictArabic) continue;

    const rawCat =
      item.cuisine ||
      item.category ||
      (Array.isArray(item.categories) && item.categories[0]?.name) ||
      item.location?.neighborhood ||
      item.location?.locality ||
      "";

    const cuisine = ntSanitizeCuisineLabel(rawCat, { ...item, name: rawName }, strictArabic);
    const rating = normalizeFoursquareRating(item.rating);
    const address = String(item.address || item.location?.formatted_address || city || "").trim();
    const fallbackMapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${rawName} ${address} ${city}`)}`;
    const mapUrl = typeof item.mapUrl === "string" && /^https?:\/\//i.test(item.mapUrl)
      ? item.mapUrl
      : fallbackMapUrl;

    out.push({
      name: rawName,
      rating,
      cuisine,
      address,
      sourceType: strictArabic ? "arabic" : "halal",
      mapUrl
    });
  }
  return out;
}

async function ntQueryRestaurantsEndpoint(city, queryText, limit = 15, mode = "halal") {
  const res = await fetch(
    `/api/halal-restaurants?city=${encodeURIComponent(city)}&query=${encodeURIComponent(queryText)}&mode=${encodeURIComponent(mode)}&limit=${limit}`
  );
  if (!res.ok) return [];
  const payload = await res.json().catch(() => null);
  const rawArr = Array.isArray(payload?.restaurants)
    ? payload.restaurants
    : Array.isArray(payload?.results)
    ? payload.results
    : [];
  return rawArr.filter((item) => !ntIsRestaurantPermanentlyClosed(item));
}

async function ntFetchVerifiedRestaurantsViaGeminiSearch(city, mode = "arabic") {
  if (typeof callGeminiApi !== "function") return [];
  const isArabicMode = mode === "arabic";
  const prompt = isArabicMode
    ? `ابحث بدقة عبر بحث Google عن مطاعم عربية حقيقية ومفتوحة حالياً (ليست مغلقة نهائياً ولا مطاعم هندية أو تايلندية أو صينية أو تركية أو برجر أو إيطالية) في مدينة "${city}".
اشترط أن يكون لكل مطعم هوية عربية صريحة (شامي، لبناني، سوري، فلسطيني، مصري، يمني، مغربي، عراقي، أو مأكولات عربية أصيلة).
أرجع JSON فقط بالشكل التالي:
{
  "restaurants": [
    {
      "name": "الاسم الحقيقي للمطعم العربي المفتوح في ${city}",
      "rating": "4.7 ★",
      "cuisine": "مأكولات عربية أو شامي أو لبناني أو مشاوي عربية",
      "address": "الحي أو الشارع داخل ${city}",
      "status": "open"
    }
  ]
}
ممنوع إدراج أي مطعم مغلق نهائياً أو أي مطعم هندي/آسيوي/تركي/إيطالي/برجر تحت مسمى مطعم عربي.`
    : `ابحث بدقة عبر بحث Google عن مطاعم حلال حقيقية ومفتوحة حالياً (ليست مغلقة نهائياً) في مدينة "${city}".
أرجع JSON فقط بالشكل التالي:
{
  "restaurants": [
    {
      "name": "الاسم الحقيقي للمطعم الحلال المفتوح في ${city}",
      "rating": "4.6 ★",
      "cuisine": "نوع المطبخ الفعلي مثل مأكولات حلال أو مشاوي أو هندي حلال",
      "address": "الحي أو الشارع داخل ${city}",
      "status": "open"
    }
  ]
}
ممنوع إدراج أي مطعم مغلق نهائياً.`;

  try {
    const result = await callGeminiApi({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      tools: [{ google_search: {} }],
      generationConfig: { responseMimeType: "application/json" }
    });
    const parsed = parseJsonLoose(extractGeminiText(result));
    const list = Array.isArray(parsed?.restaurants) ? parsed.restaurants : [];
    return ntFormatRestaurantItems(list, city, isArabicMode ? "arabic" : "halal");
  } catch (_) {
    return [];
  }
}

async function fetchHalalRestaurantsFromFoursquare(city) {
  const cleanCity = String(city || "").trim();
  if (!cleanCity) return [];

  const cacheKey = `nt_verified_restaurants_v5_${cleanCity.toLowerCase()}`;
  const cached = halalPlacesCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < HALAL_CACHE_TTL_MS && Array.isArray(cached.items)) {
    return cached.items;
  }

  const seenKeys = new Set();
  const arabicList = [];
  const halalList = [];

  const pushUnique = (targetArr, list) => {
    for (const r of list || []) {
      if (!r || !r.name || ntIsGenericOrPlaceholderName(r.name, cleanCity) || ntIsRestaurantPermanentlyClosed(r)) {
        continue;
      }
      const key = ntRestaurantDedupKey(r, cleanCity);
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        targetArr.push(r);
      }
    }
  };

  try {
    // 1) الأولوية الأولى القصوى: المطاعم العربية الصارمة والمفتوحة فقط
    const arabicRaw = await ntQueryRestaurantsEndpoint(cleanCity, "arabic restaurant", 15, "arabic");
    const rankedArabicRaw = [...arabicRaw]
      .filter((item) => !ntIsRestaurantPermanentlyClosed(item) && ntIsStrictArabicRestaurant(item))
      .map((item, idx) => ({ item, idx, score: ntScoreArabicRestaurant(item) }))
      .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.idx - b.idx))
      .map((entry) => entry.item);

    pushUnique(arabicList, ntFormatRestaurantItems(rankedArabicRaw, cleanCity, "arabic"));

    if (arabicList.length < 5) {
      const geminiArabic = await ntFetchVerifiedRestaurantsViaGeminiSearch(cleanCity, "arabic");
      pushUnique(arabicList, geminiArabic);
    }

    // 2) الأولوية الثانية: المطاعم الحلال المفتوحة بعد المطاعم العربية
    const halalRaw = await ntQueryRestaurantsEndpoint(cleanCity, "halal restaurant", 15, "halal");
    pushUnique(halalList, ntFormatRestaurantItems(halalRaw, cleanCity, "halal"));

    if (arabicList.length + halalList.length < 5) {
      const geminiHalal = await ntFetchVerifiedRestaurantsViaGeminiSearch(cleanCity, "halal");
      pushUnique(halalList, geminiHalal);
    }

    const mergedOrdered = [...arabicList, ...halalList];
    if (mergedOrdered.length > 0) {
      halalPlacesCache.set(cacheKey, { items: mergedOrdered, ts: Date.now() });
    }
    return mergedOrdered;
  } catch (err) {
    console.warn("Restaurants fetch error:", err);
    return [];
  }
}

function ntRenderRestaurantCardHtml(r, idx) {
  const safeName = escapeHtml(r.name || "");
  const safeCuisine = escapeHtml(r.cuisine || "");
  const safeAddress = escapeHtml(r.address || "");
  const isArabic = r.sourceType === "arabic" && ntIsStrictArabicRestaurant(r);
  const tagBadge = isArabic
    ? `<span class="px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-900 text-[10px] font-black">مطعم عربي</span>`
    : `<span class="px-2 py-0.5 rounded-lg bg-teal-100 text-teal-900 text-[10px] font-black">✅ مطعم حلال</span>`;

  const mapHref = r.mapUrl && /^https?:\/\//i.test(r.mapUrl)
    ? r.mapUrl
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${r.name || ""} ${r.address || r.cuisine || ""}`)}`;

  return `
    <div class="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-start gap-3">
        <span class="w-7 h-7 rounded-xl ${isArabic ? "bg-emerald-600" : "bg-teal-700"} text-white text-xs font-black flex items-center justify-center shrink-0 mt-0.5">${idx + 1}</span>
        <div>
          <div class="flex items-center gap-2 flex-wrap">
            <h4 class="text-sm font-black text-slate-900">${safeName}</h4>
            ${tagBadge}
          </div>
          <p class="text-xs text-slate-500 font-bold mt-0.5">${safeCuisine}</p>
          ${safeAddress ? `<p class="text-[11px] text-slate-600 font-semibold mt-0.5">📍 ${safeAddress}</p>` : ""}
        </div>
      </div>
      <div class="flex items-center gap-2 shrink-0">
        <span class="px-2.5 py-1 rounded-xl bg-amber-100 text-amber-900 text-xs font-black">${escapeHtml(r.rating || "★")}</span>
        <a
          href="${escapeHtml(mapHref)}"
          target="_blank"
          rel="noopener noreferrer"
          class="px-3 py-1 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-xs font-black transition inline-flex items-center gap-1"
        >
          🗺️ الموقع
        </a>
      </div>
    </div>
  `;
}

function ntEnsureLoadMoreRestaurantsButton(halalGrid) {
  if (!halalGrid || !halalGrid.parentElement) return null;
  let wrap = document.getElementById("nt-load-more-restaurants-wrap");
  if (!wrap) {
    wrap = document.createElement("div");
    wrap.id = "nt-load-more-restaurants-wrap";
    wrap.className = "mt-3 flex flex-col items-center justify-center gap-1.5";
    wrap.innerHTML = `
      <button
        id="nt-load-more-restaurants-btn"
        type="button"
        onclick="ntLoadMoreRestaurants()"
        class="px-4 py-2 rounded-2xl bg-slate-900 hover:bg-slate-800 text-amber-300 border border-amber-400/40 text-xs font-black shadow-xs transition active:scale-95 cursor-pointer"
      >
        ➕ عرض 5 مطاعم إضافية
      </button>
      <span id="nt-restaurants-status-note" class="text-[11px] font-bold text-slate-500"></span>
    `;
    halalGrid.insertAdjacentElement("afterend", wrap);
  }
  return wrap;
}

function ntRenderRestaurantsWithPagination(city, fullList, resetCount = false) {
  const halalGrid = document.getElementById("halal-5-grid");
  if (!halalGrid) return;

  const cityKey = String(city || "default").trim().toLowerCase();
  const prevState = ntRestaurantViewState.get(cityKey);

  const sanitizedIncoming = Array.isArray(fullList)
    ? fullList.filter((r) => !ntIsRestaurantPermanentlyClosed(r) && !ntIsGenericOrPlaceholderName(r?.name, city))
    : [];

  const allItems = sanitizedIncoming.length
    ? sanitizedIncoming
    : (prevState?.allItems?.length ? prevState.allItems : []);

  if (!allItems.length) {
    ntRestaurantViewState.set(cityKey, { allItems: [], visibleCount: 0, city });
    window._ntCurrentRestaurantsCityKey = cityKey;
    halalGrid.innerHTML = `
      <div class="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-center text-xs font-bold text-slate-600">
        لم يتم العثور على مطاعم مفتوحة موثقة حالياً في ${escapeHtml(city || "هذه الوجهة")}.
      </div>
    `;
    const wrap = ntEnsureLoadMoreRestaurantsButton(halalGrid);
    if (wrap) wrap.classList.add("hidden");
    return;
  }

  const visibleCount = resetCount
    ? Math.min(5, allItems.length)
    : Math.min(allItems.length, Math.max(5, prevState?.visibleCount || 5));

  ntRestaurantViewState.set(cityKey, { allItems, visibleCount, city });
  window._ntCurrentRestaurantsCityKey = cityKey;

  const shownItems = allItems.slice(0, visibleCount);
  halalGrid.innerHTML = shownItems.map((r, idx) => ntRenderRestaurantCardHtml(r, idx)).join("");

  const wrap = ntEnsureLoadMoreRestaurantsButton(halalGrid);
  const btn = document.getElementById("nt-load-more-restaurants-btn");
  const note = document.getElementById("nt-restaurants-status-note");

  const arabicCount = allItems.filter((x) => x.sourceType === "arabic" && ntIsStrictArabicRestaurant(x)).length;
  const shownHasHalal = shownItems.some((x) => x.sourceType !== "arabic" || !ntIsStrictArabicRestaurant(x));

  if (note) {
    note.textContent = shownHasHalal
      ? `يعرض ${shownItems.length} من ${allItems.length} (الأولوية للمطاعم العربية ثم المطاعم الحلال المفتوحة)`
      : `يعرض ${shownItems.length} من ${allItems.length} (المطاعم العربية المفتوحة: ${arabicCount})`;
  }

  if (btn && wrap) {
    wrap.classList.remove("hidden");
    if (visibleCount < allItems.length) {
      const remaining = allItems.length - visibleCount;
      const nextBatch = Math.min(5, remaining);
      btn.disabled = false;
      btn.textContent = `➕ عرض ${nextBatch} مطاعم إضافية`;
    } else {
      btn.disabled = true;
      btn.textContent = "تم عرض جميع المطاعم المتاحة";
    }
  }
}

function ntLoadMoreRestaurants() {
  const cityKey = window._ntCurrentRestaurantsCityKey;
  if (!cityKey) return;
  const state = ntRestaurantViewState.get(cityKey);
  if (!state || !Array.isArray(state.allItems)) return;

  if (state.visibleCount >= state.allItems.length) {
    showToast("تم عرض جميع المطاعم المتاحة");
    return;
  }

  const nextCount = Math.min(state.allItems.length, state.visibleCount + 5);
  state.visibleCount = nextCount;
  ntRestaurantViewState.set(cityKey, state);
  ntRenderRestaurantsWithPagination(state.city, state.allItems, false);
  showToast("تم عرض 5 مطاعم إضافية");
}

async function fetchDestinationIntelligence(city) {
  const cleanCity = String(city || "").trim();
  if (!cleanCity) return;

  const dots = document.getElementById("dest-loading-dots");
  if (dots) dots.classList.remove("hidden");

  if (document.getElementById("weather-city-label")) {
    document.getElementById("weather-city-label").textContent = cleanCity;
  }

  // جلب الطقس الحقيقي مباشرة من /api/weather (Open-Meteo + كاش ساعتين)
  const liveWeather = await fetchWeatherFromApi(cleanCity);

  // جلب أفضل 5 مطاعم حلال من Foursquare وعرضها فوراً كأولوية
  const fsqHalal = await fetchHalalRestaurantsFromFoursquare(cleanCity);
  if (fsqHalal && fsqHalal.length) {
    renderDestinationSections(cleanCity, { halalRestaurants5: fsqHalal });
  }

  // ضبط عملة الوجهة تلقائياً وجلب سعر الصرف مجاناً عبر Frankfurter
  lastKnownDestinationCity = cleanCity;
  ensureCurrencySelectHasAllCurrencies();
  ntEnsureExpenseEstimatorCard(cleanCity, activeCustomerBooking);
  const suggestedCurrency = detectDestinationCurrencyCode(cleanCity);
  fetchAndConvertCurrency(suggestedCurrency);

  const cacheKey = DEST_CACHE_PREFIX + cleanCity.toLowerCase();
  try {
    const cached = localStorage.getItem(cacheKey);
    if (cached) {
      const parsedCache = JSON.parse(cached);
      if (parsedCache && parsedCache.data) {
        renderDestinationSections(cleanCity, {
          ...parsedCache.data,
          ...(liveWeather ? { weather5Days: liveWeather } : {})
        });
      }
    }
  } catch (_) {}

  const todayStr = getTodayFormatted();
  const prompt = `ابحث عن معلومات دقيقة ومحدثة لمدينة "${cleanCity}" بدءاً من تاريخ اليوم (${todayStr}) وأرجع JSON فقط بالشكل التالي:
{
  "attractions4": [
    { "name": "اسم المنطقة السياحية", "desc": "وصف مختصر مفيد بالعربية" }
  ],
  "halalRestaurants5": [
    { "name": "اسم المطعم المفتوح فعلياً", "rating": "التقييم مثل 4.7 ★", "cuisine": "نوع المطبخ الحقيقي دون خلط مطبخ هندي/آسيوي بمطعم عربي", "status": "open" }
  ],
  "power": {
    "voltage": "الجهد والتردد مثل 230V / 50Hz",
    "plugType": "نوع القابس مثل Type C / F أو Type G أو Type A / B",
    "category": "EU أو UK أو US",
    "notes": "ملاحظة مختصرة عن الفيش والفيوز في ${cleanCity}"
  }
}
تأكد أن attractions4 تحتوي 4 مناطق، و halalRestaurants5 تحتوي 5 مطاعم.`;

  try {
    const payload = {
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      tools: [{ google_search: {} }],
      generationConfig: {
        responseMimeType: "application/json"
      }
    };
    const result = await callGeminiApi(payload);
    const rawText = extractGeminiText(result);
    const parsed = parseJsonLoose(rawText);

    if (parsed) {
      const mergedData = {
        ...parsed,
        ...(liveWeather ? { weather5Days: liveWeather } : {}),
        ...(fsqHalal && fsqHalal.length ? { halalRestaurants5: fsqHalal } : {})
      };
      renderDestinationSections(cleanCity, mergedData);
      try {
        localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), data: mergedData }));
      } catch (_) {}
    }
  } catch (_) {
    renderFallbackDestinationSections(cleanCity);
    if (liveWeather || (fsqHalal && fsqHalal.length)) {
      renderDestinationSections(cleanCity, {
        ...(liveWeather ? { weather5Days: liveWeather } : {}),
        ...(fsqHalal && fsqHalal.length ? { halalRestaurants5: fsqHalal } : {})
      });
    }
  } finally {
    if (dots) dots.classList.add("hidden");
  }
}

function renderFallbackDestinationSections(city) {
  renderDestinationSections(city, {
    weather5Days: [
      { day: "اليوم 1", temp: "17°C", condition: "غائم جزئياً", icon: "⛅" },
      { day: "اليوم 2", temp: "18°C", condition: "مشمس لطيف", icon: "☀️" },
      { day: "اليوم 3", temp: "16°C", condition: "زخات خفيفة", icon: "🌧️" },
      { day: "اليوم 4", temp: "19°C", condition: "صافٍ", icon: "☀️" },
      { day: "اليوم 5", temp: "18°C", condition: "معتدل", icon: "⛅" }
    ],
    attractions4: [
      { name: `كورنيش وواجهة ${city} البحرية`, desc: "ممشى رائع للتنزه والاستمتاع بالإطلالات." },
      { name: `البلدة القديمة والأسواق في ${city}`, desc: "تجربة ثقافية وتسوق محلي مميز." },
      { name: `المرتفعات والإطلالات البانورامية`, desc: "أفضل نقطة لمشاهدة المدينة من الأعلى." },
      { name: `الحدائق والمتنزهات العامة`, desc: "مكان مثالي للعائلات والاسترخاء." }
    ],
    halalRestaurants5: [],
    power: {
      voltage: "230V / 50Hz",
      plugType: "Type C / F",
      category: "EU",
      notes: "يُنصح باصطحاب محول سفر عالمي للأجهزة ذات القوابس المختلفة."
    }
  });
}

function getPlugSvgIllustration(category) {
  const cat = String(category || "EU").toUpperCase();
  if (cat === "UK") {
    return `
      <div class="grid grid-cols-2 gap-4">
        <div class="bg-slate-50 border border-slate-200 rounded-2xl p-3 text-center space-y-2">
          <svg viewBox="0 0 120 100" class="w-24 h-20 mx-auto">
            <rect x="20" y="10" width="80" height="80" rx="14" fill="#f1f5f9" stroke="#334155" stroke-width="3"/>
            <rect x="55" y="22" width="10" height="18" rx="2" fill="#0f172a"/>
            <rect x="34" y="54" width="16" height="8" rx="2" fill="#0f172a"/>
            <rect x="70" y="54" width="16" height="8" rx="2" fill="#0f172a"/>
          </svg>
          <p class="text-[11px] font-black text-slate-700">الفيش الجداري (Type G)</p>
        </div>
        <div class="bg-slate-50 border border-slate-200 rounded-2xl p-3 text-center space-y-2">
          <svg viewBox="0 0 120 100" class="w-24 h-20 mx-auto">
            <path d="M25 25 L95 25 L82 85 L38 85 Z" fill="#e2e8f0" stroke="#0f766e" stroke-width="3"/>
            <rect x="56" y="12" width="8" height="14" rx="2" fill="#0f766e"/>
            <rect x="36" y="42" width="14" height="7" rx="2" fill="#0f766e"/>
            <rect x="70" y="42" width="14" height="7" rx="2" fill="#0f766e"/>
            <rect x="46" y="60" width="28" height="10" rx="3" fill="#f59e0b"/>
          </svg>
          <p class="text-[11px] font-black text-slate-700">القابس والفيوز الداخلي</p>
        </div>
      </div>
    `;
  }

  if (cat === "US") {
    return `
      <div class="grid grid-cols-2 gap-4">
        <div class="bg-slate-50 border border-slate-200 rounded-2xl p-3 text-center space-y-2">
          <svg viewBox="0 0 120 100" class="w-24 h-20 mx-auto">
            <rect x="22" y="12" width="76" height="76" rx="14" fill="#f1f5f9" stroke="#334155" stroke-width="3"/>
            <rect x="42" y="30" width="6" height="22" rx="2" fill="#0f172a"/>
            <rect x="72" y="30" width="6" height="22" rx="2" fill="#0f172a"/>
            <circle cx="60" cy="66" r="6" fill="#0f172a"/>
          </svg>
          <p class="text-[11px] font-black text-slate-700">الفيش الجداري (Type A/B)</p>
        </div>
        <div class="bg-slate-50 border border-slate-200 rounded-2xl p-3 text-center space-y-2">
          <svg viewBox="0 0 120 100" class="w-24 h-20 mx-auto">
            <rect x="30" y="34" width="60" height="44" rx="10" fill="#e2e8f0" stroke="#0f766e" stroke-width="3"/>
            <rect x="42" y="14" width="6" height="20" rx="2" fill="#0f766e"/>
            <rect x="72" y="14" width="6" height="20" rx="2" fill="#0f766e"/>
            <rect x="44" y="50" width="32" height="10" rx="3" fill="#f59e0b"/>
          </svg>
          <p class="text-[11px] font-black text-slate-700">رأس القابس والفيوز</p>
        </div>
      </div>
    `;
  }

  return `
    <div class="grid grid-cols-2 gap-4">
      <div class="bg-slate-50 border border-slate-200 rounded-2xl p-3 text-center space-y-2">
        <svg viewBox="0 0 120 100" class="w-24 h-20 mx-auto">
          <circle cx="60" cy="50" r="36" fill="#f1f5f9" stroke="#334155" stroke-width="3"/>
          <circle cx="46" cy="50" r="6" fill="#0f172a"/>
          <circle cx="74" cy="50" r="6" fill="#0f172a"/>
          <line x1="60" y1="16" x2="60" y2="24" stroke="#0f766e" stroke-width="3"/>
          <line x1="60" y1="76" x2="60" y2="84" stroke="#0f766e" stroke-width="3"/>
        </svg>
        <p class="text-[11px] font-black text-slate-700">الفيش الجداري (Type C/F)</p>
      </div>
      <div class="bg-slate-50 border border-slate-200 rounded-2xl p-3 text-center space-y-2">
        <svg viewBox="0 0 120 100" class="w-24 h-20 mx-auto">
          <circle cx="52" cy="54" r="26" fill="#e2e8f0" stroke="#0f766e" stroke-width="3"/>
          <rect x="76" y="42" width="24" height="6" rx="3" fill="#0f172a"/>
          <rect x="76" y="58" width="24" height="6" rx="3" fill="#0f172a"/>
          <rect x="38" y="49" width="28" height="10" rx="3" fill="#f59e0b"/>
        </svg>
        <p class="text-[11px] font-black text-slate-700">رأس القابس والفيوز</p>
      </div>
    </div>
  `;
}

function renderDestinationSections(city, data) {
  const weatherGrid = document.getElementById("weather-5days-grid");
  const days = Array.isArray(data.weather5Days) ? data.weather5Days.slice(0, 5) : [];
  if (weatherGrid && days.length) {
    weatherGrid.innerHTML = days
      .map(
        (d) => `
        <div class="rounded-2xl bg-slate-50 border border-slate-200 p-3.5 text-center space-y-1.5">
          <p class="text-xs font-extrabold text-slate-600">${escapeHtml(d.day || "")}</p>
          <div class="text-2xl">${escapeHtml(d.icon || "🌤️")}</div>
          <p class="text-base font-black text-slate-900">${escapeHtml(d.temp || "")}</p>
          <p class="text-xs font-bold text-brand-800">${escapeHtml(d.condition || "")}</p>
        </div>
      `
      )
      .join("");
  }

  const attrGrid = document.getElementById("attractions-4-grid");
  const attrs = Array.isArray(data.attractions4) ? data.attractions4.slice(0, 4) : [];
  if (attrGrid && attrs.length) {
    attrGrid.innerHTML = attrs
      .map(
        (a, idx) => `
        <div class="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex items-start gap-3">
          <span class="w-7 h-7 rounded-xl bg-brand-700 text-white text-xs font-black flex items-center justify-center shrink-0">${idx + 1}</span>
          <div>
            <h4 class="text-sm font-black text-slate-900">${escapeHtml(a.name || "")}</h4>
            <p class="text-xs text-slate-600 mt-0.5 leading-relaxed">${escapeHtml(a.desc || "")}</p>
          </div>
        </div>
      `
      )
      .join("");
  }

  ntHideTopCurrencyConverterCard();
  const halalGrid = document.getElementById("halal-5-grid");
  const halalSectionCard = halalGrid?.closest("section, div.rounded-3xl, div.bg-white");
  if (halalSectionCard) {
    halalSectionCard.querySelectorAll("h2, h3, h4, span").forEach((el) => {
      if (el.children.length === 0 && el.textContent && el.textContent.includes("مطاعم حلال")) {
        el.textContent = el.textContent.replace("مطاعم حلال", "مطاعم عربية");
      }
    });
  }
  if (halalGrid) {
    const incomingList = Array.isArray(data.halalRestaurants5) && data.halalRestaurants5.length
      ? data.halalRestaurants5
      : null;
    ntRenderRestaurantsWithPagination(city, incomingList, Boolean(incomingList));
  }

  const power = data.power || {};
  const badgeEl = document.getElementById("plug-voltage-badge");
  const cardEl = document.getElementById("power-info-card");
  if (badgeEl) {
    badgeEl.textContent = `${power.voltage || "230V / 50Hz"} • ${power.plugType || "Type C/F"}`;
  }
  if (cardEl) {
    cardEl.innerHTML = `
      <div class="md:col-span-6 space-y-2">
        <p class="text-sm font-black text-slate-900">مواصفات الكهرباء في ${escapeHtml(city)}:</p>
        <ul class="text-xs sm:text-sm text-slate-700 font-bold space-y-1.5">
          <li>• الجهد والتردد: <strong>${escapeHtml(power.voltage || "230V / 50Hz")}</strong></li>
          <li>• نوع القابس / الفيش: <strong>${escapeHtml(power.plugType || "Type C / F")}</strong></li>
        </ul>
        <p class="text-xs text-slate-600 bg-slate-50 p-3 rounded-2xl border border-slate-200 leading-relaxed">
          ${escapeHtml(power.notes || "")}
        </p>
      </div>
      <div class="md:col-span-6">
        ${getPlugSvgIllustration(power.category)}
      </div>
    `;
  }
}

// =======================================================================
// شات مساعد ندلان تورز الذكي (Gemini + تاريخ اليوم + Bold للكلمات المهمة)
// =======================================================================
function formatAiMarkdownBold(text) {
  const normalized = String(text || "")
    .replace(/\r\n/g, "\n")
    .replace(/([^\n])\s*([•\-–])\s+/g, "$1\n• ")
    .replace(/([^\n])\s*(\d+[.)])\s+/g, "$1\n$2 ");
  const lines = normalized.split("\n").map((l) => l.trim()).filter(Boolean);
  const formattedLines = lines.map((line) => {
    const escaped = escapeHtml(line).replace(/\*\*(.+?)\*\*/g, "<strong class='font-black text-slate-950'>$1</strong>");
    if (escaped.startsWith("• ")) {
      return `<div class="flex items-start gap-1.5 pr-1"><span class="text-brand-700 font-black">•</span><span>${escaped.slice(2)}</span></div>`;
    }
    return `<div>${escaped}</div>`;
  });
  return `<div class="space-y-1.5">${formattedLines.join("")}</div>`;
}

function sendQuickAiQuestion(questionText) {
  const input = document.getElementById("ai-chat-input");
  if (!input || !activeCustomerBooking) return;
  input.value = questionText;
  const form = input.closest("form");
  if (form) {
    form.requestSubmit();
  }
}

function appendAiBubble(role, rawText) {
  const container = document.getElementById("ai-chat-messages");
  if (!container) return;

  const isUser = role === "user";
  const bubble = document.createElement("div");
  bubble.className = isUser
    ? "mr-auto max-w-[85%] bg-brand-700 text-white px-3.5 py-2.5 rounded-2xl rounded-tl-sm text-xs sm:text-sm font-bold shadow-xs"
    : "ml-auto max-w-[88%] bg-white text-slate-800 border border-slate-200 px-3.5 py-2.5 rounded-2xl rounded-tr-sm text-xs sm:text-sm leading-relaxed shadow-2xs";

  if (isUser) {
    bubble.textContent = rawText;
  } else {
    bubble.innerHTML = formatAiMarkdownBold(rawText);
  }

  container.appendChild(bubble);
  container.scrollTop = container.scrollHeight;
}

function initAiChatForBooking(booking) {
  aiChatHistory = [];
  const container = document.getElementById("ai-chat-messages");
  if (container) container.innerHTML = "";

  const greeting = `أهلاً بك **${booking.firstName} ${booking.lastName}** في مكتب **ندلان تورز (Nadlantours)**! رحلتك إلى **${booking.destination}** برمز **${booking.pnr}** جاهزة. كيف يمكنني مساعدتك اليوم؟`;
  appendAiBubble("assistant", greeting);
}

function resetAiChat() {
  if (activeCustomerBooking) {
    initAiChatForBooking(activeCustomerBooking);
  }
}

async function handleAiChatSubmit(event) {
  event.preventDefault();
  const input = document.getElementById("ai-chat-input");
  const question = input?.value.trim() || "";
  if (!question || !activeCustomerBooking) return;

  input.value = "";
  appendAiBubble("user", question);

  const container = document.getElementById("ai-chat-messages");
  const loadingBubble = document.createElement("div");
  loadingBubble.className = "ml-auto bg-white border border-slate-200 px-4 py-3 rounded-2xl text-brand-700 inline-flex items-center gap-1";
  loadingBubble.innerHTML = `<span class="loading-dot"></span><span class="loading-dot"></span><span class="loading-dot"></span>`;
  container.appendChild(loadingBubble);
  container.scrollTop = container.scrollHeight;

  const todayStr = getTodayFormatted();
  const codes = getCheckinFlightCodes(activeCustomerBooking);
  const stationsSummary = (activeCustomerBooking.stations || [])
    .map((s, idx) => {
      if (s.type === "flight") {
        return `محطة ${idx + 1} (طيران): من ${s.fromAirport} إلى ${s.toAirport}، رقم الرحلة ${s.flightNumber || "—"}، PNR ${s.airlinePnr || activeCustomerBooking.pnr}، الموعد ${s.departureText || "—"}، الحقائب ${s.baggage || "—"}`;
      }
      if (s.type === "hotel") {
        return `محطة ${idx + 1} (فندق): ${s.name}، الدخول ${s.checkIn || "—"}، الخروج ${s.checkOut || "—"}`;
      }
      if (s.type === "transfer") {
        return `محطة ${idx + 1} (توصيل): من ${s.fromLocation} إلى ${s.toLocation} (${s.pickupTime || ""})`;
      }
      return `محطة ${idx + 1} (جولة): ${s.title} (${s.dateText || ""})`;
    })
    .join(" | ");

  const systemPrompt = `أنت مساعد ذكي رسمي لمكتب السفر **ندلان تورز (Nadlantours)**.
تاريخ اليوم الفعلي هو: **${todayStr}**.
بيانات حجز الزبون الحالي:
- اسم الزبون: **${activeCustomerBooking.firstName} ${activeCustomerBooking.lastName}**
- رمز الدخول / PNR: **${activeCustomerBooking.pnr}**
- الوجهة: **${activeCustomerBooking.destination}**
- PNR الذهاب: **${codes.outboundPnr}**${codes.returnPnr ? `، PNR العودة: **${codes.returnPnr}**` : ""}
- المسافرون: ${(activeCustomerBooking.passengers || []).join("، ")}
- ملاحظات الحجز: ${activeCustomerBooking.notes || "لا توجد"}
- المحطات: ${stationsSummary}

قواعد الإجابة:
1. أجب باللغة العربية بأسلوب ودود ومختصر واحترافي ومنظم في نقاط واضحة عند وجود أكثر من معلومة.
2. ابدأ الإجابة بجملة مباشرة وواضحة، ثم رتّب التفاصيل في نقاط قصيرة يسهل قراءتها على الجوال.
3. استخدم **الخط العريض (**...**)** للكلمات المهمة مثل اسم الزبون، اسم المكتب (**ندلان تورز**)، رمز الـ **PNR**، الوجهة، التواريخ والمواعيد المهمة.
4. إذا سأل الزبون "متى رحلتي" أو "وينتا رحلتي"، قارن تاريخ اليوم (${todayStr}) مع موعد إقلاع الرحلة واحسب الأيام/الساعات بدقة.`;
  const contentsPayload = [
    ...aiChatHistory.map((m) => ({
      role: m.role,
      parts: [{ text: m.text }]
    })),
    {
      role: "user",
      parts: [{ text: question }]
    }
  ];

  try {
    const result = await callGeminiApi({
      contents: contentsPayload,
      systemInstruction: {
        parts: [{ text: systemPrompt }]
      }
    });
    loadingBubble.remove();
    const reply = extractGeminiText(result) || "عذراً، لم أتمكن من صياغة رد الآن. حاول مرة أخرى.";
    aiChatHistory.push({ role: "user", text: question });
    aiChatHistory.push({ role: "model", text: reply });
    appendAiBubble("assistant", reply);
  } catch (_) {
    loadingBubble.remove();
    appendAiBubble("assistant", "تعذر الاتصال بالمساعد الذكي حالياً، يرجى المحاولة بعد قليل.");
  }
}

// =======================================================================
// تهيئة التطبيق عند التحميل (الصفحة الرئيسية: دخول الزبون بـ PNR واسم العائلة)
// =======================================================================
window.addEventListener("DOMContentLoaded", async () => {
  ntHideLegacyFloatingChatElements();
  ntNormalizeChatBoxLayout();
  renderStationsEditor();
  await loadBookings();
  renderBookingsList();
  renderQuickDemoBookings();
  switchPortal("customer");
  ntConsumeDirectBookingLinkFromUrl();
});

// =======================================================================
// نظام فاوشرات الحجز (طيران / فندق / توصيل) — عبر قاعدة البيانات فقط (بدون localStorage)
// =======================================================================
let ntSessionVouchers = {};

function ntFindVoucherRecord(booking, stationType, index) {
  const vObj = booking && booking.vouchers && typeof booking.vouchers === "object"
    ? booking.vouchers
    : (!booking ? ntSessionVouchers : null);

  if (!vObj) return null;
  if (vObj["idx_" + index] && vObj["idx_" + index].dataUrl) return vObj["idx_" + index];
  if (vObj[stationType] && vObj[stationType].dataUrl) return vObj[stationType];
  return null;
}

function ntIsPdfVoucher(rec) {
  if (!rec) return false;
  const mime = String(rec.mimeType || rec.type || "").toLowerCase();
  const name = String(rec.name || "").toLowerCase();
  return mime.includes("pdf") || name.endsWith(".pdf");
}

function ntFileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("تعذر قراءة الملف"));
    reader.readAsDataURL(file);
  });
}

async function ntUploadStationVoucher(event, index, stationType) {
  const file = event?.target?.files?.[0];
  if (!file) return;

  try {
    const dataUrl = await ntFileToDataUrl(file);
    const record = {
      name: file.name,
      stationType,
      mimeType: file.type || (file.name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "image/jpeg"),
      dataUrl
    };

    ntSessionVouchers[stationType] = record;
    ntSessionVouchers["idx_" + index] = record;

    const editId = document.getElementById("editing-booking-id")?.value?.trim();
    const pnrVal = document.getElementById("booking-pnr")?.value?.trim()?.toUpperCase();
    const targetBooking = bookings.find(
      (b) => (editId && b.id === editId) || (pnrVal && String(b.pnr || "").toUpperCase() === pnrVal)
    );
    if (targetBooking) {
      targetBooking.vouchers = {
        ...(targetBooking.vouchers || {}),
        [stationType]: record,
        ["idx_" + index]: record
      };
      await apiRequest("/api/bookings", {
        method: "POST",
        body: JSON.stringify(targetBooking)
      });
    }

    renderStationsEditor();
    showToast(
      ntIsPdfVoucher(record)
        ? "تم تجهيز الفاوشر (PDF) — اضغط 'حفظ الحجز' لتثبيته في قاعدة البيانات"
        : "تم تجهيز صورة الفاوشر — الصور للعرض فقط ولا يُحمّل للزبون"
    );
  } catch (_) {
    showToast("حدث خطأ أثناء قراءة الفاوشر");
  }
  event.target.value = "";
}

function ntDeleteStationVoucher(index, stationType) {
  delete ntSessionVouchers[stationType];
  delete ntSessionVouchers["idx_" + index];
  renderStationsEditor();
  showToast("تم حذف الفاوشر من الجلسة الحالية");
}

function ntDownloadVoucherPdf(stationType, index) {
  const rec = ntFindVoucherRecord(activeCustomerBooking, stationType, index);
  if (!rec || !rec.dataUrl) {
    showToast("لا يوجد فاوشر مرفق لهذا القسم في قاعدة البيانات");
    return;
  }
  if (!ntIsPdfVoucher(rec)) {
    showToast("التحميل متاح لملفات PDF فقط، والصور للعرض فقط");
    return;
  }

  const fileName = rec.name.toLowerCase().endsWith(".pdf") ? rec.name : `${rec.name}.pdf`;
  const link = document.createElement("a");
  link.href = rec.dataUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  showToast(`جاري تحميل الفاوشر: ${fileName}`);
}

function ntAdminVoucherUi(idx, stationType) {
  return "";
}

function ntCustomerVoucherUi(idx, stationType, booking) {
  if (!["flight", "hotel", "transfer"].includes(stationType)) return "";
  const rec = ntFindVoucherRecord(booking, stationType, idx);
  const labelMap = {
    flight: "فاوشر الطيران",
    hotel: "فاوشر الفندق",
    transfer: "فاوشر التوصيل"
  };
  const label = labelMap[stationType];

  if (!rec || !rec.dataUrl) {
    return `
      <div class="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
        <span class="text-xs font-bold text-slate-400">📄 ${escapeHtml(label)}: لم يُرفع ملف بعد</span>
        <span class="px-3 py-1.5 rounded-xl bg-slate-100 text-slate-400 text-xs font-extrabold">🔒 غير متوفر</span>
      </div>
    `;
  }

  if (ntIsPdfVoucher(rec)) {
    return `
      <div class="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
        <span class="text-xs font-extrabold text-brand-900">📄 ${escapeHtml(label)} (${escapeHtml(rec.name || "PDF")})</span>
        <button
          type="button"
          onclick="ntDownloadVoucherPdf('${stationType}', ${idx})"
          class="px-3.5 py-1.5 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-xs font-black shadow-xs transition cursor-pointer"
        >
          ⬇️ تحميل الفاوشر (PDF)
        </button>
      </div>
    `;
  }

  return `
    <div class="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
      <span class="text-xs font-extrabold text-slate-700">🖼️ ${escapeHtml(label)} (صورة — للعرض فقط)</span>
      <span class="px-3 py-1.5 rounded-xl bg-amber-100 text-amber-900 text-xs font-black">🚫 التحميل لملفات PDF فقط</span>
    </div>
  `;
}


// =======================================================================
// ندلان تورز — شريط سفلي مثبت بنمط واتساب + شات دائري بين القسم 2 و 3 + 5 مناطق بدون Gemini (app-v3.js)
// =======================================================================
const NT_V3_STATE = {
  activeTab: "trip", // "trip" | "weather" | "explore" | "budget"
  lastCity: ""
};

const NT_PLACES_FALLBACK_BY_CITY = {
  default: [
    { name: "البلدة القديمة والأسواق التاريخية", rating: "4.8 ★", area: "وسط المدينة", desc: "أزقة تاريخية ومعالم تراثية وثقافية بارزة." },
    { name: "الكورنيش والواجهة البحرية", rating: "4.7 ★", area: "الواجهة البحرية", desc: "ممشى بحري مفتوح وإطلالات خلابة للمشي." },
    { name: "الحدائق والمتنزهات الطبيعية", rating: "4.8 ★", area: "المساحات الخضراء", desc: "منتزهات واسعة وأجواء طبيعية مناسبة للعائلات." },
    { name: "نقطة الإطلالة البانورامية", rating: "4.9 ★", area: "المرتفعات", desc: "إطلالة مرتفعة تكشف معالم المدينة من الأعلى." },
    { name: "المعالم والمتاحف والأحياء السياحية", rating: "4.7 ★", area: "أبرز الأحياء", desc: "معالم بارزة وساحات مفتوحة تستحق الزيارة." }
  ]
};

function ntIsRestaurantPlace(item) {
  const txt = `${item?.name || ""} ${item?.cuisine || ""} ${item?.category || ""} ${item?.address || ""}`.toLowerCase();
  return /restaurant|cafe|coffee|halal|grill|burger|pizza|bakery|kebab|shawarma|مطعم|مقهى|كافيه|مشاوي|حلال|شاورما|بيتزا/.test(txt);
}

function ntGetPowerSpecByCity(city) {
  const t = String(city || "").toLowerCase();

  // الإمارات / دبي / أبوظبي / الشارقة / دول الخليج التي تعتمد Type G ثلاثي بريطاني
  if (/دبي|أبوظبي|ابوظبي|الشارقة|عجمان|رأس الخيمة|الفجيرة|الإمارات|الامارات|dubai|abu dhabi|sharjah|ajman|uae|emirates|قطر|الدوحة|qatar|doha|البحرين|المنامة|bahrain|manama|عمان|عُمان|مسقط|oman|muscat|الكويت|kuwait/.test(t)) {
    return {
      voltage: "230V / 50Hz",
      plugType: "Type G (ثلاثي بريطاني مع فيوز) — وأحياناً Type C/D في بعض الفنادق",
      category: "UK",
      notes: "في دبي والإمارات، القابس الرئيسي المعتمد هو الثلاثي البريطاني Type G (وليس الأوروبي فقط)، رغم أن بعض الفنادق توفر مقابس عالمية أو ثنائية. يُنصح بمحول Type G."
    };
  }

  // المملكة المتحدة / لندن / أيرلندا / مالطا / قبرص / هونغ كونغ / سنغافورة
  if (/لندن|بريطانيا|المملكة المتحدة|انجلترا|إنجلترا|اسكتلندا|ويلز|london|uk|united kingdom|england|scotland|wales|أيرلندا|ايرلندا|دبلن|ireland|dublin|مالطا|malta|قبرص|cyprus|سنغافورة|singapore|هونغ كونغ|hong kong/.test(t)) {
    return {
      voltage: "230V / 50Hz",
      plugType: "Type G (ثلاثي مستطيل مع فيوز داخلي)",
      category: "UK",
      notes: "المقابس البريطانية تحتوي غالباً على مفتاح تشغيل وفيوز أمان داخل القابس؛ يُنصح بمحول Type G."
    };
  }

  // أمريكا / كندا / المكسيك / اليابان
  if (/نيويورك|لوس أنجلوس|لوس انجلوس|ميامي|أورلاندو|سان فرانسيسكو|شيكاغو|أمريكا|امريكا|الولايات المتحدة|new york|los angeles|miami|orlando|usa|united states|كندا|تورونتو|فانكوفر|canada|toronto|vancouver|المكسيك|mexico|اليابان|طوكيو|japan|tokyo/.test(t)) {
    const isJapan = /اليابان|طوكيو|japan|tokyo/.test(t);
    return {
      voltage: isJapan ? "100V / 50-60Hz" : "120V / 60Hz",
      plugType: isJapan ? "Type A (ثنائي مسطح — بدون أرضي غالباً)" : "Type A / B (ثنائي مسطح / مع أرضي)",
      category: "US",
      notes: isJapan
        ? "الجهد الكهربائي في اليابان 100V والقابس Type A؛ تأكد من توافق شواحن الأجهزة."
        : "الجهد الكهربائي 120V بتردد 60Hz؛ تأكد من توافق شواحن الأجهزة الحساسة قبل التوصيل."
    };
  }

  // تايلاند / دول آسيوية متعددة المقابس
  if (/تايلاند|بانكوك|بوكيت|شيانغ|باتايا|كرابي|thailand|bangkok|phuket|chiang|pattaya|krabi/.test(t)) {
    return {
      voltage: "220V / 50Hz",
      plugType: "Type A / B / C / O",
      category: "EU",
      notes: "تتوفر مقابس ثنائية وثلاثية متنوعة في الفنادق، ومحول السفر الثنائي/العالمي يغطي معظم الاستخدامات."
    };
  }

  // أوروبا ومعظم الدول التي تعتمد Type C / F (230V / 50Hz)
  return {
    voltage: "230V / 50Hz",
    plugType: "Type C / F (Schuko)",
    category: "EU",
    notes: "الفيش الأوروبي القياسي ثنائي الدبابيس (Type C / F) هو الأكثر انتشاراً في الفنادق والمرافق السياحية."
  };
}

async function ntFetchFourAiAttractions(city) {
  const cleanCity = String(city || "").trim();
  const power = ntGetPowerSpecByCity(cleanCity);
  const prompt = `رشّح أبرز 4 مناطق سياحية موصى بزيارتها في مدينة "${cleanCity}" بناءً على توصيات الذكاء الاصطناعي وتجارب المسافرين، وأرجع JSON فقط بدون أي نص إضافي بالشكل التالي:
{
  "attractions4": [
    {
      "name": "اسم المنطقة السياحية",
      "area": "الحي أو المنطقة داخل ${cleanCity}",
      "desc": "سبب التوصية بالزيارة ووصف مختصر مفيد بالعربية",
      "rating": "4.8 ★"
    }
  ]
}
يجب أن يحتوي المصفوفة attractions4 على 4 مناطق فقط.`;

  try {
    const payload = {
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      tools: [{ google_search: {} }],
      generationConfig: {
        responseMimeType: "application/json"
      }
    };
    const result = await callGeminiApi(payload);
    const rawText = extractGeminiText(result);
    const parsed = parseJsonLoose(rawText);
    const aiList = Array.isArray(parsed?.attractions4) ? parsed.attractions4.slice(0, 4) : [];

    if (aiList.length >= 4) {
      const items = aiList.map((item, idx) => {
        const name = String(item.name || `منطقة سياحية ${idx + 1}`).trim();
        const area = String(item.area || cleanCity).trim();
        return {
          name,
          rating: typeof item.rating === "string" && item.rating.trim() ? item.rating.trim() : "4.8 ★",
          area,
          desc: String(item.desc || `توصية ذكاء اصطناعي لزيارة ${name} في ${cleanCity}`).trim(),
          mapUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name} ${area} ${cleanCity}`)}`
        };
      });
      return { attractions4: items, power };
    }
  } catch (_) {}

  const fallback4 = NT_PLACES_FALLBACK_BY_CITY.default.slice(0, 4).map((p, idx) => ({
    ...p,
    name: idx === 0 ? `${p.name} — ${cleanCity}` : p.name,
    desc: `${p.desc} (توصية افتراضية بالذكاء الاصطناعي لمدينة ${cleanCity})`,
    mapUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${p.name} ${cleanCity}`)}`
  }));
  return { attractions4: fallback4, power };
}

function ntRenderFourAiAttractionsGrid(attractions4) {
  const attrGrid = document.getElementById("attractions-4-grid");
  if (!attrGrid || !Array.isArray(attractions4) || !attractions4.length) return;
  attrGrid.innerHTML = attractions4
    .slice(0, 4)
    .map((a, idx) => {
      const safeName = escapeHtml(a.name || "");
      const safeDesc = escapeHtml(a.desc || "");
      const safeArea = escapeHtml(a.area || "");
      const mapHref = a.mapUrl && /^https?:\/\//i.test(a.mapUrl)
        ? a.mapUrl
        : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(a.name || "")}`;
      return `
        <div class="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex items-start justify-between gap-3">
          <div class="flex items-start gap-3">
            <span class="w-7 h-7 rounded-xl bg-brand-700 text-white text-xs font-black flex items-center justify-center shrink-0">${idx + 1}</span>
            <div>
              <h4 class="text-sm font-black text-slate-900">${safeName}</h4>
              <p class="text-xs text-slate-600 mt-0.5 leading-relaxed">${safeDesc}</p>
              ${safeArea ? `<span class="inline-block mt-1 text-[11px] font-bold text-slate-500">📍 ${safeArea}</span>` : ""}
            </div>
          </div>
          <div class="flex flex-col items-end gap-1.5 shrink-0">
            <span class="px-2.5 py-0.5 rounded-xl bg-amber-100 text-amber-900 text-xs font-black">${escapeHtml(a.rating || "4.8 ★")}</span>
            <a href="${escapeHtml(mapHref)}" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-[11px] font-black transition">🗺️ الموقع</a>
          </div>
        </div>
      `;
    })
    .join("");
}

// تهيئة العناصر داخل لوحة الزبون: شريط سفلي مثبت، زر شات دائري بين القسم 2 و 3، وقسم المصروف
function ntEnsureCustomerLayoutEnhancements(city, booking) {
  ntHideTopCurrencyConverterCard();
  const dash = document.getElementById("customer-dashboard");
  if (!dash) return;

  // إزالة أي بطاقة مكررة قديمة لتقدير المصروف
  const oldBudgetCard = document.getElementById("nt-v3-expense-estimator");
  if (oldBudgetCard) oldBudgetCard.remove();
  const quickToolsHost = document.getElementById("nt-quick-tools-container");
  if (quickToolsHost) {
    const firstQuickCard = quickToolsHost.firstElementChild;
    if (firstQuickCard) firstQuickCard.remove();
  }
  if (typeof ntEnsureExpenseEstimatorCard === "function") {
    ntEnsureExpenseEstimatorCard(city, booking);
  }

  // إزالة زر الشات الذي كان يظهر في منتصف الصفحة بين الطقس والمناطق
  const oldMidChat = document.getElementById("nt-v3-mid-chat-orb");
  if (oldMidChat) oldMidChat.remove();

  ntHideLegacyFloatingChatElements();

  // 3. شريط سفلي مثبت بأسلوب واتساب: انتقال سلس وأيقونة شات عصرية بارزة للأعلى في المنتصف
  let bottomBar = document.getElementById("nt-v3-whatsapp-bottom-bar");
  if (!bottomBar) {
    bottomBar = document.createElement("nav");
    bottomBar.id = "nt-v3-whatsapp-bottom-bar";
    bottomBar.setAttribute("aria-label", "أقسام الرحلة السريعة");
    bottomBar.className = "fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200/90 shadow-[0_-8px_28px_rgba(15,23,42,0.10)] px-3 py-2";
    bottomBar.innerHTML = `
      <div class="max-w-3xl mx-auto grid grid-cols-5 items-center justify-items-center gap-2 relative">
        <button id="nt-v3-tab-trip" type="button" onclick="ntSelectBottomSection('trip')" aria-label="الرحلة" title="الرحلة" class="nt-v3-nav-btn w-12 h-12 rounded-full flex items-center justify-center text-xl leading-none transition-all duration-200 ease-out active:scale-90 cursor-pointer bg-brand-700 text-white shadow-sm">
          <span>✈️</span>
        </button>
        <button id="nt-v3-tab-weather" type="button" onclick="ntSelectBottomSection('weather')" aria-label="الطقس" title="الطقس" class="nt-v3-nav-btn w-12 h-12 rounded-full flex items-center justify-center text-xl leading-none transition-all duration-200 ease-out active:scale-90 cursor-pointer text-slate-700 hover:bg-slate-100">
          <span>🌤️</span>
        </button>
        <div id="nt-chat-nudge-pill" class="pointer-events-none select-none absolute -top-14 left-1/2 -translate-x-1/2 z-50 transition-all duration-500 ease-out opacity-100 translate-y-0">
          <div class="relative whitespace-nowrap px-3 py-1.5 rounded-2xl bg-slate-900/95 text-white text-[11px] font-bold shadow-lg border border-white/15 backdrop-blur-xs">
            كيف يمكنني مساعدتك؟ ✨
            <span class="block w-2.5 h-2.5 bg-slate-900/95 border-b border-r border-white/15 rotate-45 mx-auto -mb-2.5 mt-0.5"></span>
          </div>
        </div>
        <button
          id="nt-v3-bar-chat-btn"
          type="button"
          onclick="ntDismissChatNudge(); ntFocusAssistantChat();"
          aria-label="شات الذكاء الاصطناعي"
          title="شات الذكاء الاصطناعي"
          class="relative w-14 h-14 -mt-6 rounded-full bg-gradient-to-tr from-brand-800 via-brand-700 to-sky-600 text-white border-[3px] border-white ring-2 ring-amber-400 shadow-[0_10px_24px_rgba(15,23,42,0.28)] hover:-translate-y-0.5 hover:scale-105 active:scale-95 transition-all duration-200 ease-out flex items-center justify-center cursor-pointer"
        >
          <svg viewBox="0 0 24 24" class="w-7 h-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <line x1="12" y1="2.5" x2="12" y2="6" stroke="#fde047" stroke-width="2.2"/>
            <circle cx="12" cy="2" r="1.3" fill="#fde047" stroke="none"/>
            <rect x="4" y="6" width="16" height="13" rx="4" fill="rgba(255,255,255,0.16)"/>
            <line x1="1.8" y1="11" x2="4" y2="11" stroke="#fde047" stroke-width="2.2"/>
            <line x1="20" y1="11" x2="22.2" y2="11" stroke="#fde047" stroke-width="2.2"/>
            <circle cx="9.2" cy="12" r="1.4" fill="#fde047" stroke="none"/>
            <circle cx="14.8" cy="12" r="1.4" fill="#fde047" stroke="none"/>
            <path d="M8.8 16h6.4" stroke="#ffffff" stroke-width="2"/>
          </svg>
        </button>
        <button id="nt-v3-tab-explore" type="button" onclick="ntSelectBottomSection('explore')" aria-label="المناطق والمطاعم" title="المناطق والمطاعم" class="nt-v3-nav-btn w-12 h-12 rounded-full flex items-center justify-center text-xl leading-none transition-all duration-200 ease-out active:scale-90 cursor-pointer text-slate-700 hover:bg-slate-100">
          <span>📍</span>
        </button>
        <button id="nt-v3-tab-budget" type="button" onclick="ntSelectBottomSection('budget')" aria-label="العملات والمصروف" title="العملات والمصروف" class="nt-v3-nav-btn w-12 h-12 rounded-full flex items-center justify-center text-xl leading-none transition-all duration-200 ease-out active:scale-90 cursor-pointer text-slate-700 hover:bg-slate-100">
          <span>💱</span>
        </button>
      </div>
    `;
    document.body.appendChild(bottomBar);
    document.body.style.paddingBottom = "84px";
  }

  ntNormalizeChatBoxLayout();

  ntUpdateBottomBarActiveState(NT_V3_STATE.activeTab);
}

function ntUpdateBottomBarActiveState(tabKey) {
  NT_V3_STATE.activeTab = tabKey;
  const map = {
    trip: "nt-v3-tab-trip",
    weather: "nt-v3-tab-weather",
    explore: "nt-v3-tab-explore",
    budget: "nt-v3-tab-budget"
  };
  Object.entries(map).forEach(([k, id]) => {
    const btn = document.getElementById(id);
    if (!btn) return;
    if (k === tabKey) {
      btn.className = "nt-v3-nav-btn w-12 h-12 rounded-full flex items-center justify-center text-xl leading-none transition-all duration-200 ease-out scale-105 cursor-pointer bg-brand-700 text-white shadow-md ring-2 ring-brand-200";
    } else {
      btn.className = "nt-v3-nav-btn w-12 h-12 rounded-full flex items-center justify-center text-xl leading-none transition-all duration-200 ease-out active:scale-90 cursor-pointer text-slate-600 hover:bg-slate-100";
    }
  });
}

let ntSmoothScrollLockUntil = 0;

function ntSelectBottomSection(tabKey) {
  ntUpdateBottomBarActiveState(tabKey);
  ntSmoothScrollLockUntil = Date.now() + 750;

  let targetEl = null;
  if (tabKey === "trip") {
    targetEl = document.getElementById("customer-stages-list");
  } else if (tabKey === "weather") {
    targetEl = document.getElementById("weather-5days-grid")?.closest("section, div.rounded-3xl, div.bg-white") || document.getElementById("weather-5days-grid");
  } else if (tabKey === "explore") {
    targetEl = document.getElementById("attractions-4-grid")?.closest("section, div.rounded-3xl, div.bg-white") || document.getElementById("attractions-4-grid");
  } else if (tabKey === "budget") {
    targetEl = document.getElementById("nt-quick-tools-container") || document.getElementById("currency-converter-card") || document.getElementById("currency-result-text")?.closest("div.rounded-3xl, div.bg-white");
  }

  if (targetEl) {
    const y = targetEl.getBoundingClientRect().top + window.scrollY - 68;
    window.scrollTo({ top: Math.max(0, y), behavior: "smooth" });
    targetEl.style.transition = "box-shadow 0.35s ease";
    targetEl.style.boxShadow = "0 0 0 3px rgba(2, 132, 199, 0.25)";
    setTimeout(() => {
      targetEl.style.boxShadow = "";
    }, 650);
  }
}

window.addEventListener("scroll", () => {
  ntHideLegacyFloatingChatElements();
  if (Date.now() < ntSmoothScrollLockUntil) return;

  const sections = [
    { key: "budget", el: document.getElementById("nt-quick-tools-container") || document.getElementById("currency-converter-card") },
    { key: "explore", el: document.getElementById("attractions-4-grid")?.closest("section, div.rounded-3xl, div.bg-white") },
    { key: "weather", el: document.getElementById("weather-5days-grid")?.closest("section, div.rounded-3xl, div.bg-white") },
    { key: "trip", el: document.getElementById("customer-stages-list") }
  ].filter((s) => s.el);

  const probeY = window.scrollY + window.innerHeight * 0.42;
  for (const s of sections) {
    const top = s.el.getBoundingClientRect().top + window.scrollY;
    if (probeY >= top) {
      if (NT_V3_STATE.activeTab !== s.key) {
        ntUpdateBottomBarActiveState(s.key);
      }
      break;
    }
  }
}, { passive: true });

function ntHideLegacyFloatingChatElements() {
  // إخفاء أي زر أو كبسة أو فقاعة قديمة للشات خارج الشريط السفلي
  const selectors = [
    "#ai-chat-fab",
    "#ai-chat-launcher",
    "#ai-floating-chat-btn",
    "#ai-chat-bubble-cta",
    "[data-legacy-chat-fab]",
    "[data-chat-launcher]"
  ];
  selectors.forEach((sel) => {
    document.querySelectorAll(sel).forEach((el) => {
      if (!el.closest("#nt-v3-whatsapp-bottom-bar")) {
        el.remove();
      }
    });
  });

  // إزالة أي أزرار/كبسات عائمة صغيرة (مثل الزر الأصفر أسفل يسار الشاشة) خارج الشريط السفلي
  document.querySelectorAll("button, a, div").forEach((el) => {
    if (
      el.id === "nt-v3-whatsapp-bottom-bar" ||
      el.closest("#nt-v3-whatsapp-bottom-bar") ||
      el.id === "ai-chat-panel" ||
      el.id === "ai-chat-modal" ||
      el.closest("#ai-chat-panel") ||
      el.closest("#ai-chat-modal")
    ) {
      return;
    }

    const txt = (el.textContent || "").trim();
    const cls = (el.className || "").toString();
    const style = window.getComputedStyle ? window.getComputedStyle(el) : null;
    const isFixedOrAbs =
      (style && (style.position === "fixed" || style.position === "absolute")) ||
      /fixed|sticky|z-30|z-40|z-50/.test(cls);

    const hasCtaText = txt.includes("عندك سؤال") || txt.includes("تحدث مع المساعد الذكي");
    if (hasCtaText && txt.length < 260) {
      el.style.setProperty("display", "none", "important");
      el.dataset.ntHidden = "1";
    }

    // كبسة صغيرة عائمة في أسفل الشاشة (مثل الكبسـة الصفراء)
    const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    const isSmallBubble = rect && rect.width > 0 && rect.width <= 90 && rect.height > 0 && rect.height <= 90;
    const isNearBottom = rect && rect.bottom >= (window.innerHeight - 140);
    if (isFixedOrAbs && isSmallBubble && isNearBottom) {
      el.style.setProperty("display", "none", "important");
    }
  });
}

function ntNormalizeChatBoxLayout() {
  ntHideLegacyFloatingChatElements();
  const chatInput = document.getElementById("ai-chat-input");
  const chatMessages = document.getElementById("ai-chat-messages");

  if (chatInput) {
    chatInput.setAttribute("dir", "rtl");
    chatInput.style.textAlign = "right";
    chatInput.classList.remove("mx-auto", "text-center");
    chatInput.classList.add("text-right");
  }
  if (chatMessages) {
    chatMessages.setAttribute("dir", "rtl");
    chatMessages.style.textAlign = "right";
    chatMessages.style.maxHeight = "250px";
    chatMessages.style.overflowY = "auto";
  }
}

function ntEnsureFloatingChatPopup(chatInput, chatMessages, existingChatBox) {
  let popup = document.getElementById("nt-floating-chat-popup");
  if (!popup) {
    popup = document.createElement("div");
    popup.id = "nt-floating-chat-popup";
    popup.setAttribute("dir", "rtl");
    popup.className =
      "fixed bottom-24 inset-x-3 sm:inset-x-auto sm:left-6 z-50 w-auto sm:w-[460px] h-[74vh] max-h-[680px] min-h-[460px] rounded-3xl bg-white border border-slate-200 shadow-2xl flex flex-col overflow-hidden transition-all duration-200 text-right";
    popup.innerHTML = `
      <div class="px-4 py-3 bg-gradient-to-l from-slate-950 via-brand-900 to-slate-900 text-white flex items-center justify-between gap-2 shrink-0">
        <div class="flex items-center gap-2.5">
          <span class="w-8 h-8 rounded-2xl bg-amber-400 text-slate-950 flex items-center justify-center font-black text-sm">AI</span>
          <div>
            <div class="text-xs sm:text-sm font-black leading-tight">مساعد ندلان تورز الذكي</div>
            <div class="text-[10px] text-amber-200/90 font-bold">اسأل عن الرحلة، الشيك إن، الفندق، أو الوجهة</div>
          </div>
        </div>
        <div class="flex items-center gap-1.5">
          <button
            type="button"
            onclick="if (typeof resetAiChat === 'function') resetAiChat();"
            class="px-2.5 py-1 rounded-xl bg-white/10 hover:bg-white/20 text-[11px] font-extrabold text-amber-200 cursor-pointer"
          >
            جديد
          </button>
          <button
            type="button"
            onclick="ntCloseAssistantChat()"
            aria-label="إغلاق الشات"
            class="w-7 h-7 rounded-xl bg-white/10 hover:bg-rose-500/80 text-white text-xs font-black flex items-center justify-center cursor-pointer"
          >
            ✕
          </button>
        </div>
      </div>
      <div id="nt-popup-chat-body" class="p-3.5 flex flex-col flex-1 min-h-0 bg-slate-50/70 text-right"></div>
    `;
    document.body.appendChild(popup);
  }

  // تأكد من عدم إبقاء البوب أب مخفياً بأي ستايل قديم
  popup.classList.remove("hidden");
  popup.style.display = "flex";
  popup.style.flexDirection = "column";
  popup.style.height = "min(74vh, 680px)";
  popup.style.minHeight = "460px";

  const body = popup.querySelector("#nt-popup-chat-body");
  if (body) {
    body.style.display = "flex";
    body.style.flexDirection = "column";
    body.style.flex = "1";
    body.style.minHeight = "0";
    body.style.overflow = "hidden";

    const formEl = chatInput?.closest("form");
    const quickButtonsRow =
      chatMessages?.nextElementSibling && chatMessages.nextElementSibling !== formEl
        ? chatMessages.nextElementSibling
        : null;

    if (existingChatBox && existingChatBox !== chatMessages && existingChatBox !== formEl && !existingChatBox.contains(chatMessages)) {
      existingChatBox.classList.add("hidden");
      existingChatBox.style.setProperty("display", "none", "important");
    }

    const itemsToPlace = [chatMessages, quickButtonsRow, formEl].filter(Boolean);
    if (itemsToPlace.length > 0) {
      itemsToPlace.forEach((el) => {
        el.classList.remove("hidden");
        el.style.display = "";
        el.style.maxWidth = "100%";
        el.style.width = "100%";
        el.style.margin = "0";
        el.style.textAlign = "right";
        if (!body.contains(el)) {
          body.appendChild(el);
        }
      });
    }

    if (chatMessages) {
      chatMessages.setAttribute("dir", "rtl");
      chatMessages.style.textAlign = "right";
      chatMessages.style.flex = "1";
      chatMessages.style.minHeight = "260px";
      chatMessages.style.maxHeight = "none";
      chatMessages.style.overflowY = "auto";
    }

    if (quickButtonsRow) {
      quickButtonsRow.style.shrink = "0";
      quickButtonsRow.style.marginTop = "10px";
      quickButtonsRow.style.marginBottom = "8px";
    }

    if (formEl) {
      formEl.setAttribute("dir", "rtl");
      formEl.style.shrink = "0";
      formEl.style.marginTop = "auto";
      formEl.classList.add("flex", "items-center", "gap-2", "w-full");
    }

    if (chatInput) {
      chatInput.setAttribute("dir", "rtl");
      chatInput.style.textAlign = "right";
      chatInput.style.flex = "1";
      chatInput.style.minWidth = "0";
      chatInput.style.width = "100%";
      chatInput.style.marginLeft = "0";
      chatInput.style.marginRight = "0";
      chatInput.classList.remove("mx-auto", "text-center", "text-left");
      chatInput.classList.add("text-right", "flex-1", "min-w-0");
    }
  }

  return popup;
}

function ntCloseAssistantChat() {
  const popup = document.getElementById("nt-floating-chat-popup");
  if (popup) {
    popup.classList.add("hidden");
    popup.style.display = "none";
  }
}

function ntFocusAssistantChat() {
  ntHideLegacyFloatingChatElements();

  const chatMessages = document.getElementById("ai-chat-messages");
  if (chatMessages && chatMessages.children.length === 0 && typeof initAiChatForBooking === "function") {
    const fallbackBooking = activeCustomerBooking || {
      firstName: "ضيفنا",
      lastName: "الكريم",
      destination: NT_V3_STATE.lastCity || "وجهتك السياحية",
      pnr: "NADLAN"
    };
    initAiChatForBooking(fallbackBooking);
  }

  const chatInput = document.getElementById("ai-chat-input");
  const chatBox =
    document.getElementById("ai-chat-panel") ||
    document.getElementById("ai-chat-modal") ||
    chatInput?.closest("section, div.rounded-3xl, div.bg-white") ||
    chatMessages?.parentElement;

  const popup = ntEnsureFloatingChatPopup(chatInput, chatMessages, chatBox);
  if (popup) {
    popup.classList.remove("hidden");
    popup.style.display = "flex";
  }

  if (chatMessages) {
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  if (chatInput) {
    setTimeout(() => {
      try {
        chatInput.focus({ preventScroll: true });
      } catch (_) {}
    }, 50);
  }
}

// تحديث دالة جلب معلومات الوجهة لتشمل 5 مناطق عبر نفس API المطاعم وبدون الاعتماد على Gemini للمناطق/المطاعم/الكهرباء
const _origRenderCustomerDashboardV3 = typeof renderCustomerDashboard === "function" ? renderCustomerDashboard : null;
if (_origRenderCustomerDashboardV3) {
  renderCustomerDashboard = function(booking) {
    _origRenderCustomerDashboardV3.call(this, booking);
    NT_V3_STATE.lastCity = booking?.destination || "";
    ntEnsureCustomerLayoutEnhancements(NT_V3_STATE.lastCity, booking);
  };
}

const _origFetchDestIntelV3 = typeof fetchDestinationIntelligence === "function" ? fetchDestinationIntelligence : null;
if (_origFetchDestIntelV3) {
  fetchDestinationIntelligence = async function(city) {
    const cleanCity = String(city || "").trim();
    if (!cleanCity) return;
    NT_V3_STATE.lastCity = cleanCity;
    ntEnsureCustomerLayoutEnhancements(cleanCity, activeCustomerBooking);

    const dots = document.getElementById("dest-loading-dots");
    if (dots) dots.classList.remove("hidden");

    try {
      const liveWeather = typeof fetchWeatherFromApi === "function" ? await fetchWeatherFromApi(cleanCity) : null;
      const fsqHalal = typeof fetchHalalRestaurantsFromFoursquare === "function" ? await fetchHalalRestaurantsFromFoursquare(cleanCity) : null;
      const aiPack = await ntFetchFourAiAttractions(cleanCity);
      const finalHalalList = (fsqHalal && fsqHalal.length) ? fsqHalal : ntBuildFallbackHalalRestaurants(cleanCity);

      renderDestinationSections(cleanCity, {
        ...(liveWeather ? { weather5Days: liveWeather } : {}),
        attractions4: aiPack.attractions4,
        halalRestaurants5: finalHalalList,
        power: aiPack.power
      });
      ntRenderFourAiAttractionsGrid(aiPack.attractions4);
    } catch (_) {
      const aiPack = await ntFetchFourAiAttractions(cleanCity);
      renderDestinationSections(cleanCity, {
        attractions4: aiPack.attractions4,
        halalRestaurants5: ntBuildFallbackHalalRestaurants(cleanCity),
        power: aiPack.power
      });
      ntRenderFourAiAttractionsGrid(aiPack.attractions4);
    } finally {
      if (dots) dots.classList.add("hidden");
    }
  };
}

const _origRenderDestSectionsV3 = typeof renderDestinationSections === "function" ? renderDestinationSections : null;
if (_origRenderDestSectionsV3) {
  renderDestinationSections = function(city, data) {
    const safeData = Object.assign({}, data || {});
    if (Array.isArray(safeData.attractions4) && safeData.attractions4.length) {
      safeData.attractions4 = safeData.attractions4.slice(0, 4);
    }
    _origRenderDestSectionsV3.call(this, city, safeData);
    if (Array.isArray(safeData.attractions4) && safeData.attractions4.length) {
      ntRenderFourAiAttractionsGrid(safeData.attractions4);
    }
  };
}


let ntChatNudgeTimer = null;

function ntDismissChatNudge() {
  const pill = document.getElementById("nt-chat-nudge-pill");
  if (!pill) return;
  pill.classList.remove("opacity-100", "translate-y-0");
  pill.classList.add("opacity-0", "translate-y-1.5");
  if (ntChatNudgeTimer) {
    clearTimeout(ntChatNudgeTimer);
    ntChatNudgeTimer = null;
  }
}

function ntScheduleChatNudge() {
  const pill = document.getElementById("nt-chat-nudge-pill");
  if (!pill) return;
  if (ntChatNudgeTimer) clearTimeout(ntChatNudgeTimer);
  pill.classList.remove("opacity-0", "translate-y-1.5");
  pill.classList.add("opacity-100", "translate-y-0");
  ntChatNudgeTimer = setTimeout(() => {
    ntDismissChatNudge();
  }, 5000);
}

window.addEventListener("DOMContentLoaded", () => {
  setTimeout(() => {
    ntScheduleChatNudge();
  }, 900);
});


// =======================================================================
// ثيمان فقط: (1) كحلي مع أبيض وذهبي  |  (2) كريمي وأسود وبرونزي (ألوان الصورة)
// وإخفاء الشريط السفلي داخل قسم الإدارة
// =======================================================================
const NT_THEMES = {
  navy_gold: {
    id: "navy_gold",
    label: "كحلي وذهبي",
    icon: "⚓",
    styleId: "nt-theme-style-navy-gold",
    css: `
      body {
        background-color: #f8fafc !important;
        color: #0f172a !important;
      }
      #nt-v3-whatsapp-bottom-bar {
        background: rgba(15, 23, 42, 0.96) !important;
        border-top-color: rgba(251, 191, 36, 0.45) !important;
      }
      .nt-v3-nav-btn {
        color: #f8fafc !important;
      }
      .nt-v3-nav-btn:hover {
        background: rgba(255, 255, 255, 0.12) !important;
      }
      .nt-v3-nav-btn.bg-brand-700 {
        background: linear-gradient(135deg, #fbbf24, #d97706) !important;
        color: #0f172a !important;
        box-shadow: 0 6px 18px rgba(251, 191, 36, 0.35) !important;
      }
      #nt-v3-bar-chat-btn {
        background: linear-gradient(135deg, #0f172a, #1e3a8a) !important;
        color: #fde047 !important;
        border-color: #ffffff !important;
        box-shadow: 0 0 0 2px #f59e0b, 0 10px 24px rgba(15, 23, 42, 0.35) !important;
      }
      #nt-chat-nudge-pill > div {
        background: #0f172a !important;
        color: #fde047 !important;
        border-color: rgba(251, 191, 36, 0.5) !important;
      }
      #nt-chat-nudge-pill > div > span {
        background: #0f172a !important;
        border-color: rgba(251, 191, 36, 0.5) !important;
      }
      #customer-dashboard .bg-white.rounded-3xl,
      #customer-dashboard .bg-white.rounded-2xl {
        background-color: #ffffff !important;
        border-color: rgba(30, 58, 138, 0.16) !important;
      }
      #customer-dashboard .bg-brand-700 {
        background-color: #1e3a8a !important;
      }
      #customer-dashboard .text-brand-800,
      #customer-dashboard .text-brand-900 {
        color: #1e3a8a !important;
      }
    `
  },
  cream_bronze: {
    id: "cream_bronze",
    label: "كريمي وبرونزي",
    icon: "✨",
    styleId: "nt-theme-style-cream-bronze",
    css: `
      body {
        background-color: #F7F5EE !important;
        color: #111111 !important;
      }
      header,
      nav.bg-slate-950,
      .bg-gradient-to-l.from-slate-950,
      .bg-gradient-to-br.from-slate-900 {
        background: #0B0B0B !important;
        color: #FFFFFF !important;
        border-color: rgba(154, 114, 58, 0.45) !important;
      }
      #customer-dashboard .bg-white,
      #customer-dashboard .bg-white.rounded-3xl,
      #customer-dashboard .bg-white.rounded-2xl {
        background-color: #FFFFFF !important;
        color: #111111 !important;
        border-color: #E7E1D3 !important;
      }
      #customer-dashboard .bg-slate-50,
      #customer-dashboard .bg-slate-50\/70,
      #customer-dashboard .bg-sky-50\/70,
      #customer-dashboard .bg-indigo-50\/60 {
        background-color: #FBF9F4 !important;
        color: #111111 !important;
        border-color: #E6DFD1 !important;
      }
      #customer-dashboard h1,
      #customer-dashboard h2,
      #customer-dashboard h3,
      #customer-dashboard h4,
      #customer-dashboard .text-slate-900,
      #customer-dashboard .text-slate-950,
      #customer-dashboard .text-slate-800 {
        color: #111111 !important;
      }
      #customer-dashboard .text-slate-600,
      #customer-dashboard .text-slate-500,
      #customer-dashboard .text-slate-700 {
        color: #5C5549 !important;
      }
      #customer-dashboard .text-brand-800,
      #customer-dashboard .text-brand-900,
      #customer-dashboard .text-sky-900,
      #customer-dashboard .text-indigo-900,
      #customer-dashboard .text-amber-300 {
        color: #9A723A !important;
      }
      #customer-dashboard .bg-brand-700,
      #customer-dashboard .bg-brand-800,
      #customer-dashboard .bg-amber-400 {
        background: #111111 !important;
        color: #D4AF6A !important;
        border: 1px solid #9A723A !important;
      }
      #customer-dashboard .bg-brand-100,
      #customer-dashboard .bg-amber-100,
      #customer-dashboard .bg-sky-100,
      #customer-dashboard .bg-indigo-100 {
        background-color: #F3ECE0 !important;
        color: #8C642E !important;
        border-color: #DFD2BC !important;
      }
      #nt-v3-whatsapp-bottom-bar {
        background: rgba(255, 255, 255, 0.96) !important;
        border-top-color: #E5DEC9 !important;
      }
      .nt-v3-nav-btn {
        color: #111111 !important;
      }
      .nt-v3-nav-btn:hover {
        background: #F3ECE0 !important;
      }
      .nt-v3-nav-btn.bg-brand-700 {
        background: #111111 !important;
        color: #D4AF6A !important;
        box-shadow: 0 6px 18px rgba(17, 17, 17, 0.22) !important;
      }
      #nt-v3-bar-chat-btn {
        background: #111111 !important;
        color: #D4AF6A !important;
        border-color: #FFFFFF !important;
        box-shadow: 0 0 0 2px #9A723A, 0 10px 24px rgba(17, 17, 17, 0.28) !important;
      }
      #nt-chat-nudge-pill > div {
        background: #111111 !important;
        color: #E2C285 !important;
        border-color: #9A723A !important;
      }
      #nt-chat-nudge-pill > div > span {
        background: #111111 !important;
        border-color: #9A723A !important;
      }
      #nt-floating-chat-popup {
        background-color: #FFFFFF !important;
        color: #111111 !important;
        border-color: #E5DEC9 !important;
      }
      #nt-popup-chat-body {
        background-color: #F7F5EE !important;
      }
      #nt-floating-chat-popup .bg-gradient-to-l {
        background: #111111 !important;
        color: #FFFFFF !important;
      }
    `
  }
};

let ntCurrentThemeId = "navy_gold";

function ntApplyTheme(themeId, silent = false) {
  const chosen = NT_THEMES[themeId] ? NT_THEMES[themeId] : NT_THEMES.navy_gold;
  ntCurrentThemeId = chosen.id;

  Object.values(NT_THEMES).forEach((t) => {
    const existing = document.getElementById(t.styleId);
    if (existing) existing.remove();
  });

  const styleEl = document.createElement("style");
  styleEl.id = chosen.styleId;
  styleEl.textContent = chosen.css;
  document.head.appendChild(styleEl);

  ntSyncThemeSwitcherButtons();
  if (!silent) {
    showToast(`تم تفعيل ثيم ${chosen.label}`);
  }
}

function ntSyncThemeSwitcherButtons() {
  Object.values(NT_THEMES).forEach((t) => {
    const btn = document.getElementById(`nt-theme-btn-${t.id}`);
    if (!btn) return;
    if (t.id === ntCurrentThemeId) {
      btn.className = "px-3 py-1.5 rounded-xl text-xs font-black bg-amber-400 text-slate-950 shadow-xs transition cursor-pointer inline-flex items-center gap-1";
    } else {
      btn.className = "px-3 py-1.5 rounded-xl text-xs font-extrabold bg-white/15 hover:bg-white/25 text-white border border-white/20 transition cursor-pointer inline-flex items-center gap-1";
    }
  });
}

function ntEnsureTwoThemeSwitcher() {
  if (document.getElementById("nt-two-theme-switcher")) {
    ntSyncThemeSwitcherButtons();
    return;
  }

  const custBtn = document.getElementById("tab-customer-btn");
  const parentRow = custBtn?.parentElement;
  if (!parentRow) return;

  const switcher = document.createElement("div");
  switcher.id = "nt-two-theme-switcher";
  switcher.className = "inline-flex items-center gap-1.5 bg-black/20 p-1 rounded-2xl border border-white/15";
  switcher.innerHTML = Object.values(NT_THEMES)
    .map(
      (t) => `
      <button
        id="nt-theme-btn-${t.id}"
        type="button"
        onclick="ntApplyTheme('${t.id}')"
        class="px-3 py-1.5 rounded-xl text-xs font-extrabold bg-white/15 hover:bg-white/25 text-white border border-white/20 transition cursor-pointer inline-flex items-center gap-1"
      >
        <span>${t.icon}</span>
        <span>${t.label}</span>
      </button>
    `
    )
    .join("");

  parentRow.insertAdjacentElement("afterend", switcher);
  ntSyncThemeSwitcherButtons();
}

function ntSyncBottomBarVisibilityForPortal() {
  const adminSec = document.getElementById("admin-section");
  const isAdminActive = adminSec && !adminSec.classList.contains("hidden");
  const bottomBar = document.getElementById("nt-v3-whatsapp-bottom-bar");

  if (isAdminActive) {
    if (bottomBar) {
      bottomBar.style.setProperty("display", "none", "important");
    }
    document.body.style.paddingBottom = "24px";
  } else {
    if (bottomBar) {
      bottomBar.style.removeProperty("display");
    }
    document.body.style.paddingBottom = "84px";
  }
}

const _origSwitchPortalThemeHook = typeof switchPortal === "function" ? switchPortal : null;
if (_origSwitchPortalThemeHook) {
  switchPortal = function(portal) {
    _origSwitchPortalThemeHook.call(this, portal);
    ntEnsureTwoThemeSwitcher();
    ntSyncBottomBarVisibilityForPortal();
  };
}

window.addEventListener("DOMContentLoaded", () => {
  ntEnsureTwoThemeSwitcher();
  ntApplyTheme("navy_gold", true);
  setTimeout(() => {
    ntEnsureTwoThemeSwitcher();
    ntSyncBottomBarVisibilityForPortal();
  }, 120);
});

// =======================================================================
// عرض أفضل 4 معالم في #attractions-4-grid + إضافة أبرز 5 فعاليات تحتها مباشرة
// =======================================================================
const NT_ATTRACTIONS_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const ntAttractionsCache = new Map();

function ntNormalizeFourLandmarks(city, list) {
  const c = String(city || "الوجهة").trim();
  const base4 = [
    {
      name: `كورنيش وواجهة ${c} البحرية`,
      area: c,
      rating: "4.8 ★",
      desc: "ممشى وإطلالة بحرية مناسبة للتنزه والاسترخاء.",
      mapUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`كورنيش ${c}`)}`
    },
    {
      name: `البلدة القديمة والأسواق التاريخية في ${c}`,
      area: c,
      rating: "4.8 ★",
      desc: "معالم تراثية وأسواق محلية تبرز طابع المدينة.",
      mapUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`البلدة القديمة ${c}`)}`
    },
    {
      name: `المرتفعات ونقاط الإطلالة في ${c}`,
      area: c,
      rating: "4.9 ★",
      desc: "إطلالة بانورامية مميزة لمشاهدة معالم المدينة من الأعلى.",
      mapUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`إطلالة بانورامية ${c}`)}`
    },
    {
      name: `الحدائق والمتنزهات العامة في ${c}`,
      area: c,
      rating: "4.7 ★",
      desc: "مساحات خضراء ومناطق مفتوحة مناسبة للعائلات.",
      mapUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`حدائق ${c}`)}`
    }
  ];

  const srcList = Array.isArray(list) ? list : [];
  return Array.from({ length: 4 }, (_, idx) => {
    const raw = srcList[idx] || {};
    const fb = base4[idx];
    const name = String(raw.name || fb.name).trim();
    const area = String(raw.area || fb.area || c).trim();
    const desc = String(raw.desc || fb.desc).trim();
    const rating = typeof raw.rating === "string" && raw.rating.trim() ? raw.rating.trim() : fb.rating;
    const mapUrl =
      typeof raw.mapUrl === "string" && /^https?:\/\//i.test(raw.mapUrl)
        ? raw.mapUrl
        : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name} ${area} ${c}`)}`;
    return { name, area, rating, desc, mapUrl };
  });
}

function ntBuildFallbackAttractions5(city) {
  const c = String(city || "الوجهة").trim();
  const base = [
    { name: `جولة بحرية أو رحلة قارب — ${c}`, rating: "4.8 ★", area: c, desc: `فعالية بحرية ممتعة لاستكشاف ساحل ${c}.` },
    { name: `فعالية سوق ليلي ومأكولات شارع — ${c}`, rating: "4.7 ★", area: c, desc: `أجواء مسائية وفعاليات محلية في ${c}.` },
    { name: `زيارة متحف أو مركز ثقافي — ${c}`, rating: "4.8 ★", area: c, desc: `نشاط ثقافي ومعرفي مميز في ${c}.` },
    { name: `مدينة ألعاب أو فعالية ترفيهية — ${c}`, rating: "4.7 ★", area: c, desc: `أنشطة ترفيهية مناسبة للشباب والعائلات في ${c}.` },
    { name: `تلفريك أو جولة طبيعية — ${c}`, rating: "4.9 ★", area: c, desc: `تجربة طبيعية وإطلالة مميزة في ${c}.` }
  ];
  return base.map((item) => ({
    ...item,
    mapUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${item.name} ${c}`)}`
  }));
}

async function ntFetchFiveFoursquareAttractions(city) {
  const cleanCity = String(city || "").trim();
  if (!cleanCity) return ntBuildFallbackAttractions5(cleanCity);

  const cacheKey = cleanCity.toLowerCase();
  const cached = ntAttractionsCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < NT_ATTRACTIONS_CACHE_TTL_MS && Array.isArray(cached.items) && cached.items.length) {
    return cached.items;
  }

  try {
    const res = await fetch(`/api/activities?city=${encodeURIComponent(cleanCity)}&limit=5`);
    if (res.ok) {
      const payload = await res.json().catch(() => null);
      const rawList = Array.isArray(payload?.activities) ? payload.activities : [];
      const cleanList = rawList.filter((item) => !ntIsRestaurantPlace(item)).slice(0, 5);
      if (cleanList.length) {
        ntAttractionsCache.set(cacheKey, { items: cleanList, ts: Date.now() });
        return cleanList;
      }
    }
  } catch (_) {}

  return ntBuildFallbackAttractions5(cleanCity);
}

function ntEnsureFiveActivitiesSectionBelowFourLandmarks() {
  const attrGrid = document.getElementById("attractions-4-grid");
  if (!attrGrid) return null;

  const landmarksCard = attrGrid.closest("section, div.rounded-3xl, div.bg-white") || attrGrid.parentElement;
  if (!landmarksCard || !landmarksCard.parentElement) return null;

  let activitiesSection = document.getElementById("nt-top-5-activities-section");
  if (!activitiesSection) {
    activitiesSection = document.createElement("div");
    activitiesSection.id = "nt-top-5-activities-section";
    activitiesSection.className = "mt-4 rounded-3xl bg-white border border-slate-200 p-4 sm:p-5 shadow-2xs space-y-3.5";
    activitiesSection.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
        <div class="flex items-center gap-2">
          <span class="w-8 h-8 rounded-2xl bg-amber-400 text-slate-950 text-sm font-black flex items-center justify-center">🎯</span>
          <div>
            <h3 class="text-sm sm:text-base font-black text-slate-900">أبرز 5 فعاليات سياحية</h3>
            <p class="text-[11px] font-bold text-slate-500">أنشطة وتجارب مقترحة في الوجهة مع روابط الموقع المباشرة</p>
          </div>
        </div>
        <span class="px-3 py-1 rounded-full bg-amber-100 text-amber-900 text-xs font-black">5 فعاليات</span>
      </div>
      <div id="attractions-5-grid" class="grid grid-cols-1 gap-3"></div>
    `;
    landmarksCard.insertAdjacentElement("afterend", activitiesSection);
  } else if (landmarksCard.nextElementSibling !== activitiesSection) {
    landmarksCard.insertAdjacentElement("afterend", activitiesSection);
  }

  return document.getElementById("attractions-5-grid");
}

function ntRenderFourLandmarksGrid(city, attractions4) {
  const attrGrid = document.getElementById("attractions-4-grid");
  if (!attrGrid) return;
  const list4 = ntNormalizeFourLandmarks(city, attractions4);

  attrGrid.innerHTML = list4
    .map((a, idx) => {
      const safeName = escapeHtml(a.name || "");
      const safeDesc = escapeHtml(a.desc || "");
      const safeArea = escapeHtml(a.area || "");
      const mapHref = a.mapUrl && /^https?:\/\//i.test(a.mapUrl)
        ? a.mapUrl
        : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(a.name || "")}`;
      return `
        <div class="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex items-start justify-between gap-3">
          <div class="flex items-start gap-3">
            <span class="w-7 h-7 rounded-xl bg-brand-700 text-white text-xs font-black flex items-center justify-center shrink-0">${idx + 1}</span>
            <div>
              <h4 class="text-sm font-black text-slate-900">${safeName}</h4>
              <p class="text-xs text-slate-600 mt-0.5 leading-relaxed">${safeDesc}</p>
              ${safeArea ? `<span class="inline-block mt-1 text-[11px] font-bold text-slate-500">📍 ${safeArea}</span>` : ""}
            </div>
          </div>
          <div class="flex flex-col items-end gap-1.5 shrink-0">
            <span class="px-2.5 py-0.5 rounded-xl bg-amber-100 text-amber-900 text-xs font-black">${escapeHtml(a.rating || "4.8 ★")}</span>
            <a href="${escapeHtml(mapHref)}" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-[11px] font-black transition">🗺️ الموقع</a>
          </div>
        </div>
      `;
    })
    .join("");
}

function ntRenderFiveActivitiesGrid(city, attractions5) {
  const targetGrid = ntEnsureFiveActivitiesSectionBelowFourLandmarks();
  if (!targetGrid) return;

  const list5 = Array.isArray(attractions5) && attractions5.length
    ? attractions5.slice(0, 5)
    : ntBuildFallbackAttractions5(city);

  targetGrid.innerHTML = list5
    .map((a, idx) => {
      const safeName = escapeHtml(a.name || "");
      const safeDesc = escapeHtml(a.desc || "");
      const safeArea = escapeHtml(a.area || "");
      const mapHref = a.mapUrl && /^https?:\/\//i.test(a.mapUrl)
        ? a.mapUrl
        : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${a.name || ""} ${city || ""}`)}`;
      return `
        <div class="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex items-start justify-between gap-3">
          <div class="flex items-start gap-3">
            <span class="w-7 h-7 rounded-xl bg-amber-500 text-slate-950 text-xs font-black flex items-center justify-center shrink-0">${idx + 1}</span>
            <div>
              <h4 class="text-sm font-black text-slate-900">${safeName}</h4>
              <p class="text-xs text-slate-600 mt-0.5 leading-relaxed">${safeDesc}</p>
              ${safeArea ? `<span class="inline-block mt-1 text-[11px] font-bold text-slate-500">📍 ${safeArea}</span>` : ""}
            </div>
          </div>
          <div class="flex flex-col items-end gap-1.5 shrink-0">
            <span class="px-2.5 py-0.5 rounded-xl bg-amber-100 text-amber-900 text-xs font-black">${escapeHtml(a.rating || "4.8 ★")}</span>
            <a href="${escapeHtml(mapHref)}" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-[11px] font-black transition">🗺️ الموقع</a>
          </div>
        </div>
      `;
    })
    .join("");
}

const _origFetchDestIntel5Attr = typeof fetchDestinationIntelligence === "function" ? fetchDestinationIntelligence : null;
if (_origFetchDestIntel5Attr) {
  fetchDestinationIntelligence = async function(city) {
    const cleanCity = String(city || "").trim();
    if (!cleanCity) return;
    NT_V3_STATE.lastCity = cleanCity;
    ntEnsureCustomerLayoutEnhancements(cleanCity, activeCustomerBooking);
    ntEnsureFiveActivitiesSectionBelowFourLandmarks();

    const dots = document.getElementById("dest-loading-dots");
    if (dots) dots.classList.remove("hidden");

    const power = ntGetPowerSpecByCity(cleanCity);
    const liveWeather = typeof fetchWeatherFromApi === "function" ? await fetchWeatherFromApi(cleanCity) : null;
    const [fsqHalal, fsqAttr5, aiPack] = await Promise.all([
      typeof fetchHalalRestaurantsFromFoursquare === "function" ? fetchHalalRestaurantsFromFoursquare(cleanCity) : Promise.resolve(null),
      ntFetchFiveFoursquareAttractions(cleanCity),
      typeof ntFetchFourAiAttractions === "function" ? ntFetchFourAiAttractions(cleanCity) : Promise.resolve(null)
    ]);

    const finalHalalList = (fsqHalal && fsqHalal.length) ? fsqHalal : ntBuildFallbackHalalRestaurants(cleanCity);
    const finalAttr4 = ntNormalizeFourLandmarks(cleanCity, aiPack?.attractions4);
    const finalAttr5 = (fsqAttr5 && fsqAttr5.length) ? fsqAttr5.slice(0, 5) : ntBuildFallbackAttractions5(cleanCity);

    renderDestinationSections(cleanCity, {
      ...(liveWeather ? { weather5Days: liveWeather } : {}),
      attractions4: finalAttr4,
      attractions5: finalAttr5,
      halalRestaurants5: finalHalalList,
      power: aiPack?.power || power
    });
    ntRenderFourLandmarksGrid(cleanCity, finalAttr4);
    ntRenderFiveActivitiesGrid(cleanCity, finalAttr5);

    if (dots) dots.classList.add("hidden");
  };
}

const _origRenderDestSections5Attr = typeof renderDestinationSections === "function" ? renderDestinationSections : null;
if (_origRenderDestSections5Attr) {
  renderDestinationSections = function(city, data) {
    const safeData = Object.assign({}, data || {});
    const list4 = ntNormalizeFourLandmarks(city, safeData.attractions4);
    const list5 = Array.isArray(safeData.attractions5) && safeData.attractions5.length
      ? safeData.attractions5.slice(0, 5)
      : ntBuildFallbackAttractions5(city);

    safeData.attractions4 = list4;
    _origRenderDestSections5Attr.call(this, city, safeData);
    ntRenderFourLandmarksGrid(city, list4);
    ntRenderFiveActivitiesGrid(city, list5);
  };
}

// =======================================================================
// واجهة تعديل الحساب الحالي وإدارة الموظفين والصلاحيات في لوحة الإدارة
// =======================================================================
function ntEnsureAccountAndRoleManagementUI() {
  const adminSec = document.getElementById("admin-section");
  if (!adminSec) return;

  const userInput = document.getElementById("new-user-username");
  const passInput = document.getElementById("new-user-password");
  const usersListEl = document.getElementById("admin-users-list");
  const userForm = userInput ? userInput.closest("form") : null;

  // إضافة حقل الدور (الصلاحية) وخيار التفعيل داخل نموذج إدارة الموظفين إذا لم يكونا موجودين
  if (userForm && !document.getElementById("new-user-role")) {
    const roleBox = document.createElement("div");
    roleBox.className = "grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3";
    roleBox.innerHTML = `
      <div>
        <label class="block text-xs font-extrabold text-slate-700 mb-1">الدور / الصلاحية</label>
        <select id="new-user-role" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs sm:text-sm font-bold bg-white">
          <option value="staff">موظف حجوزات (إضافة وتعديل الحجوزات)</option>
          <option value="admin">مدير نظام (صلاحية كاملة وإدارة الحسابات)</option>
          <option value="viewer">مشاهد (اطلاع وعرض فقط)</option>
        </select>
      </div>
      <div class="flex items-end pb-1">
        <label class="inline-flex items-center gap-2 text-xs sm:text-sm font-extrabold text-slate-800 cursor-pointer select-none">
          <input id="new-user-active" type="checkbox" checked class="w-4 h-4 rounded border-slate-300 text-brand-700" />
          <span>الحساب مفعّل ونشط</span>
        </label>
      </div>
    `;
    const anchorEl = passInput?.closest("div") || userInput.closest("div");
    if (anchorEl && anchorEl.parentElement === userForm) {
      anchorEl.insertAdjacentElement("afterend", roleBox);
    } else {
      userForm.appendChild(roleBox);
    }

    // تحديث زر الإرسال وأزرار التعديل/الإلغاء
    const submitBtn = userForm.querySelector("button[type='submit']");
    if (submitBtn) {
      submitBtn.id = "admin-user-submit-btn";
      submitBtn.textContent = "➕ إضافة حساب موظف";
    }
    if (!document.getElementById("admin-user-cancel-edit-btn")) {
      const cancelBtn = document.createElement("button");
      cancelBtn.id = "admin-user-cancel-edit-btn";
      cancelBtn.type = "button";
      cancelBtn.onclick = resetAdminUserForm;
      cancelBtn.className = "hidden px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs sm:text-sm font-extrabold cursor-pointer";
      cancelBtn.textContent = "إلغاء التعديل";
      if (submitBtn) {
        submitBtn.insertAdjacentElement("afterend", cancelBtn);
      }
    }
    if (!document.getElementById("admin-user-new-member-btn")) {
      const newMemberBtn = document.createElement("button");
      newMemberBtn.id = "admin-user-new-member-btn";
      newMemberBtn.type = "button";
      newMemberBtn.onclick = () => {
        resetAdminUserForm();
        document.getElementById("new-user-display-name")?.focus();
        showToast("نموذج إضافة عضو جديد جاهز");
      };
      newMemberBtn.className = "px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-extrabold cursor-pointer";
      newMemberBtn.textContent = "➕ عضو جديد";
      const anchorAfter = document.getElementById("admin-user-cancel-edit-btn") || submitBtn;
      if (anchorAfter) {
        anchorAfter.insertAdjacentElement("afterend", newMemberBtn);
      }
    }
  }

  // إضافة بطاقة تعديل بيانات الحساب الحالي (اسم المستخدم، الاسم الظاهر، كلمة المرور الحالية والجديدة)
  const manageContainer = usersListEl?.closest("section, div.rounded-3xl, div.bg-white") || userForm?.parentElement;
  if (manageContainer && !document.getElementById("nt-current-account-edit-card")) {
    const profileCard = document.createElement("div");
    profileCard.id = "nt-current-account-edit-card";
    profileCard.className = "mb-5 p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3";
    profileCard.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 class="text-sm font-black text-slate-900">🔐 تعديل بيانات الحساب الحالي</h4>
          <p class="text-[11px] font-bold text-slate-500">تغيير اسم المستخدم أو كلمة المرور للحساب المسجّل حالياً</p>
        </div>
        <span id="current-account-role" class="px-3 py-1 rounded-full bg-brand-100 text-brand-900 text-xs font-black">مدير نظام (صلاحية كاملة)</span>
      </div>
      <form onsubmit="updateCurrentAdminAccount(event)" class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div>
          <label class="block text-[11px] font-extrabold text-slate-700 mb-1">اسم المستخدم الحالي / الجديد</label>
          <input id="current-account-username" type="text" required placeholder="admin" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm font-extrabold bg-white" dir="ltr" />
        </div>
        <div>
          <label class="block text-[11px] font-extrabold text-slate-700 mb-1">الاسم الظاهر</label>
          <input id="current-account-display-name" type="text" placeholder="مدير النظام" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm font-bold bg-white" />
        </div>
        <div>
          <label class="block text-[11px] font-extrabold text-slate-700 mb-1">كلمة المرور الحالية</label>
          <input id="current-account-current-password" type="password" placeholder="أدخل كلمة المرور الحالية" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm font-bold bg-white" />
        </div>
        <div>
          <label class="block text-[11px] font-extrabold text-slate-700 mb-1">كلمة المرور الجديدة (اختياري)</label>
          <input id="current-account-new-password" type="password" placeholder="اتركها فارغة إذا لا تريد تغييرها" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm font-bold bg-white" />
        </div>
        <div class="sm:col-span-2 pt-1 flex justify-end">
          <button type="submit" class="px-4 py-2 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-xs sm:text-sm font-extrabold shadow-xs transition cursor-pointer">
            💾 حفظ تعديل الحساب الحالي
          </button>
        </div>
      </form>
    `;
    manageContainer.insertBefore(profileCard, manageContainer.firstChild);
  }
}

// منع التعديل أو الحذف إذا كان الدور مشاهد فقط (viewer)
const _origSaveBookingRoleGuard = typeof saveBooking === "function" ? saveBooking : null;
if (_origSaveBookingRoleGuard) {
  saveBooking = async function() {
    if (normalizeAdminRole(currentAdminAccount?.role) === "viewer") {
      showToast("صلاحية حسابك الحالية (مشاهد) تسمح بالعرض فقط");
      return;
    }
    return _origSaveBookingRoleGuard.apply(this, arguments);
  };
}

const _origDeleteBookingRoleGuard = typeof deleteBooking === "function" ? deleteBooking : null;
if (_origDeleteBookingRoleGuard) {
  deleteBooking = async function() {
    if (normalizeAdminRole(currentAdminAccount?.role) === "viewer") {
      showToast("صلاحية حسابك الحالية (مشاهد) تسمح بالعرض فقط");
      return;
    }
    return _origDeleteBookingRoleGuard.apply(this, arguments);
  };
}



// =======================================================================
// نظام عروض الأسعار (Quote Builder + AI Itinerary + PDF Export + Net Price)
// =======================================================================
let ntQuotesList = [];
let ntActiveQuotePasteTarget = "flight"; // "flight" | "hotel" | "transfer"
let ntQuoteDraft = null;
let ntQuoteSearchQuery = "";

function ntCreateDefaultQuoteDraft() {
  return {
    id: "",
    quoteCode: "QT-" + Math.floor(1000 + Math.random() * 9000),
    customerName: "",
    customerPhone: "",
    destination: "",
    travelDates: "",
    adultsCount: 2,
    childrenCount: 0,
    currency: "ILS",
    // الطيران
    hasFlight: true,
    flightAirline: "",
    flightRoute: "",
    outboundDate: "",
    returnDate: "",
    flightDetails: "",
    baggageIncluded: true,
    baggageWeight: "23 كجم + حقيبة يد 8 كجم",
    flightSellPrice: "",
    flightNetPrice: "",
    flightImagePreview: "",
    // الفندق
    hasHotel: true,
    hotelName: "",
    hotelStars: "5 نجوم",
    hotelRoomType: "",
    hotelMeals: "شامل الإفطار",
    hotelCheckIn: "",
    hotelCheckOut: "",
    hotelNights: "",
    hotelSellPrice: "",
    hotelNetPrice: "",
    hotelImagePreview: "",
    // التوصيل (اختياري)
    hasTransfer: false,
    transferType: "توصيل خاص (مطار ⇄ فندق)",
    transferFrom: "",
    transferTo: "",
    transferNotes: "",
    transferSellPrice: "",
    transferNetPrice: "",
    transferImagePreview: "",
    // السعر الإجمالي والذكاء الاصطناعي
    useManualTotalSell: false,
    manualTotalSellPrice: "",
    aiFormattedItinerary: "",
    aiHighlightNotes: "",
    internalAdminNotes: ""
  };
}

function ntEnsureQuoteDraft() {
  if (!ntQuoteDraft) {
    ntQuoteDraft = ntCreateDefaultQuoteDraft();
  }
  return ntQuoteDraft;
}

function ntGetCurrencySymbol(code) {
  const c = String(code || "ILS").toUpperCase();
  if (c === "ILS") return "₪";
  if (c === "USD") return "$";
  if (c === "EUR") return "€";
  if (c === "GBP") return "£";
  if (c === "AED") return "د.إ";
  if (c === "JOD") return "د.أ";
  return c;
}

function ntParseNum(val) {
  const n = parseFloat(String(val ?? "").replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

function ntComputeQuoteTotals(q) {
  const d = q || ntEnsureQuoteDraft();
  const flightSell = d.hasFlight ? ntParseNum(d.flightSellPrice) : 0;
  const hotelSell = d.hasHotel ? ntParseNum(d.hotelSellPrice) : 0;
  const transferSell = d.hasTransfer ? ntParseNum(d.transferSellPrice) : 0;
  const sumSell = flightSell + hotelSell + transferSell;
  const totalSell = d.useManualTotalSell && ntParseNum(d.manualTotalSellPrice) > 0
    ? ntParseNum(d.manualTotalSellPrice)
    : sumSell;

  const flightNet = d.hasFlight ? ntParseNum(d.flightNetPrice) : 0;
  const hotelNet = d.hasHotel ? ntParseNum(d.hotelNetPrice) : 0;
  const transferNet = d.hasTransfer ? ntParseNum(d.transferNetPrice) : 0;
  const totalNet = flightNet + hotelNet + transferNet;
  const profit = totalSell - totalNet;

  return {
    flightSell,
    hotelSell,
    transferSell,
    totalSell,
    flightNet,
    hotelNet,
    transferNet,
    totalNet,
    profit
  };
}

async function ntLoadQuotesFromServer() {
  try {
    const res = await apiRequest("/api/quotes");
    ntQuotesList = Array.isArray(res?.quotes) ? res.quotes : [];
  } catch (err) {
    console.warn("Quotes fetch warning:", err?.message || err);
    ntQuotesList = [];
  }
  ntRenderSavedQuotesList();
}

function ntInjectAdminQuoteTabAndPanel() {
  const adminSec = document.getElementById("admin-section");
  if (!adminSec) return;

  // 1) شريط التبديل داخل قسم الإدارة: (إدارة الحجوزات | 💼 عرض سعر PDF)
  let switcherBar = document.getElementById("nt-admin-subview-switcher");
  if (!switcherBar) {
    switcherBar = document.createElement("div");
    switcherBar.id = "nt-admin-subview-switcher";
    switcherBar.className = "mb-5 flex flex-wrap items-center justify-between gap-3 bg-slate-900 text-white p-3 rounded-3xl border border-amber-400/30 shadow-md";
    switcherBar.innerHTML = `
      <div class="flex flex-wrap items-center gap-2">
        <button
          id="nt-admin-mode-bookings-btn"
          type="button"
          onclick="ntSwitchAdminSubView('bookings')"
          class="px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-black bg-amber-400 text-slate-950 shadow-xs transition cursor-pointer"
        >
          📋 إدارة الحجوزات
        </button>
        <button
          id="nt-admin-mode-quotes-btn"
          type="button"
          onclick="ntSwitchAdminSubView('quotes')"
          class="px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-black bg-white/10 hover:bg-white/20 text-white border border-white/15 transition cursor-pointer inline-flex items-center gap-1.5"
        >
          <span>💼 عرض سعر (PDF + ذكاء اصطناعي)</span>
          <span id="nt-quotes-tab-badge" class="px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-300 text-[11px] font-black">0</span>
        </button>
      </div>
      <div class="text-[11px] font-bold text-amber-200/90 px-2">
        🔒 سعر النت والربح يظهران للإدارة فقط ولا يظهران في ملف الزبون
      </div>
    `;
    adminSec.insertBefore(switcherBar, adminSec.firstChild);
  }

  // 2) حاوية قسم عروض الأسعار
  let quoteSection = document.getElementById("nt-admin-quotes-workspace");
  if (!quoteSection) {
    quoteSection = document.createElement("div");
    quoteSection.id = "nt-admin-quotes-workspace";
    quoteSection.className = "hidden space-y-6";
    switcherBar.insertAdjacentElement("afterend", quoteSection);
  }

  ntEnsureQuoteDraft();
  ntRenderQuoteBuilderWorkspace();
}

function ntSwitchAdminSubView(mode) {
  const adminSec = document.getElementById("admin-section");
  if (!adminSec) return;

  const switcherBar = document.getElementById("nt-admin-subview-switcher");
  const quoteWorkspace = document.getElementById("nt-admin-quotes-workspace");
  const btnBookings = document.getElementById("nt-admin-mode-bookings-btn");
  const btnQuotes = document.getElementById("nt-admin-mode-quotes-btn");

  Array.from(adminSec.children).forEach((child) => {
    if (child === switcherBar) return;
    if (child === quoteWorkspace) {
      if (mode === "quotes") {
        child.classList.remove("hidden");
      } else {
        child.classList.add("hidden");
      }
    } else {
      if (mode === "quotes") {
        child.classList.add("hidden");
      } else {
        child.classList.remove("hidden");
      }
    }
  });

  if (btnBookings && btnQuotes) {
    if (mode === "quotes") {
      btnQuotes.className = "px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-black bg-amber-400 text-slate-950 shadow-xs transition cursor-pointer inline-flex items-center gap-1.5";
      btnBookings.className = "px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-black bg-white/10 hover:bg-white/20 text-white border border-white/15 transition cursor-pointer";
      ntLoadQuotesFromServer();
    } else {
      btnBookings.className = "px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-black bg-amber-400 text-slate-950 shadow-xs transition cursor-pointer";
      btnQuotes.className = "px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-black bg-white/10 hover:bg-white/20 text-white border border-white/15 transition cursor-pointer inline-flex items-center gap-1.5";
    }
  }
}

function ntSetActiveQuotePasteTarget(target) {
  ntActiveQuotePasteTarget = target;
  ["flight", "hotel", "transfer"].forEach((t) => {
    const zone = document.getElementById(`nt-quote-paste-zone-${t}`);
    if (!zone) return;
    if (t === target) {
      zone.classList.add("ring-2", "ring-amber-400", "bg-amber-50/60", "border-amber-400");
      zone.classList.remove("border-dashed", "border-slate-300");
    } else {
      zone.classList.remove("ring-2", "ring-amber-400", "bg-amber-50/60", "border-amber-400");
      zone.classList.add("border-dashed", "border-slate-300");
    }
  });
}

function ntSyncQuoteDraftFromDom() {
  const d = ntEnsureQuoteDraft();
  const getVal = (id) => document.getElementById(id)?.value ?? "";
  const getChk = (id) => Boolean(document.getElementById(id)?.checked);

  if (!document.getElementById("nt-q-customer-name")) return d;

  d.customerName = getVal("nt-q-customer-name").trim();
  d.customerPhone = getVal("nt-q-customer-phone").trim();
  d.destination = getVal("nt-q-destination").trim();
  d.travelDates = getVal("nt-q-travel-dates").trim();
  d.adultsCount = parseInt(getVal("nt-q-adults"), 10) || 2;
  d.childrenCount = parseInt(getVal("nt-q-children"), 10) || 0;
  d.currency = getVal("nt-q-currency") || "ILS";

  // طيران
  d.hasFlight = getChk("nt-q-has-flight");
  d.flightAirline = getVal("nt-q-flight-airline").trim();
  d.flightRoute = getVal("nt-q-flight-route").trim();
  d.outboundDate = getVal("nt-q-outbound-date").trim();
  d.returnDate = getVal("nt-q-return-date").trim();
  d.flightDetails = getVal("nt-q-flight-details").trim();
  d.baggageIncluded = getVal("nt-q-baggage-included") === "yes";
  d.baggageWeight = getVal("nt-q-baggage-weight").trim();
  d.flightSellPrice = getVal("nt-q-flight-sell").trim();
  d.flightNetPrice = getVal("nt-q-flight-net").trim();

  // فندق
  d.hasHotel = getChk("nt-q-has-hotel");
  d.hotelName = getVal("nt-q-hotel-name").trim();
  d.hotelStars = getVal("nt-q-hotel-stars").trim();
  d.hotelRoomType = getVal("nt-q-hotel-room").trim();
  d.hotelMeals = getVal("nt-q-hotel-meals").trim();
  d.hotelCheckIn = getVal("nt-q-hotel-checkin").trim();
  d.hotelCheckOut = getVal("nt-q-hotel-checkout").trim();
  d.hotelNights = getVal("nt-q-hotel-nights").trim();
  d.hotelSellPrice = getVal("nt-q-hotel-sell").trim();
  d.hotelNetPrice = getVal("nt-q-hotel-net").trim();

  // توصيل
  d.hasTransfer = getChk("nt-q-has-transfer");
  d.transferType = getVal("nt-q-transfer-type").trim();
  d.transferFrom = getVal("nt-q-transfer-from").trim();
  d.transferTo = getVal("nt-q-transfer-to").trim();
  d.transferNotes = getVal("nt-q-transfer-notes").trim();
  d.transferSellPrice = getVal("nt-q-transfer-sell").trim();
  d.transferNetPrice = getVal("nt-q-transfer-net").trim();

  // الإجمالي والذكاء الاصطناعي
  d.useManualTotalSell = getChk("nt-q-use-manual-total");
  d.manualTotalSellPrice = getVal("nt-q-manual-total").trim();
  d.aiFormattedItinerary = getVal("nt-q-ai-itinerary").trim();
  d.aiHighlightNotes = getVal("nt-q-ai-notes").trim();
  d.internalAdminNotes = getVal("nt-q-internal-notes").trim();

  return d;
}

function ntRefreshQuotePriceSummary() {
  const d = ntSyncQuoteDraftFromDom();
  const totals = ntComputeQuoteTotals(d);
  const sym = ntGetCurrencySymbol(d.currency);

  const sellEl = document.getElementById("nt-q-summary-sell");
  const netEl = document.getElementById("nt-q-summary-net");
  const profitEl = document.getElementById("nt-q-summary-profit");

  if (sellEl) sellEl.textContent = `${totals.totalSell.toLocaleString("en-US")} ${sym}`;
  if (netEl) netEl.textContent = `${totals.totalNet.toLocaleString("en-US")} ${sym}`;
  if (profitEl) {
    profitEl.textContent = `${totals.profit >= 0 ? "+" : ""}${totals.profit.toLocaleString("en-US")} ${sym}`;
    profitEl.className = totals.profit >= 0
      ? "text-lg font-black text-emerald-400"
      : "text-lg font-black text-rose-400";
  }
}

function ntToggleQuoteBaggageFields() {
  const sel = document.getElementById("nt-q-baggage-included");
  const weightInput = document.getElementById("nt-q-baggage-weight");
  if (!sel || !weightInput) return;
  if (sel.value === "yes") {
    weightInput.disabled = false;
    if (!weightInput.value.trim() || weightInput.value === "بدون حقائب شحن (حقيبة يد فقط)") {
      weightInput.value = "23 كجم + حقيبة يد 8 كجم";
    }
  } else {
    weightInput.value = "بدون حقائب شحن (حقيبة يد فقط)";
  }
  ntSyncQuoteDraftFromDom();
}

function ntTriggerQuoteFileUpload(targetType) {
  ntSetActiveQuotePasteTarget(targetType);
  const input = document.getElementById("nt-quote-hidden-file-input");
  if (input) {
    input.dataset.targetType = targetType;
    input.value = "";
    input.click();
  }
}

async function ntHandleQuoteImageOrFile(file, targetType) {
  if (!file) return;
  ntSyncQuoteDraftFromDom();
  const d = ntEnsureQuoteDraft();
  const statusEl = document.getElementById("nt-quote-extract-banner");
  const statusText = document.getElementById("nt-quote-extract-banner-text");

  const labelMap = {
    flight: "تذكرة الطيران",
    hotel: "حجز الفندق",
    transfer: "حجز التوصيل"
  };

  if (statusEl) statusEl.classList.remove("hidden");
  if (statusText) statusText.textContent = `🤖 جاري تحليل صورة/ملف ${labelMap[targetType] || ""} بالذكاء الاصطناعي...`;

  try {
    const dataUrl = await ntFileToDataUrl(file);
    if (String(file.type || "").startsWith("image/")) {
      if (targetType === "flight") d.flightImagePreview = dataUrl;
      if (targetType === "hotel") d.hotelImagePreview = dataUrl;
      if (targetType === "transfer") d.transferImagePreview = dataUrl;
    }

    const base64Data = await fileToBase64Data(file);
    const mimeType = file.type || (file.name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "image/png");

    let prompt = "";
    if (targetType === "flight") {
      prompt = `استخرج بيانات عرض سعر الطيران من الصورة بدقة وأرجع JSON فقط بدون أي نص إضافي:
{
  "airline": "اسم شركة الطيران",
  "route": "المسار مثل تل أبيب ⇄ باتومي",
  "destination": "المدينة الوجهة النهائية بالعربية",
  "outboundDate": "تاريخ ووقت الذهاب",
  "returnDate": "تاريخ ووقت العودة",
  "flightDetails": "ملخص أرقام الرحلات والتوقفات إن وجدت",
  "baggageIncluded": true,
  "baggageWeight": "وزن الحقائب المشمول مثل 23 كجم + 8 كجم يد أو اكتب بدون حقائب",
  "price": "السعر الظاهر في الصورة كرقم فقط إن وجد"
}`;
    } else if (targetType === "hotel") {
      prompt = `استخرج بيانات عرض سعر الفندق من الصورة بدقة وأرجع JSON فقط بدون أي نص إضافي:
{
  "hotelName": "اسم الفندق",
  "destination": "المدينة بالعربية",
  "stars": "عدد النجوم مثل 5 نجوم",
  "roomType": "نوع الغرفة",
  "meals": "نظام الوجبات مثل شامل الإفطار أو نصف إقامة أو بدون وجبات",
  "checkIn": "تاريخ الدخول",
  "checkOut": "تاريخ الخروج",
  "nights": "عدد الليالي مثل 5 ليالي",
  "price": "السعر الظاهر في الصورة كرقم فقط إن وجد"
}`;
    } else {
      prompt = `استخرج بيانات التوصيل والمواصلات من الصورة بدقة وأرجع JSON فقط بدون أي نص إضافي:
{
  "transferType": "نوع السيارة أو الخدمة مثل سيارة خاصة VIP",
  "fromLocation": "نقطة الانطلاق",
  "toLocation": "نقطة الوصول",
  "notes": "تفاصيل التوصيل ذهاب وعودة أو عدد الركاب",
  "price": "السعر الظاهر في الصورة كرقم فقط إن وجد"
}`;
    }

    const result = await callGeminiApi({
      contents: [
        {
          role: "user",
          parts: [
            { text: prompt },
            { inlineData: { mimeType, data: base64Data } }
          ]
        }
      ],
      generationConfig: { responseMimeType: "application/json" }
    });

    const parsed = parseJsonLoose(extractGeminiText(result));
    if (parsed && typeof parsed === "object") {
      if (targetType === "flight") {
        d.hasFlight = true;
        if (parsed.airline) d.flightAirline = String(parsed.airline).trim();
        if (parsed.route) d.flightRoute = String(parsed.route).trim();
        if (parsed.destination && !d.destination) d.destination = String(parsed.destination).trim();
        if (parsed.outboundDate) d.outboundDate = String(parsed.outboundDate).trim();
        if (parsed.returnDate) d.returnDate = String(parsed.returnDate).trim();
        if (parsed.flightDetails) d.flightDetails = String(parsed.flightDetails).trim();
        if (typeof parsed.baggageIncluded === "boolean") d.baggageIncluded = parsed.baggageIncluded;
        if (parsed.baggageWeight) d.baggageWeight = String(parsed.baggageWeight).trim();
        if (parsed.price && !d.flightNetPrice) d.flightNetPrice = String(parsed.price).replace(/[^\d.]/g, "");
        if (d.outboundDate && d.returnDate && !d.travelDates) {
          d.travelDates = `${d.outboundDate} — ${d.returnDate}`;
        }
      } else if (targetType === "hotel") {
        d.hasHotel = true;
        if (parsed.hotelName) d.hotelName = String(parsed.hotelName).trim();
        if (parsed.destination && !d.destination) d.destination = String(parsed.destination).trim();
        if (parsed.stars) d.hotelStars = String(parsed.stars).includes("نجم") ? String(parsed.stars).trim() : `${parsed.stars} نجوم`;
        if (parsed.roomType) d.hotelRoomType = String(parsed.roomType).trim();
        if (parsed.meals) d.hotelMeals = String(parsed.meals).trim();
        if (parsed.checkIn) d.hotelCheckIn = String(parsed.checkIn).trim();
        if (parsed.checkOut) d.hotelCheckOut = String(parsed.checkOut).trim();
        if (parsed.nights) d.hotelNights = String(parsed.nights).trim();
        if (parsed.price && !d.hotelNetPrice) d.hotelNetPrice = String(parsed.price).replace(/[^\d.]/g, "");
      } else {
        d.hasTransfer = true;
        if (parsed.transferType) d.transferType = String(parsed.transferType).trim();
        if (parsed.fromLocation) d.transferFrom = String(parsed.fromLocation).trim();
        if (parsed.toLocation) d.transferTo = String(parsed.toLocation).trim();
        if (parsed.notes) d.transferNotes = String(parsed.notes).trim();
        if (parsed.price && !d.transferNetPrice) d.transferNetPrice = String(parsed.price).replace(/[^\d.]/g, "");
      }
      showToast(`✅ تم استخراج بيانات ${labelMap[targetType] || ""} بنجاح`);
    } else {
      showToast("تم إرفاق الصورة — يمكنك إكمال البيانات يدوياً");
    }
  } catch (err) {
    console.error("Quote extract error:", err);
    showToast("حدث خطأ أثناء تحليل الصورة، تم حفظ المعاينة ويمكنك التعبئة يدوياً");
  } finally {
    if (statusEl) statusEl.classList.add("hidden");
    ntRenderQuoteBuilderWorkspace();
  }
}

async function ntGenerateAiItineraryForQuote() {
  const d = ntSyncQuoteDraftFromDom();
  const totals = ntComputeQuoteTotals(d);
  const sym = ntGetCurrencySymbol(d.currency);

  const btn = document.getElementById("nt-q-ai-generate-btn");
  const origHtml = btn ? btn.innerHTML : "";
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = "⏳ جاري تنسيق برنامج الرحلة بالذكاء الاصطناعي...";
  }

  const prompt = `أنت خبير سياحة وتصميم عروض أسعار في وكالة السفر "ندلان تورز (NADLAN TOURS)".
رتّب تفاصيل عرض السعر التالي بأسلوب احترافي جذاب ومقنع للزبون باللغة العربية الفصحى الراقية (بدون ذكر أي تكلفة صافية أو سعر نت نهائياً!):
- اسم الزبون: ${d.customerName || "ضيفنا الكريم"}
- الوجهة: ${d.destination || "وجهة مميزة"}
- التواريخ: ${d.travelDates || `${d.outboundDate} إلى ${d.returnDate}`}
- عدد المسافرين: ${d.adultsCount} بالغين${d.childrenCount > 0 ? ` و ${d.childrenCount} أطفال` : ""}
- الطيران: ${d.hasFlight ? `${d.flightAirline || "طيران"} | المسار: ${d.flightRoute || "—"} | الذهاب: ${d.outboundDate || "—"} | العودة: ${d.returnDate || "—"} | الحقائب: ${d.baggageIncluded ? `شامل (${d.baggageWeight})` : "بدون حقائب شحن (حقيبة يد فقط)"} | تفاصيل: ${d.flightDetails || "—"}` : "غير مشمول"}
- الفندق: ${d.hasHotel ? `${d.hotelName || "فندق"} (${d.hotelStars}) | الغرفة: ${d.hotelRoomType || "قياسية"} | الوجبات: ${d.hotelMeals || "—"} | الدخول: ${d.hotelCheckIn || "—"} | الخروج: ${d.hotelCheckOut || "—"} | المدة: ${d.hotelNights || "—"}` : "غير مشمول"}
- التوصيل: ${d.hasTransfer ? `${d.transferType} من ${d.transferFrom || "المطار"} إلى ${d.transferTo || "الفندق"} (${d.transferNotes || ""})` : "غير مشمول"}
- السعر الإجمالي للزبون: ${totals.totalSell} ${sym}

أرجع JSON فقط بالشكل التالي:
{
  "itinerarySummary": "نص منظم في نقاط واضحة وجذابة يصف خط سير الرحلة من الإقلاع وحتى العودة ومزايا الباقة",
  "closingNote": "جملة ترحيبية ختامية احترافية باسم ندلان تورز تدعو الزبون لتأكيد الحجز"
}`;

  try {
    const result = await callGeminiApi({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: "application/json" }
    });
    const parsed = parseJsonLoose(extractGeminiText(result));
    if (parsed?.itinerarySummary) {
      d.aiFormattedItinerary = String(parsed.itinerarySummary).trim();
      if (parsed.closingNote) {
        d.aiHighlightNotes = String(parsed.closingNote).trim();
      }
      ntRenderQuoteBuilderWorkspace();
      showToast("✨ تم تنسيق برنامج الرحلة بالذكاء الاصطناعي بنجاح");
    } else {
      showToast("تعذر توليد النص تلقائياً، يمكنك كتابته يدوياً");
    }
  } catch (err) {
    console.error("AI itinerary error:", err);
    showToast("حدث خطأ أثناء الاتصال بالذكاء الاصطناعي");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = origHtml;
    }
  }
}

async function ntSaveCurrentQuote() {
  const d = ntSyncQuoteDraftFromDom();
  if (!d.customerName) {
    showToast("يرجى إدخال اسم الزبون أولاً");
    document.getElementById("nt-q-customer-name")?.focus();
    return null;
  }

  const totals = ntComputeQuoteTotals(d);
  const creatorLabel = currentAdminAccount?.displayName || currentAdminAccount?.username || "الإدارة";
  const quotePayload = {
    ...d,
    id: d.id || ("q-" + Date.now()),
    quoteCode: d.quoteCode || ("QT-" + Math.floor(1000 + Math.random() * 9000)),
    computedTotals: totals,
    createdBy: d.createdBy || creatorLabel,
    updatedBy: creatorLabel
  };

  try {
    const res = await apiRequest("/api/quotes", {
      method: "POST",
      body: JSON.stringify(quotePayload)
    });
    const saved = res?.quote || quotePayload;
    ntQuoteDraft = saved;

    const idx = ntQuotesList.findIndex((item) => item.id === saved.id);
    if (idx !== -1) ntQuotesList[idx] = saved;
    else ntQuotesList.unshift(saved);

    ntRenderQuoteBuilderWorkspace();
    showToast(`💾 تم حفظ عرض السعر (${saved.quoteCode}) وسعر النت في قاعدة البيانات`);
    return saved;
  } catch (err) {
    console.error("Quote save failed:", err);
    showToast(err.message || "تعذر حفظ عرض السعر في قاعدة البيانات");
    return null;
  }
}

function ntEditSavedQuote(quoteId) {
  const found = ntQuotesList.find((q) => q.id === quoteId);
  if (!found) return;
  ntQuoteDraft = JSON.parse(JSON.stringify(found));
  ntRenderQuoteBuilderWorkspace();
  window.scrollTo({ top: 0, behavior: "smooth" });
  showToast(`تم تحميل عرض السعر ${found.quoteCode} للتعديل`);
}

function ntResetNewQuote() {
  ntQuoteDraft = ntCreateDefaultQuoteDraft();
  ntRenderQuoteBuilderWorkspace();
  showToast("تم فتح نموذج عرض سعر جديد");
}

async function ntDeleteSavedQuote(quoteId) {
  try {
    await apiRequest(`/api/quotes/${encodeURIComponent(quoteId)}`, { method: "DELETE" });
    ntQuotesList = ntQuotesList.filter((q) => q.id !== quoteId);
    if (ntQuoteDraft?.id === quoteId) {
      ntQuoteDraft = ntCreateDefaultQuoteDraft();
    }
    ntRenderQuoteBuilderWorkspace();
    showToast("🗑️ تم حذف عرض السعر");
  } catch (err) {
    showToast(err.message || "تعذر حذف عرض السعر");
  }
}

function ntGetNadlanLogoSvgDataUri() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="68" viewBox="0 0 220 68">
    <defs>
      <linearGradient id="g1" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#0f172a"/>
        <stop offset="100%" stop-color="#1e3a8a"/>
      </linearGradient>
      <linearGradient id="gold" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#fbbf24"/>
        <stop offset="100%" stop-color="#d97706"/>
      </linearGradient>
    </defs>
    <rect x="2" y="4" width="60" height="60" rx="16" fill="url(#g1)" stroke="#fbbf24" stroke-width="2.5"/>
    <path d="M18 42 L46 24 L37 44 L31 37 L24 43 L25 35 Z" fill="url(#gold)"/>
    <text x="32" y="57" font-family="Arial, sans-serif" font-size="11" font-weight="900" fill="#ffffff" text-anchor="middle" letter-spacing="1.5">NT</text>
    <text x="74" y="31" font-family="Arial, sans-serif" font-size="18" font-weight="900" fill="#0f172a" letter-spacing="0.5">NADLAN TOURS</text>
    <text x="74" y="51" font-family="Arial, sans-serif" font-size="14" font-weight="800" fill="#b45309">ندلان تورز للسياحة والسفر</text>
  </svg>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

function ntGetDestinationBackdropSvg(destination) {
  const value = String(destination || "").toLowerCase();
  let landmark = "";
  if (/دبي|dubai|الإمارات|uae/.test(value)) {
    landmark = `<path d="M390 610 L420 610 L425 390 L438 390 L444 610 L466 610 L460 330 L472 330 L478 610 L495 610 L486 250 L500 250 L508 610 L524 610 L512 150 L527 150 L535 610 L550 610 L535 65 L545 65 L555 610 L575 610 L560 340 L574 340 L585 610 L610 610 L610 700 L390 700 Z" fill="#0f3b70"/><path d="M535 65 L540 8 L545 65" fill="none" stroke="#0f3b70" stroke-width="5"/>`;
  } else if (/باريس|paris|فرنسا|france/.test(value)) {
    landmark = `<path d="M450 650 L480 650 L465 520 L495 520 L475 430 L505 430 L485 340 L515 340 L500 290 L535 290 L520 250 L550 250 L535 220 L565 220 L550 190 L580 190 L560 165 L595 165 L570 145 L610 145 L580 125 L625 125 L595 110 L640 110 L615 650 Z" fill="#0f3b70"/>`;
  } else if (/لندن|london|بريطانيا|uk/.test(value)) {
    landmark = `<path d="M430 650 V300 H470 V260 H490 V220 H510 V260 H530 V300 H570 V650 Z" fill="#0f3b70"/><path d="M485 220 V170 H515 V220 M475 170 H525 M450 340 H550 M450 430 H550 M450 520 H550" stroke="#fff" stroke-width="9" fill="none"/><circle cx="500" cy="390" r="25" fill="#fff"/><path d="M500 390 L500 370 M500 390 L515 400" stroke="#0f3b70" stroke-width="5"/>`;
  } else if (/اسطنبول|إسطنبول|istanbul|تركيا|turkey/.test(value)) {
    landmark = `<path d="M390 650 V390 Q500 210 610 390 V650 Z" fill="#0f3b70"/><path d="M420 390 Q500 270 580 390 M480 270 V220 H520 V270 M500 220 V175 M390 410 H610" fill="none" stroke="#0f3b70" stroke-width="13"/><path d="M455 650 V470 Q500 420 545 470 V650" fill="#fff" opacity=".45"/>`;
  } else {
    landmark = `<path d="M350 650 V430 H410 V360 H465 V460 H510 V300 H570 V400 H630 V650 Z" fill="#0f3b70"/><path d="M375 470 H390 M430 400 H445 M530 345 H550 M590 445 H610" stroke="#fff" stroke-width="9"/>`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="700" viewBox="0 0 1000 700"><defs><linearGradient id="sky" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#dbeafe"/><stop offset="1" stop-color="#f8fafc"/></linearGradient></defs><rect width="1000" height="700" fill="url(#sky)"/><circle cx="790" cy="150" r="85" fill="#fbbf24" opacity=".25"/><path d="M0 610 Q250 560 500 610 T1000 600 V700 H0Z" fill="#bfdbfe"/>${landmark}<path d="M0 650 H1000" stroke="#1e3a8a" stroke-width="7" opacity=".35"/></svg>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

async function ntExportQuoteAsPdf(quoteObjOverride = null) {
  const d = quoteObjOverride || ntSyncQuoteDraftFromDom();
  if (!d.customerName) {
    showToast("يرجى إدخال اسم الزبون قبل تصدير ملف PDF");
    return;
  }

  // افتح نافذة الطباعة فور ضغط المستخدم وقبل أي await؛ Safari على iPhone
  // يمنع غالباً النوافذ المنبثقة التي تُفتح بعد انتهاء عملية async.
  const printWin = window.open("about:blank", "_blank");
  if (!printWin) {
    showToast("اسمحي بفتح النوافذ المنبثقة لهذا الموقع ثم أعيدي إصدار PDF");
    return;
  }
  printWin.document.write("<!doctype html><html lang='ar' dir='rtl'><meta charset='utf-8'><title>جاري تجهيز الملف</title><body style='font-family:Arial;padding:30px;text-align:center'>جاري تجهيز ملف PDF…</body></html>");

  // حفظ تلقائي في قاعدة البيانات (بما في ذلك سعر النت المخفي) قبل التصدير
  if (!quoteObjOverride) {
    try {
      await ntSaveCurrentQuote();
    } catch (saveError) {
      printWin.close();
      showToast(saveError.message || "تعذر حفظ العرض قبل إصدار PDF");
      return;
    }
  }

  const totals = ntComputeQuoteTotals(d);
  const sym = ntGetCurrencySymbol(d.currency);
  const logoSrc = document.querySelector("header img")?.src || ntGetNadlanLogoSvgDataUri();
  const destinationBackdrop = ntGetDestinationBackdropSvg(d.destination);
  const todayFormatted = new Date().toLocaleDateString("ar-EG", {
    year: "numeric",
    month: "long",
    day: "numeric"
  });

  const itineraryHtml = (d.aiFormattedItinerary || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => `<div style="margin-bottom:6px; line-height:1.7;">${escapeHtml(line)}</div>`)
    .join("");

  // ملاحظة أمنية حاسمة: هذا القالب مخصص للزبون فقط — ممنوع منعاً باتاً تضمين flightNetPrice أو hotelNetPrice أو transferNetPrice أو profit!
  const pdfHtml = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>عرض سعر - ${escapeHtml(d.customerName)} - ندلان تورز</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&display=swap');
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Cairo', Arial, sans-serif;
      background: #f1f5f9;
      color: #0f172a;
      padding: 20px;
      direction: rtl;
    }
    @page { size: A4; margin: 10mm; }
    html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .sheet {
      position: relative;
      isolation: isolate;
      max-width: 820px;
      margin: 0 auto;
      background: #ffffff;
      border-radius: 20px;
      overflow: hidden;
      box-shadow: 0 12px 35px rgba(15, 23, 42, 0.12);
      border: 1px solid #e2e8f0;
    }
    .destination-watermark {
      position: absolute;
      z-index: 0;
      top: 190px;
      left: 0;
      right: 0;
      height: 470px;
      opacity: .11;
      pointer-events: none;
      background: url("${destinationBackdrop}") center center / contain no-repeat;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .sheet > :not(.destination-watermark) { position: relative; z-index: 1; }
    .header {
      background: linear-gradient(135deg, #0f172a 0%, #1e3a8a 100%);
      color: #ffffff;
      padding: 26px 32px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      border-bottom: 4px solid #f59e0b;
    }
    .brand-box {
      display: flex;
      align-items: center;
      gap: 14px;
    }
    .logo-wrap {
      background: #ffffff;
      padding: 8px 14px;
      border-radius: 14px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .logo-wrap img {
      height: 46px;
      width: auto;
      object-fit: contain;
    }
    .quote-badge {
      text-align: left;
    }
    .quote-badge .tag {
      display: inline-block;
      background: #fbbf24;
      color: #0f172a;
      font-weight: 900;
      font-size: 13px;
      padding: 4px 14px;
      border-radius: 999px;
      margin-bottom: 6px;
    }
    .quote-badge .meta {
      font-size: 12px;
      color: #e2e8f0;
      font-weight: 700;
    }
    .body {
      padding: 28px 32px;
    }
    .client-bar {
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-right: 5px solid #1e3a8a;
      border-radius: 14px;
      padding: 16px 20px;
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 12px;
      margin-bottom: 22px;
    }
    .client-item span {
      display: block;
      font-size: 11px;
      color: #64748b;
      font-weight: 700;
    }
    .client-item strong {
      font-size: 14px;
      color: #0f172a;
      font-weight: 900;
    }
    .section {
      border: 1px solid #e2e8f0;
      border-radius: 16px;
      padding: 18px 20px;
      margin-bottom: 16px;
      background: #ffffff;
      page-break-inside: avoid;
    }
    .section-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      border-bottom: 1px solid #f1f5f9;
      padding-bottom: 10px;
      margin-bottom: 12px;
    }
    .section-title {
      font-size: 15px;
      font-weight: 900;
      color: #1e3a8a;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .pill-baggage-yes {
      background: #dcfce7;
      color: #166534;
      border: 1px solid #86efac;
      padding: 3px 12px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 800;
    }
    .pill-baggage-no {
      background: #fef3c7;
      color: #92400e;
      border: 1px solid #fcd34d;
      padding: 3px 12px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 800;
    }
    .grid-2 {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 10px 18px;
      font-size: 13px;
    }
    .kv {
      background: #f8fafc;
      padding: 9px 12px;
      border-radius: 10px;
      border: 1px solid #f1f5f9;
    }
    .kv span {
      display: block;
      font-size: 11px;
      color: #64748b;
      font-weight: 700;
    }
    .kv strong {
      color: #0f172a;
      font-weight: 800;
    }
    .ai-box {
      background: linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%);
      border: 1px solid #f59e0b;
      border-radius: 16px;
      padding: 18px 20px;
      margin-bottom: 18px;
      page-break-inside: avoid;
    }
    .ai-box h3 {
      font-size: 15px;
      font-weight: 900;
      color: #92400e;
      margin-bottom: 10px;
    }
    .total-box {
      background: linear-gradient(135deg, #0f172a 0%, #1e3a8a 100%);
      color: #ffffff;
      border-radius: 18px;
      padding: 20px 26px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      border: 2px solid #f59e0b;
      margin-top: 10px;
      page-break-inside: avoid;
    }
    .total-box .label {
      font-size: 14px;
      color: #fde68a;
      font-weight: 800;
    }
    .total-box .sub {
      font-size: 12px;
      color: #cbd5e1;
      margin-top: 2px;
    }
    .total-box .amount {
      font-size: 28px;
      font-weight: 900;
      color: #fbbf24;
      direction: ltr;
    }
    .footer {
      background: #f8fafc;
      border-top: 1px solid #e2e8f0;
      padding: 16px 32px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 12px;
      color: #475569;
      font-weight: 700;
    }
    .print-actions {
      max-width: 820px;
      margin: 0 auto 14px auto;
      display: flex;
      justify-content: flex-end;
      gap: 10px;
    }
    .print-btn {
      background: #1e3a8a;
      color: #ffffff;
      border: none;
      padding: 10px 20px;
      border-radius: 12px;
      font-family: 'Cairo', sans-serif;
      font-weight: 800;
      font-size: 13px;
      cursor: pointer;
    }
    @media print {
      body { background: #ffffff; padding: 0; }
      .sheet { box-shadow: none; border: none; border-radius: 0; max-width: 100%; }
      .print-actions { display: none !important; }
    }
  </style>
</head>
<body>
  <div class="print-actions">
    <button class="print-btn" onclick="window.print()">🖨️ حفظ / طباعة كملف PDF</button>
    <span style="font-size:12px;color:#475569;align-self:center">على iPhone: مشاركة ← طباعة ← كبّري المعاينة بإصبعين ← مشاركة ← حفظ في الملفات</span>
  </div>

  <div class="sheet">
    <div class="destination-watermark" aria-hidden="true"></div>
    <div class="header">
      <div class="brand-box">
        <div class="logo-wrap">
          <img src="${escapeHtml(logoSrc)}" alt="NADLAN TOURS" />
        </div>
        <div>
          <div style="font-size: 20px; font-weight: 900; letter-spacing: 0.5px;">NADLAN TOURS</div>
          <div style="font-size: 12px; color: #fde68a; font-weight: 700;">ندلان تورز — للسياحة والسفر والعطلات</div>
        </div>
      </div>
      <div class="quote-badge">
        <div class="tag">عرض سعر سياحي</div>
        <div class="meta">رقم العرض: ${escapeHtml(d.quoteCode)}</div>
        <div class="meta">التاريخ: ${escapeHtml(todayFormatted)}</div>
      </div>
    </div>

    <div class="body">
      <div class="client-bar">
        <div class="client-item">
          <span>مُعدّ خصيصاً للسيد/ة</span>
          <strong>${escapeHtml(d.customerName)}</strong>
        </div>
        <div class="client-item">
          <span>الوجهة السياحية</span>
          <strong>${escapeHtml(d.destination || "حسب البرنامج")}</strong>
        </div>
        <div class="client-item">
          <span>عدد المسافرين والتواريخ</span>
          <strong>${d.adultsCount} بالغين${d.childrenCount > 0 ? ` + ${d.childrenCount} أطفال` : ""}${d.travelDates ? ` • ${escapeHtml(d.travelDates)}` : ""}</strong>
        </div>
      </div>

      ${d.hasFlight ? `
      <div class="section">
        <div class="section-head">
          <div class="section-title">✈️ تفاصيل تذاكر الطيران</div>
          <span class="${d.baggageIncluded ? "pill-baggage-yes" : "pill-baggage-no"}">
            ${d.baggageIncluded ? `🧳 شامل الحقائب: ${escapeHtml(d.baggageWeight || "23 كجم")}` : "🎒 غير شامل حقائب الشحن (حقيبة يد فقط)"}
          </span>
        </div>
        <div class="grid-2">
          <div class="kv"><span>شركة الطيران</span><strong>${escapeHtml(d.flightAirline || "طيران دولي")}</strong></div>
          <div class="kv"><span>خط السير</span><strong>${escapeHtml(d.flightRoute || d.destination || "—")}</strong></div>
          <div class="kv"><span>موعد الذهاب</span><strong>${escapeHtml(d.outboundDate || "—")}</strong></div>
          <div class="kv"><span>موعد العودة</span><strong>${escapeHtml(d.returnDate || "—")}</strong></div>
          ${d.flightDetails ? `<div class="kv" style="grid-column: span 2;"><span>ملاحظات وتفاصيل الرحلة</span><strong>${escapeHtml(d.flightDetails)}</strong></div>` : ""}
        </div>
      </div>
      ` : ""}

      ${d.hasHotel ? `
      <div class="section">
        <div class="section-head">
          <div class="section-title">🏨 الإقامة الفندقية</div>
          <span style="background:#eef2ff; color:#1e3a8a; padding:3px 12px; border-radius:999px; font-size:12px; font-weight:800;">
            ${escapeHtml(d.hotelStars || "5 نجوم")} ${d.hotelNights ? `• ${escapeHtml(d.hotelNights)}` : ""}
          </span>
        </div>
        <div class="grid-2">
          <div class="kv"><span>اسم الفندق</span><strong>${escapeHtml(d.hotelName || "فندق مختار")}</strong></div>
          <div class="kv"><span>نوع الغرفة والوجبات</span><strong>${escapeHtml(d.hotelRoomType || "غرفة قياسية")} — ${escapeHtml(d.hotelMeals || "شامل الإفطار")}</strong></div>
          <div class="kv"><span>تاريخ الدخول (Check-in)</span><strong>${escapeHtml(d.hotelCheckIn || "—")}</strong></div>
          <div class="kv"><span>تاريخ الخروج (Check-out)</span><strong>${escapeHtml(d.hotelCheckOut || "—")}</strong></div>
        </div>
      </div>
      ` : ""}

      ${d.hasTransfer ? `
      <div class="section">
        <div class="section-head">
          <div class="section-title">🚐 خدمة التوصيل والمواصلات</div>
          <span style="background:#fef3c7; color:#92400e; padding:3px 12px; border-radius:999px; font-size:12px; font-weight:800;">مشمول في العرض</span>
        </div>
        <div class="grid-2">
          <div class="kv"><span>نوع الخدمة</span><strong>${escapeHtml(d.transferType || "توصيل خاص")}</strong></div>
          <div class="kv"><span>المسار</span><strong>${escapeHtml(d.transferFrom || "المطار")} ➔ ${escapeHtml(d.transferTo || "الفندق")}</strong></div>
          ${d.transferNotes ? `<div class="kv" style="grid-column: span 2;"><span>تفاصيل التوصيل</span><strong>${escapeHtml(d.transferNotes)}</strong></div>` : ""}
        </div>
      </div>
      ` : ""}

      ${itineraryHtml ? `
      <div class="ai-box">
        <h3>✨ برنامج الرحلة المنسّق</h3>
        <div style="font-size: 13px; color: #1e293b; font-weight: 600;">
          ${itineraryHtml}
        </div>
        ${d.aiHighlightNotes ? `<div style="margin-top:10px; padding-top:8px; border-top:1px dashed #d97706; font-size:12.5px; font-weight:800; color:#92400e;">${escapeHtml(d.aiHighlightNotes)}</div>` : ""}
      </div>
      ` : ""}

      <div class="total-box">
        <div>
          <div class="label">السعر الإجمالي للباقة الكاملة</div>
          <div class="sub">يشمل كافة الخدمات الموضحة أعلاه • الأسعار خاضعة للتوافر لحين تثبيت الحجز</div>
        </div>
        <div class="amount">${totals.totalSell.toLocaleString("en-US")} ${escapeHtml(sym)}</div>
      </div>
    </div>

    <div class="footer">
      <div>ندلان تورز (NADLAN TOURS) — نتمنى لكم رحلة سعيدة وممتعة ✈️</div>
      <div>رقم المرجع: ${escapeHtml(d.quoteCode)}</div>
    </div>
  </div>

  <script>
    // لا نستدعي print تلقائياً: Safari على iOS قد يعلّق نافذة PDF
    // أو يتجاهل نافذة الطباعة قبل اكتمال تحميل الخطوط والصور.
    window.addEventListener("load", function() {
      document.documentElement.classList.add("pdf-ready");
    });
  </script>
</body>
</html>`;

  printWin.document.open();
  printWin.document.write(pdfHtml);
  printWin.document.close();
  showToast("📄 تم تجهيز العرض. اضغطي زر (حفظ / طباعة كملف PDF) داخل الصفحة");
}

function ntRenderQuoteBuilderWorkspace() {
  const container = document.getElementById("nt-admin-quotes-workspace");
  if (!container) return;

  const d = ntEnsureQuoteDraft();
  const totals = ntComputeQuoteTotals(d);
  const sym = ntGetCurrencySymbol(d.currency);

  const badge = document.getElementById("nt-quotes-tab-badge");
  if (badge) badge.textContent = String(ntQuotesList.length);

  container.innerHTML = `
    <input id="nt-quote-hidden-file-input" type="file" accept="image/*,.pdf" class="hidden" onchange="ntHandleQuoteImageOrFile(this.files[0], this.dataset.targetType || 'flight')" />

    <div class="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <!-- العمود الأيمن: نموذج بناء عرض السعر -->
      <div class="lg:col-span-8 space-y-5">
        <div class="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-5">
          <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div>
              <h2 class="text-lg sm:text-xl font-black text-slate-900">💼 إنشاء عرض سعر احترافي (PDF)</h2>
              <p class="text-xs font-bold text-slate-500">الصق صورة الطيران أو الفندق أو التوصيل (Ctrl+V) وسيقوم الذكاء الاصطناعي باستخراج البيانات وتنسيق العرض</p>
            </div>
            <div class="flex items-center gap-2">
              <span class="px-3 py-1 rounded-full bg-brand-100 text-brand-900 text-xs font-black">${escapeHtml(d.quoteCode)}</span>
              <button type="button" onclick="ntResetNewQuote()" class="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-extrabold cursor-pointer">
                + عرض جديد
              </button>
            </div>
          </div>

          <div id="nt-quote-extract-banner" class="hidden rounded-2xl bg-amber-50 border border-amber-300 px-4 py-3 text-xs font-black text-amber-950 flex items-center gap-2">
            <span class="animate-spin">⏳</span>
            <span id="nt-quote-extract-banner-text">جاري تحليل الصورة...</span>
          </div>

          <!-- بيانات الزبون الأساسية -->
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label class="block text-xs font-extrabold text-slate-700 mb-1">اسم الزبون *</label>
              <input id="nt-q-customer-name" type="text" value="${escapeHtml(d.customerName)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="مثال: محمد أحمد" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs sm:text-sm font-bold" />
            </div>
            <div>
              <label class="block text-xs font-extrabold text-slate-700 mb-1">الوجهة السياحية</label>
              <input id="nt-q-destination" type="text" value="${escapeHtml(d.destination)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="مثال: باتومي / إسطنبول / دبي" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs sm:text-sm font-bold" />
            </div>
            <div>
              <label class="block text-xs font-extrabold text-slate-700 mb-1">العملة</label>
              <select id="nt-q-currency" onchange="ntRefreshQuotePriceSummary()" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs sm:text-sm font-extrabold bg-white">
                <option value="ILS" ${d.currency === "ILS" ? "selected" : ""}>شيكل (₪ ILS)</option>
                <option value="USD" ${d.currency === "USD" ? "selected" : ""}>دولار ($ USD)</option>
                <option value="EUR" ${d.currency === "EUR" ? "selected" : ""}>يورو (€ EUR)</option>
              </select>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label class="block text-xs font-extrabold text-slate-700 mb-1">تواريخ السفر</label>
              <input id="nt-q-travel-dates" type="text" value="${escapeHtml(d.travelDates)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="2026-12-10 إلى 2026-12-15" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs sm:text-sm font-bold" />
            </div>
            <div>
              <label class="block text-xs font-extrabold text-slate-700 mb-1">عدد البالغين</label>
              <input id="nt-q-adults" type="number" min="1" value="${d.adultsCount}" oninput="ntSyncQuoteDraftFromDom()" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs sm:text-sm font-bold" />
            </div>
            <div>
              <label class="block text-xs font-extrabold text-slate-700 mb-1">عدد الأطفال</label>
              <input id="nt-q-children" type="number" min="0" value="${d.childrenCount}" oninput="ntSyncQuoteDraftFromDom()" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs sm:text-sm font-bold" />
            </div>
          </div>

          <!-- 1. قسم الطيران -->
          <div onclick="ntSetActiveQuotePasteTarget('flight')" id="nt-quote-paste-zone-flight" class="rounded-2xl border-2 border-dashed border-slate-300 p-4 space-y-3.5 transition">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <label class="inline-flex items-center gap-2 text-sm font-black text-sky-950 cursor-pointer">
                <input id="nt-q-has-flight" type="checkbox" ${d.hasFlight ? "checked" : ""} onchange="ntRefreshQuotePriceSummary()" class="w-4 h-4 rounded text-brand-700" />
                <span>✈️ 1. تذاكر الطيران (اضغط هنا للصق صورة الطيران بـ Ctrl+V)</span>
              </label>
              <div class="flex items-center gap-1.5">
                <button type="button" onclick="ntSetActiveQuotePasteTarget('flight'); showToast('جاهز للصق صورة الطيران: اضغط Ctrl+V الآن');" class="px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 text-xs font-black cursor-pointer">
                  📋 لصق صورة الطيران
                </button>
                <button type="button" onclick="ntTriggerQuoteFileUpload('flight')" class="px-3 py-1.5 rounded-xl bg-sky-100 hover:bg-sky-200 text-sky-900 text-xs font-extrabold cursor-pointer">
                  📁 رفع صورة/PDF
                </button>
              </div>
            </div>

            ${d.flightImagePreview ? `<div class="flex items-center gap-3 bg-sky-50 p-2 rounded-xl border border-sky-200"><img src="${d.flightImagePreview}" class="h-14 w-24 object-cover rounded-lg border" /><span class="text-xs font-bold text-sky-900">تم إرفاق صورة الطيران واستخراج البيانات</span></div>` : ""}

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label class="block text-[11px] font-bold text-slate-600 mb-1">شركة الطيران</label>
                <input id="nt-q-flight-airline" type="text" value="${escapeHtml(d.flightAirline)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="مثال: Turkish Airlines / Arkia" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
              </div>
              <div>
                <label class="block text-[11px] font-bold text-slate-600 mb-1">المسار (من ⇄ إلى)</label>
                <input id="nt-q-flight-route" type="text" value="${escapeHtml(d.flightRoute)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="TLV ⇄ BUS" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
              </div>
              <div>
                <label class="block text-[11px] font-bold text-slate-600 mb-1">موعد الذهاب</label>
                <input id="nt-q-outbound-date" type="text" value="${escapeHtml(d.outboundDate)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="2026-12-10 09:30" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
              </div>
              <div>
                <label class="block text-[11px] font-bold text-slate-600 mb-1">موعد العودة</label>
                <input id="nt-q-return-date" type="text" value="${escapeHtml(d.returnDate)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="2026-12-15 18:45" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
              </div>
            </div>

            <!-- خيار الحقائب -->
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-sky-50/70 p-3 rounded-xl border border-sky-100">
              <div>
                <label class="block text-[11px] font-extrabold text-sky-950 mb-1">🧳 هل السعر يشمل شنطات (حقائب شحن)؟</label>
                <select id="nt-q-baggage-included" onchange="ntToggleQuoteBaggageFields()" class="w-full px-3 py-2 rounded-xl border border-sky-200 text-xs font-black bg-white">
                  <option value="yes" ${d.baggageIncluded ? "selected" : ""}>✅ نعم — شامل حقائب شحن</option>
                  <option value="no" ${!d.baggageIncluded ? "selected" : ""}>🎒 لا — حقيبة يد فقط (بدون شحن)</option>
                </select>
              </div>
              <div>
                <label class="block text-[11px] font-extrabold text-sky-950 mb-1">تفاصيل ووزن الحقائب</label>
                <input id="nt-q-baggage-weight" type="text" value="${escapeHtml(d.baggageWeight)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="23 كجم + حقيبة يد 8 كجم" class="w-full px-3 py-2 rounded-xl border border-sky-200 text-xs font-bold bg-white" />
              </div>
            </div>

            <div>
              <label class="block text-[11px] font-bold text-slate-600 mb-1">تفاصيل إضافية للطيران (أرقام الرحلات / ترانزيت)</label>
              <input id="nt-q-flight-details" type="text" value="${escapeHtml(d.flightDetails)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="رحلة مباشرة / توقف قصير..." class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
            </div>

            <!-- أسعار الطيران (للزبون + النت للإدارة فقط) -->
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div class="bg-emerald-50/80 border border-emerald-200 rounded-xl p-2.5">
                <label class="block text-[11px] font-black text-emerald-950 mb-1">💰 سعر الطيران للزبون (${sym})</label>
                <input id="nt-q-flight-sell" type="number" step="any" value="${escapeHtml(d.flightSellPrice)}" oninput="ntRefreshQuotePriceSummary()" placeholder="0" class="w-full px-3 py-1.5 rounded-lg border border-emerald-300 text-xs font-black bg-white" dir="ltr" />
              </div>
              <div class="bg-rose-50/80 border border-rose-200 rounded-xl p-2.5">
                <label class="block text-[11px] font-black text-rose-950 mb-1">🔒 سعر النت للطيران — للإدارة فقط (${sym})</label>
                <input id="nt-q-flight-net" type="number" step="any" value="${escapeHtml(d.flightNetPrice)}" oninput="ntRefreshQuotePriceSummary()" placeholder="0" class="w-full px-3 py-1.5 rounded-lg border border-rose-300 text-xs font-black bg-white" dir="ltr" />
              </div>
            </div>
          </div>

          <!-- 2. قسم الفندق -->
          <div onclick="ntSetActiveQuotePasteTarget('hotel')" id="nt-quote-paste-zone-hotel" class="rounded-2xl border-2 border-dashed border-slate-300 p-4 space-y-3.5 transition">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <label class="inline-flex items-center gap-2 text-sm font-black text-indigo-950 cursor-pointer">
                <input id="nt-q-has-hotel" type="checkbox" ${d.hasHotel ? "checked" : ""} onchange="ntRefreshQuotePriceSummary()" class="w-4 h-4 rounded text-brand-700" />
                <span>🏨 2. الفندق والإقامة (اضغط هنا للصق صورة الفندق بـ Ctrl+V)</span>
              </label>
              <div class="flex items-center gap-1.5">
                <button type="button" onclick="ntSetActiveQuotePasteTarget('hotel'); showToast('جاهز للصق صورة الفندق: اضغط Ctrl+V الآن');" class="px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 text-xs font-black cursor-pointer">
                  📋 لصق صورة الفندق
                </button>
                <button type="button" onclick="ntTriggerQuoteFileUpload('hotel')" class="px-3 py-1.5 rounded-xl bg-indigo-100 hover:bg-indigo-200 text-indigo-900 text-xs font-extrabold cursor-pointer">
                  📁 رفع صورة/PDF
                </button>
              </div>
            </div>

            ${d.hotelImagePreview ? `<div class="flex items-center gap-3 bg-indigo-50 p-2 rounded-xl border border-indigo-200"><img src="${d.hotelImagePreview}" class="h-14 w-24 object-cover rounded-lg border" /><span class="text-xs font-bold text-indigo-900">تم إرفاق صورة الفندق واستخراج البيانات</span></div>` : ""}

            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label class="block text-[11px] font-bold text-slate-600 mb-1">اسم الفندق</label>
                <input id="nt-q-hotel-name" type="text" value="${escapeHtml(d.hotelName)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="اسم الفندق" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
              </div>
              <div>
                <label class="block text-[11px] font-bold text-slate-600 mb-1">التصنيف</label>
                <select id="nt-q-hotel-stars" onchange="ntSyncQuoteDraftFromDom()" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white">
                  <option value="5 نجوم" ${d.hotelStars === "5 نجوم" ? "selected" : ""}>5 نجوم ★★★★★</option>
                  <option value="4 نجوم" ${d.hotelStars === "4 نجوم" ? "selected" : ""}>4 نجوم ★★★★</option>
                  <option value="3 نجوم" ${d.hotelStars === "3 نجوم" ? "selected" : ""}>3 نجوم ★★★</option>
                </select>
              </div>
              <div>
                <label class="block text-[11px] font-bold text-slate-600 mb-1">عدد الليالي</label>
                <input id="nt-q-hotel-nights" type="text" value="${escapeHtml(d.hotelNights)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="5 ليالي" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
              </div>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label class="block text-[11px] font-bold text-slate-600 mb-1">نوع الغرفة</label>
                <input id="nt-q-hotel-room" type="text" value="${escapeHtml(d.hotelRoomType)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="غرفة ديلوكس مزدوجة" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
              </div>
              <div>
                <label class="block text-[11px] font-bold text-slate-600 mb-1">نظام الوجبات</label>
                <input id="nt-q-hotel-meals" type="text" value="${escapeHtml(d.hotelMeals)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="شامل الإفطار / نصف إقامة" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
              </div>
              <div>
                <label class="block text-[11px] font-bold text-slate-600 mb-1">تاريخ الدخول</label>
                <input id="nt-q-hotel-checkin" type="text" value="${escapeHtml(d.hotelCheckIn)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="2026-12-10" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
              </div>
              <div>
                <label class="block text-[11px] font-bold text-slate-600 mb-1">تاريخ الخروج</label>
                <input id="nt-q-hotel-checkout" type="text" value="${escapeHtml(d.hotelCheckOut)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="2026-12-15" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
              </div>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div class="bg-emerald-50/80 border border-emerald-200 rounded-xl p-2.5">
                <label class="block text-[11px] font-black text-emerald-950 mb-1">💰 سعر الفندق للزبون (${sym})</label>
                <input id="nt-q-hotel-sell" type="number" step="any" value="${escapeHtml(d.hotelSellPrice)}" oninput="ntRefreshQuotePriceSummary()" placeholder="0" class="w-full px-3 py-1.5 rounded-lg border border-emerald-300 text-xs font-black bg-white" dir="ltr" />
              </div>
              <div class="bg-rose-50/80 border border-rose-200 rounded-xl p-2.5">
                <label class="block text-[11px] font-black text-rose-950 mb-1">🔒 سعر النت للفندق — للإدارة فقط (${sym})</label>
                <input id="nt-q-hotel-net" type="number" step="any" value="${escapeHtml(d.hotelNetPrice)}" oninput="ntRefreshQuotePriceSummary()" placeholder="0" class="w-full px-3 py-1.5 rounded-lg border border-rose-300 text-xs font-black bg-white" dir="ltr" />
              </div>
            </div>
          </div>

          <!-- 3. قسم التوصيل (اختياري) -->
          <div onclick="ntSetActiveQuotePasteTarget('transfer')" id="nt-quote-paste-zone-transfer" class="rounded-2xl border-2 border-dashed border-slate-300 p-4 space-y-3.5 transition">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <label class="inline-flex items-center gap-2 text-sm font-black text-amber-950 cursor-pointer">
                <input id="nt-q-has-transfer" type="checkbox" ${d.hasTransfer ? "checked" : ""} onchange="ntRefreshQuotePriceSummary()" class="w-4 h-4 rounded text-brand-700" />
                <span>🚐 3. التوصيل والمواصلات (اختياري — الصق صورة التوصيل بـ Ctrl+V)</span>
              </label>
              <div class="flex items-center gap-1.5">
                <button type="button" onclick="ntSetActiveQuotePasteTarget('transfer'); showToast('جاهز للصق صورة التوصيل: اضغط Ctrl+V الآن');" class="px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 text-xs font-black cursor-pointer">
                  📋 لصق صورة التوصيل
                </button>
                <button type="button" onclick="ntTriggerQuoteFileUpload('transfer')" class="px-3 py-1.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 text-xs font-extrabold cursor-pointer">
                  📁 رفع صورة/PDF
                </button>
              </div>
            </div>

            ${d.transferImagePreview ? `<div class="flex items-center gap-3 bg-amber-50 p-2 rounded-xl border border-amber-200"><img src="${d.transferImagePreview}" class="h-14 w-24 object-cover rounded-lg border" /><span class="text-xs font-bold text-amber-900">تم إرفاق صورة التوصيل</span></div>` : ""}

            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label class="block text-[11px] font-bold text-slate-600 mb-1">نوع التوصيل</label>
                <input id="nt-q-transfer-type" type="text" value="${escapeHtml(d.transferType)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="توصيل خاص VIP" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
              </div>
              <div>
                <label class="block text-[11px] font-bold text-slate-600 mb-1">من</label>
                <input id="nt-q-transfer-from" type="text" value="${escapeHtml(d.transferFrom)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="المطار" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
              </div>
              <div>
                <label class="block text-[11px] font-bold text-slate-600 mb-1">إلى</label>
                <input id="nt-q-transfer-to" type="text" value="${escapeHtml(d.transferTo)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="الفندق" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
              </div>
            </div>
            <div>
              <label class="block text-[11px] font-bold text-slate-600 mb-1">ملاحظات التوصيل</label>
              <input id="nt-q-transfer-notes" type="text" value="${escapeHtml(d.transferNotes)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="استقبال من المطار ذهاب وعودة" class="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white" />
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div class="bg-emerald-50/80 border border-emerald-200 rounded-xl p-2.5">
                <label class="block text-[11px] font-black text-emerald-950 mb-1">💰 سعر التوصيل للزبون (${sym})</label>
                <input id="nt-q-transfer-sell" type="number" step="any" value="${escapeHtml(d.transferSellPrice)}" oninput="ntRefreshQuotePriceSummary()" placeholder="0" class="w-full px-3 py-1.5 rounded-lg border border-emerald-300 text-xs font-black bg-white" dir="ltr" />
              </div>
              <div class="bg-rose-50/80 border border-rose-200 rounded-xl p-2.5">
                <label class="block text-[11px] font-black text-rose-950 mb-1">🔒 سعر النت للتوصيل — للإدارة فقط (${sym})</label>
                <input id="nt-q-transfer-net" type="number" step="any" value="${escapeHtml(d.transferNetPrice)}" oninput="ntRefreshQuotePriceSummary()" placeholder="0" class="w-full px-3 py-1.5 rounded-lg border border-rose-300 text-xs font-black bg-white" dir="ltr" />
              </div>
            </div>
          </div>

          <!-- 4. تنسيق الرحلة بالذكاء الاصطناعي -->
          <div class="rounded-2xl bg-gradient-to-br from-slate-900 via-brand-950 to-slate-900 text-white p-4 sm:p-5 space-y-3 border border-amber-400/40">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 class="text-sm sm:text-base font-black text-amber-300">✨ تنسيق برنامج الرحلة بالذكاء الاصطناعي لملف الزبون</h3>
                <p class="text-[11px] text-slate-300 font-bold">يرتّب تفاصيل الرحلة بأسلوب جذاب للزبون دون إظهار سعر النت</p>
              </div>
              <button
                id="nt-q-ai-generate-btn"
                type="button"
                onclick="ntGenerateAiItineraryForQuote()"
                class="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 text-xs font-black shadow-sm transition cursor-pointer"
              >
                🤖 رتّب الرحلة بالذكاء الاصطناعي
              </button>
            </div>
            <textarea
              id="nt-q-ai-itinerary"
              rows="5"
              oninput="ntSyncQuoteDraftFromDom()"
              placeholder="اضغط على زر 'رتّب الرحلة بالذكاء الاصطناعي' ليقوم النظام بصياغة تفاصيل الرحلة بشكل احترافي للزبون..."
              class="w-full px-3.5 py-2.5 rounded-2xl bg-white/95 text-slate-900 text-xs sm:text-sm font-bold leading-relaxed"
            >${escapeHtml(d.aiFormattedItinerary)}</textarea>
            <input
              id="nt-q-ai-notes"
              type="text"
              value="${escapeHtml(d.aiHighlightNotes)}"
              oninput="ntSyncQuoteDraftFromDom()"
              placeholder="ملاحظة ختامية للزبون في أسفل العرض (اختياري)"
              class="w-full px-3.5 py-2 rounded-xl bg-white/95 text-slate-900 text-xs font-bold"
            />
          </div>

          <!-- ملخص الأسعار (الإجمالي للزبون + النت والربح للإدارة فقط) -->
          <div class="rounded-2xl bg-slate-950 text-white p-4 sm:p-5 space-y-3 border border-slate-800">
            <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/10">
              <label class="inline-flex items-center gap-2 text-xs font-bold text-slate-300 cursor-pointer">
                <input id="nt-q-use-manual-total" type="checkbox" ${d.useManualTotalSell ? "checked" : ""} onchange="ntRefreshQuotePriceSummary()" class="w-4 h-4 rounded" />
                <span>تحديد سعر إجمالي موحد للباقة يدوياً (بدلاً من جمع البنود)</span>
              </label>
              <input id="nt-q-manual-total" type="number" step="any" value="${escapeHtml(d.manualTotalSellPrice)}" oninput="ntRefreshQuotePriceSummary()" placeholder="السعر الإجمالي للزبون" class="w-40 px-3 py-1.5 rounded-xl bg-white text-slate-950 text-xs font-black" dir="ltr" />
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 text-center">
              <div class="rounded-2xl bg-white/10 p-3 border border-amber-400/30">
                <span class="block text-[11px] font-bold text-amber-200">السعر المعروض للزبون</span>
                <span id="nt-q-summary-sell" class="text-lg font-black text-amber-400" dir="ltr">${totals.totalSell.toLocaleString("en-US")} ${sym}</span>
              </div>
              <div class="rounded-2xl bg-rose-950/60 p-3 border border-rose-400/30">
                <span class="block text-[11px] font-bold text-rose-200">🔒 إجمالي سعر النت (مخفي عن الزبون)</span>
                <span id="nt-q-summary-net" class="text-lg font-black text-rose-300" dir="ltr">${totals.totalNet.toLocaleString("en-US")} ${sym}</span>
              </div>
              <div class="rounded-2xl bg-emerald-950/60 p-3 border border-emerald-400/30">
                <span class="block text-[11px] font-bold text-emerald-200">📈 صافي الربح (للإدارة فقط)</span>
                <span id="nt-q-summary-profit" class="text-lg font-black ${totals.profit >= 0 ? "text-emerald-400" : "text-rose-400"}" dir="ltr">${totals.profit >= 0 ? "+" : ""}${totals.profit.toLocaleString("en-US")} ${sym}</span>
              </div>
            </div>

            <div>
              <label class="block text-[11px] font-bold text-slate-400 mb-1">🔒 ملاحظات داخلية للإدارة (لا تظهر للزبون)</label>
              <input id="nt-q-internal-notes" type="text" value="${escapeHtml(d.internalAdminNotes)}" oninput="ntSyncQuoteDraftFromDom()" placeholder="اسم المورد، رقم مرجع النت، ملاحظات الموظف..." class="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/15 text-white text-xs font-bold" />
            </div>

            <div class="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onclick="ntSaveCurrentQuote()"
                class="flex-1 min-w-[180px] px-5 py-3 rounded-2xl bg-brand-700 hover:bg-brand-800 text-white text-xs sm:text-sm font-black shadow-md transition cursor-pointer"
              >
                💾 حفظ في السيستم (مع سعر النت)
              </button>
              <button
                type="button"
                onclick="ntExportQuoteAsPdf()"
                class="flex-1 min-w-[200px] px-5 py-3 rounded-2xl bg-amber-400 hover:bg-amber-500 text-slate-950 text-xs sm:text-sm font-black shadow-md transition cursor-pointer"
              >
                📄 إصدار عرض سعر PDF للزبون
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- العمود الأيسر: سجل عروض الأسعار المحفوظة للإدارة -->
      <div class="lg:col-span-4 space-y-4">
        <div class="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-3.5">
          <div class="flex items-center justify-between gap-2">
            <div>
              <h3 class="text-base font-black text-slate-900">🗂️ سجل عروض الأسعار</h3>
              <p class="text-[11px] font-bold text-slate-500">يعرض سعر الزبون + سعر النت والربح للإدارة</p>
            </div>
            <span id="nt-saved-quotes-count" class="px-2.5 py-1 rounded-full bg-brand-100 text-brand-900 text-xs font-black">${ntQuotesList.length}</span>
          </div>

          <input
            type="text"
            value="${escapeHtml(ntQuoteSearchQuery)}"
            oninput="ntQuoteSearchQuery = this.value; ntRenderSavedQuotesList();"
            placeholder="🔍 بحث باسم الزبون أو الوجهة أو رقم العرض..."
            class="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-bold"
          />

          <div id="nt-saved-quotes-list" class="space-y-3 max-h-[760px] overflow-y-auto pr-0.5"></div>
        </div>
      </div>
    </div>
  `;

  ntSetActiveQuotePasteTarget(ntActiveQuotePasteTarget || "flight");
  ntRenderSavedQuotesList();
}

function ntRenderSavedQuotesList() {
  const listEl = document.getElementById("nt-saved-quotes-list");
  const countEl = document.getElementById("nt-saved-quotes-count");
  const tabBadge = document.getElementById("nt-quotes-tab-badge");
  if (tabBadge) tabBadge.textContent = String(ntQuotesList.length);
  if (countEl) countEl.textContent = String(ntQuotesList.length);
  if (!listEl) return;

  const q = ntQuoteSearchQuery.trim().toLowerCase();
  const filtered = q
    ? ntQuotesList.filter((item) =>
        [item.customerName, item.destination, item.quoteCode, item.hotelName, item.flightAirline]
          .join(" ")
          .toLowerCase()
          .includes(q)
      )
    : ntQuotesList;

  if (!filtered.length) {
    listEl.innerHTML = `<div class="text-xs text-slate-400 text-center py-8 bg-slate-50 rounded-2xl border border-slate-200">لا توجد عروض أسعار محفوظة بعد</div>`;
    return;
  }

  listEl.innerHTML = filtered
    .map((item) => {
      const totals = item.computedTotals || ntComputeQuoteTotals(item);
      const sym = ntGetCurrencySymbol(item.currency);
      const bagLabel = item.hasFlight
        ? item.baggageIncluded
          ? "🧳 شامل حقائب"
          : "🎒 بدون حقائب"
        : "";

      return `
        <div class="p-3.5 rounded-2xl border border-slate-200 bg-slate-50/80 hover:bg-white transition space-y-2.5">
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="text-sm font-black text-slate-900">${escapeHtml(item.customerName)}</span>
                <span class="px-2 py-0.5 rounded-full bg-brand-100 text-brand-900 text-[10px] font-black">${escapeHtml(item.quoteCode)}</span>
              </div>
              <p class="text-xs text-slate-600 font-bold mt-0.5">📍 ${escapeHtml(item.destination || "وجهة غير محددة")} ${bagLabel ? `• ${bagLabel}` : ""}</p>
            </div>
          </div>

          <!-- تفاصيل مالية للإدارة فقط -->
          <div class="grid grid-cols-3 gap-1.5 text-center bg-white p-2 rounded-xl border border-slate-200 text-[11px]">
            <div>
              <span class="block text-slate-500 font-bold">للزبون</span>
              <strong class="text-slate-950 font-black" dir="ltr">${totals.totalSell.toLocaleString("en-US")} ${sym}</strong>
            </div>
            <div class="border-x border-slate-100">
              <span class="block text-rose-600 font-bold">🔒 النت</span>
              <strong class="text-rose-700 font-black" dir="ltr">${totals.totalNet.toLocaleString("en-US")} ${sym}</strong>
            </div>
            <div>
              <span class="block text-emerald-600 font-bold">الربح</span>
              <strong class="text-emerald-700 font-black" dir="ltr">${totals.profit >= 0 ? "+" : ""}${totals.profit.toLocaleString("en-US")} ${sym}</strong>
            </div>
          </div>

          ${item.internalAdminNotes ? `<p class="text-[11px] text-slate-600 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg font-bold">🔒 ${escapeHtml(item.internalAdminNotes)}</p>` : ""}

          <div class="flex flex-wrap items-center gap-1.5 pt-0.5">
            <button type="button" onclick='ntExportQuoteAsPdf(${JSON.stringify(item).replace(/'/g, "&#39;")})' class="px-2.5 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 text-[11px] font-black cursor-pointer">
              📄 PDF للزبون
            </button>
            <button type="button" onclick="ntEditSavedQuote('${escapeHtml(item.id)}')" class="px-2.5 py-1.5 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-[11px] font-extrabold cursor-pointer">
              ✏️ تعديل
            </button>
            <button type="button" onclick="ntDeleteSavedQuote('${escapeHtml(item.id)}')" class="px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold cursor-pointer">
              حذف
            </button>
          </div>
        </div>
      `;
    })
    .join("");
}

// التقاط Ctrl+V عند فتح تبويب عرض السعر لتوجيه الصورة مباشرة إلى الطيران أو الفندق أو التوصيل
document.addEventListener(
  "paste",
  async (event) => {
    const quoteWorkspace = document.getElementById("nt-admin-quotes-workspace");
    if (!quoteWorkspace || quoteWorkspace.classList.contains("hidden")) return;

    const pastedImage = extractImageFileFromClipboardEvent(event);
    if (!pastedImage) return;

    event.preventDefault();
    event.stopImmediatePropagation();
    await ntHandleQuoteImageOrFile(pastedImage, ntActiveQuotePasteTarget || "flight");
  },
  true
);

// ربط تهيئة تبويب عرض السعر مع فتح قسم الإدارة
const _origSwitchPortalForQuotes = typeof switchPortal === "function" ? switchPortal : null;
if (_origSwitchPortalForQuotes) {
  switchPortal = function (portal) {
    _origSwitchPortalForQuotes.call(this, portal);
    if (portal === "admin") {
      ntInjectAdminQuoteTabAndPanel();
      ntLoadQuotesFromServer();
    }
  };
}

window.addEventListener("DOMContentLoaded", () => {
  setTimeout(() => {
    ntInjectAdminQuoteTabAndPanel();
  }, 200);
});
