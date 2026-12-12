// «نسائم-أسعار الطيران» 2.0: Tarco and Badr fares, six currencies, cheapest
// purchase account, margins, offline cache, Excel in/out, server sync.
// Internal staff tool: managers sign in with their own account.
import { CONFIG } from "./config.js";
import { ApiError, fetchFeed, login, logout, saveRates, serverById } from "./api.js";
import { createStore, freshness, fmtTime } from "./store.js";
import { AIRLINES, CURRENCIES, CURRENCY_NAMES, PASSENGER_TYPES, applyMargin, compareFlights, costInSdg } from "./pricing.js";
import { faresToWorkbook, workbookToFares } from "./xlsx.js";
import { AIRPORTS } from "./places.js";

const placeName = (code) => (AIRPORTS[code] ? `${AIRPORTS[code][0]} (${code})` : code);

const store = createStore();
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const sdg = (n) => (n === null || n === undefined ? "—" : `<bdi class="nowrap">${Math.round(Number(n)).toLocaleString("en-US")} ج.س</bdi>`);
const num = (n) => Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 });
const REASON = { STALE: "قديم", NO_RATE: "لا سعر صرف", UNAVAILABLE: "غير متاح/لا مقاعد", QUARANTINED: "معزول للمراجعة", REJECTED: "مرفوض", NO_AMOUNT: "بلا سعر", SUSPECT: "شاذ — للمراجعة" };
const Native = () => window.Capacitor?.isNativePlatform?.() ? window.Capacitor.Plugins : null;

let tab = "search";
let query = { origin: "", destination: "", date: "", airline: "", currency: "", pax: "" };
let syncing = false;
let notice = null;

function toast(text, kind = "ok") { notice = { text, kind }; render(); setTimeout(() => { notice = null; render(); }, 4000); }

// ------------------------------------------------------------------ sync
async function sync({ silent = false } = {}) {
  const s = store.get().session;
  if (!s || syncing) return;
  if (!navigator.onLine) { if (!silent) toast("لا يوجد اتصال — تُعرض آخر بيانات محفوظة", "warn"); return; }
  syncing = true; render();
  try {
    const feed = await fetchFeed(s);
    store.applyFeed(feed);
    if (!silent) toast(`تمت المزامنة: ${feed.fares.length} سعر`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) { store.clearSession(); toast("انتهت الجلسة، سجّل الدخول مرة أخرى", "warn"); }
    else if (!silent) toast(err.message || "تعذرت المزامنة", "error");
  } finally { syncing = false; render(); }
}

function startAutoSync() {
  const tick = () => { if (store.get().settings.autoSync) void sync({ silent: true }); };
  tick();
  setInterval(tick, CONFIG.autoSyncMinutes * 60_000);
  window.addEventListener("online", tick);
  window.addEventListener("offline", render);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); });
}

// ------------------------------------------------------------------ views
function banner() {
  const d = store.get().data;
  const f = freshness(d);
  const offline = navigator.onLine ? "" : " · بدون إنترنت";
  return `<div class="banner ${f.level}">${esc(f.text)}${offline}</div>`;
}

function flightsFor(q) {
  const d = store.get().data;
  const fares = d.fares.filter((f) => (!q.origin || f.origin === q.origin) && (!q.destination || f.destination === q.destination)
    && (!q.date || String(f.departDate).slice(0, 10) === q.date) && (!q.airline || f.airlineCode === q.airline) && (!q.currency || f.currency === q.currency)
    && (!q.pax || (f.passengerType || "ADULT") === q.pax));
  return compareFlights(fares, store.rates(), d.rules, { maxAgeHours: d.origin === "EXCEL" ? 24 * 365 : d.maxAgeHours, marginOverride: store.get().settings.marginOverride });
}

function places(field) {
  return [...new Set(store.get().data.fares.map((f) => f[field]))].sort();
}

const STALE_TEXT = (h) => (h >= 48 ? `منذ ${Math.floor(h / 24)} يوم` : `منذ ${Math.floor(h)} ساعة`);
const CUR_OPTS = () => CURRENCIES.map((c) => `<option value="${c}" ${query.currency === c ? "selected" : ""}>${CURRENCY_NAMES[c]} (${c})</option>`).join("");

function searchView() {
  const opts = (list, val) => `<option value="">الكل</option>${list.map((p) => `<option value="${p}" ${p === val ? "selected" : ""}>${esc(placeName(p))}</option>`).join("")}`;
  const snapshot = store.get().data.origin === "EXCEL";
  return `
  <form id="searchForm" class="card filters">
    <div class="grid">
      <label>المغادرة<select name="origin">${opts(places("origin"), query.origin)}</select></label>
      <label>الوصول<select name="destination">${opts(places("destination"), query.destination)}</select></label>
      <label>التاريخ<input type="date" name="date" value="${esc(query.date)}"></label>
      <label>الشركة<select name="airline"><option value="">الكل</option>${Object.entries(AIRLINES).map(([c, n]) => `<option value="${c}" ${query.airline === c ? "selected" : ""}>${n}</option>`).join("")}</select></label>
      <label class="span2">عملة حساب الشراء<select name="currency"><option value="">كل العملات</option>${CUR_OPTS()}</select></label>
    </div>
    <div class="row"><button type="submit">بحث ومقارنة</button><button type="button" id="swap" class="ghost">⇄ عكس</button><button type="button" id="clearSearch" class="ghost">مسح</button></div>
  </form>
  <details class="card ratebar" ${store.get().localRates ? "open" : ""}>
    <summary>الريت الحالي ${store.get().localRates ? `<span class="tag suspect">معدّل على الهاتف</span>` : ""}</summary>
    <div class="grid three">${CURRENCIES.filter((c) => c !== "SDG").map((c) => `<label>${c}<input class="liveRate" data-cur="${c}" type="number" inputmode="decimal" step="0.0001" min="0" value="${store.rates()[c] ?? ""}"></label>`).join("")}</div>
    <p class="hint">أي تعديل يُعيد حساب جميع الأسعار فورًا (على الهاتف). للحفظ المركزي: تبويب «الصرف والأرباح».</p>
    ${store.get().localRates ? `<button type="button" id="resetRates" class="ghost">الرجوع لريت الخادم</button>` : ""}
  </details>
  ${snapshot ? `<p class="hint warn">بيانات Excel لقطة محفوظة وليست أسعار حجز حية.</p>` : ""}
  <div id="results">${resultsHtml()}</div>`;
}

function resultsHtml() {
  if (!(query.origin || query.destination || query.date)) return `<p class="hint">اختر المغادرة أو الوصول أو التاريخ لعرض الرحلات والمقارنة بين الحسابات.</p>`;
  const flights = groupFlights(flightsFor(query));
  if (!flights.length) return `<p class="hint">لا توجد رحلات مطابقة في البيانات المحفوظة.</p>`;
  return `<p class="hint">${flights.length} رحلة · الأسعار محسوبة بالريت الحالي</p>` + flights.map(flightCard).join("");
}

// compareFlights() returns one entry per flight AND passenger type; the card
// shows the three passenger types of the same flight together.
function groupFlights(entries) {
  const byFlight = new Map();
  for (const e of entries) {
    const k = [e.airlineCode, e.origin, e.destination, e.departDate, e.flightNumber || "-", e.cabin || "-"].join("|");
    if (!byFlight.has(k)) byFlight.set(k, { ...e, pax: {} });
    byFlight.get(k).pax[e.passengerType] = e;
  }
  return [...byFlight.values()];
}

function flightCard(fl) {
  const d = store.get().data;
  const all = Object.values(fl.pax).flatMap((p) => p.accounts);
  const known = all.filter((a) => !a.observedUnknown);
  const last = known.length ? known.reduce((m, a) => (new Date(a.observedAt) > new Date(m) ? a.observedAt : m), known[0].observedAt) : null;
  const ageH = last ? (Date.now() - new Date(last)) / 3600_000 : null;
  const stale = d.origin === "EXCEL" || ageH === null || ageH > d.maxAgeHours;
  const updated = last ? `آخر تحديث: ${esc(fmtTime(last))}` : "وقت الرصد غير معروف";
  const warn = stale ? `<div class="stale">⚠ ${ageH === null ? "عمر السعر غير معروف" : d.origin === "EXCEL" ? "سعر من ملف Excel — ليس سعرًا حيًّا" : `سعر قديم — آخر تحديث ${STALE_TEXT(ageH)}`}. راجع السعر مع الشركة قبل البيع.</div>` : "";
  const paxRows = Object.keys(PASSENGER_TYPES).map((pt) => {
    const e = fl.pax[pt];
    const label = `<span class="paxName">${PASSENGER_TYPES[pt]}</span>`;
    if (!e) return `<div class="paxRow off">${label}<span>لا يوجد سعر</span></div>`;
    if (!e.cheapest) return `<div class="paxRow off">${label}<span>لا سعر صالح (${esc(REASON[e.accounts[0]?.reason] || "—")})</span></div>`;
    const usable = e.accounts.filter((a) => a.usable).map((a) => a.costSdg);
    const saving = usable.length > 1 ? Math.max(...usable) - e.cheapest.costSdg : 0;
    return `<div class="paxRow">
      <div class="paxTop">${label}<span class="price">${e.sale ? sdg(e.sale.saleSdg) : "بلا قاعدة ربح"}</span></div>
      <div class="paxInfo">
        <span>أرخص حساب: <b>${esc(e.cheapest.account)}</b> <bdi dir="ltr">${num(e.cheapest.amount)} ${e.cheapest.currency}</bdi></span>
        <span>التكلفة: <b>${sdg(e.cheapest.costSdg)}</b></span>
        ${e.sale ? `<span>الربح: <b>${sdg(e.sale.marginSdg)}</b></span>` : ""}
        ${saving > 0 ? `<span class="save">توفير ${sdg(saving)}</span>` : ""}
      </div></div>`;
  }).join("");
  const accounts = Object.keys(PASSENGER_TYPES).filter((pt) => fl.pax[pt]).map((pt) => `
    <h4>${PASSENGER_TYPES[pt]}</h4>
    <table><thead><tr><th>الحساب</th><th>السعر الأصلي</th><th>بالجنيه</th><th>مقاعد</th><th>الحالة</th><th>رُصد</th></tr></thead><tbody>${fl.pax[pt].accounts.map((a) => `
      <tr class="${a.id === fl.pax[pt].cheapest?.fareId ? "best" : a.usable ? "" : "off"}">
        <td>${esc(a.account)}</td>
        <td dir="ltr">${a.netAmount ? `${num(a.netAmount)} net / ` : ""}${num(a.totalAmount)} ${esc(a.currency)}</td>
        <td>${sdg(a.costSdg)}</td><td>${a.seatsAvailable ?? "—"}</td>
        <td>${a.usable ? (a.classification.label ? `<span class="tag ${a.classification.level}">${esc(a.classification.label)}</span>` : "✓") : `<span class="tag off">${esc(REASON[a.reason] || a.reason)}</span>`}</td>
        <td><small>${a.observedUnknown ? "غير معروف" : esc(fmtTime(a.observedAt))}</small></td></tr>`).join("")}</tbody></table>`).join("");
  return `<article class="card flight ${stale ? "is-stale" : ""}">
    <header>
      <div><span class="airline a-${fl.airlineCode}">${esc(AIRLINES[fl.airlineCode] || fl.airlineCode)}</span> <b dir="ltr">${esc(fl.flightNumber || "")}</b></div>
      <div class="route"><b>${esc(placeName(fl.origin))}</b> ← <b>${esc(placeName(fl.destination))}</b></div>
      <div class="meta">${esc(fl.departDate)}${fl.cabin ? ` · ${esc(fl.cabin)}` : ""}</div>
    </header>
    <div class="updated ${stale ? "old" : ""}">${updated}</div>
    ${warn}
    <div class="paxList">${paxRows}</div>
    <details class="accounts"><summary>كل الحسابات والمقارنة</summary><div class="scroll">${accounts}</div></details>
  </article>`;
}

function destinationsView() {
  const d = store.get().data;
  const routes = new Map();
  for (const f of d.fares) {
    const k = `${f.origin}|${f.destination}`;
    if (!routes.has(k)) routes.set(k, { origin: f.origin, destination: f.destination, days: new Set(), airlines: new Set() });
    const r = routes.get(k); r.days.add(String(f.departDate).slice(0, 10)); r.airlines.add(f.airlineCode);
  }
  const list = [...routes.values()].map((r) => {
    const flights = flightsFor({ origin: r.origin, destination: r.destination, date: "", airline: "", currency: "", pax: "ADULT" });
    const best = flights.filter((x) => x.cheapest).sort((a, b) => a.cheapest.costSdg - b.cheapest.costSdg)[0];
    return { ...r, best };
  }).sort((a, b) => a.origin.localeCompare(b.origin) || a.destination.localeCompare(b.destination));
  if (!list.length) return `<p class="hint">لا توجد وجهات في البيانات المحفوظة.</p>`;
  return `<div class="card"><input id="destFilter" placeholder="ابحث برمز المطار"></div>
  <ul class="dest">${list.map((r) => `<li data-o="${r.origin}" data-d="${r.destination}">
    <b>${esc(placeName(r.origin))} ← ${esc(placeName(r.destination))} <small dir="ltr">${r.origin}–${r.destination}</small></b>
    <span>${[...r.airlines].map((a) => AIRLINES[a] || a).join(" · ")} · ${r.days.size} يوم</span>
    <span>${r.best ? `من ${sdg(r.best.sale?.saleSdg ?? r.best.cheapest.costSdg)} ${r.best.sale ? "" : "(تكلفة)"} · ${r.best.departDate}` : "لا سعر صالح"}</span>
  </li>`).join("")}</ul>`;
}

function ratesView() {
  const st = store.get();
  const rates = store.rates();
  const role = st.session?.user?.role;
  const rules = st.data.rules || [];
  return `
  <form id="ratesForm" class="card">
    <h3>أسعار الصرف (جنيه سوداني لكل وحدة)</h3>
    <div class="grid">${CURRENCIES.map((c) => `<label>${CURRENCY_NAMES[c]} (${c})<input name="${c}" type="number" inputmode="decimal" step="0.0001" min="0" value="${c === "SDG" ? 1 : rates[c] ?? ""}" ${c === "SDG" ? "disabled" : ""}></label>`).join("")}</div>
    ${st.localRates ? `<p class="hint warn">تعديلات محلية غير محفوظة على الخادم.</p>` : ""}
    <div class="row"><button type="submit" name="where" value="local" class="ghost">حفظ على الهاتف</button>${role ? `<button type="submit" name="where" value="server">حفظ مركزيًا (الخادم)</button>` : ""}</div>
  </form>
  <form id="calcForm" class="card">
    <h3>حاسبة الربح</h3>
    <div class="grid">
      <label>سعر الشراء<input name="amount" type="number" step="0.01" min="0" required></label>
      <label>العملة<select name="currency">${CURRENCIES.map((c) => `<option>${c}</option>`).join("")}</select></label>
      <label>الهامش %<input name="margin" type="number" step="0.1" min="0" value="10"></label>
      <label>التقريب (ج.س)<input name="round" type="number" min="1" value="1000"></label>
    </div>
    <button type="submit">احسب</button><div id="calcOut" class="calc"></div>
  </form>
  <div class="card">
    <h3>هامش يدوي للمقارنة</h3>
    <p class="hint">اتركه فارغًا لاستخدام قواعد الربح المركزية (حسب الشركة والمسار وفئة المسافر).</p>
    <input id="marginOverride" type="number" step="0.1" min="0" value="${esc(st.settings.marginOverride)}" placeholder="قواعد الخادم">
  </div>
  <div class="card"><h3>قواعد الربح المركزية</h3>${rules.length ? `<ul class="rules">${rules.map((r) => `<li>${r.airlineCode ? AIRLINES[r.airlineCode] || r.airlineCode : "كل الشركات"} · ${r.origin || "أي"} ← ${r.destination || "أي"} · ${r.passengerType ? PASSENGER_TYPES[r.passengerType] : "كل الفئات"} · <b>${r.marginPercent}%</b> · أدنى ${sdg(r.minMarginSdg)} · تقريب ${r.roundToSdg}</li>`).join("")}</ul>` : `<p class="hint">لا توجد قواعد (تُضاف من لوحة الإدارة ← نسيم ← الأسعار والهوامش).</p>`}</div>`;
}

function filesView() {
  const st = store.get();
  return `
  <div class="card">
    <h3>المزامنة</h3>
    <p>${esc(freshness(st.data).text)}</p>
    <label class="check"><input type="checkbox" id="autoSync" ${st.settings.autoSync ? "checked" : ""}> مزامنة تلقائية (عند الفتح وكل ${CONFIG.autoSyncMinutes} دقيقة)</label>
    <button id="syncNow" ${st.session ? "" : "disabled"}>${syncing ? "جارٍ المزامنة…" : "مزامنة الآن"}</button>
    ${st.session ? "" : `<p class="hint">سجّل الدخول من «الحساب» للمزامنة.</p>`}
  </div>
  <div class="card">
    <h3>Excel</h3>
    <p class="hint">الاستيراد يستبدل البيانات المعروضة بلقطة من الملف (يُحتفظ بنسخة للتراجع). الأعمدة: الشركة/المصدر، الحساب، من، إلى، التاريخ، رقم الرحلة، الدرجة، فئة المسافر، سعر الشاشة، السعر الصافي، العملة، المقاعد، وقت الرصد.</p>
    <div class="row"><label class="file">استيراد ملف Excel<input type="file" id="importFile" accept=".xlsx"></label>
    <button id="exportBtn" class="ghost" ${st.data.fares.length ? "" : "disabled"}>تصدير Excel</button>
    ${store.canUndoImport() ? `<button id="undoImport" class="ghost">التراجع عن آخر استيراد</button>` : ""}</div>
  </div>`;
}

function accountView() {
  const s = store.get().session;
  if (s) return `<div class="card"><h3>الحساب</h3><p>${esc(s.user.name)} · ${esc(s.user.role)}</p><p class="hint">الخادم: ${esc(serverById(s.serverId).label)}</p><button id="logoutBtn" class="ghost">تسجيل الخروج</button></div>
    <p class="hint">الإصدار ${CONFIG.appVersion}. لا توجد مفاتيح سرية داخل التطبيق؛ الجلسة تصدر عند تسجيل الدخول.</p>`;
  return `<form id="loginForm" class="card">
    <h3>تسجيل الدخول (مديرو الوكالة)</h3>
    <label>الخادم<select name="server">${CONFIG.servers.map((sv) => `<option value="${sv.id}">${esc(sv.label)}</option>`).join("")}</select></label>
    <label>البريد<input name="email" type="email" autocomplete="username" required></label>
    <label>كلمة المرور<input name="password" type="password" autocomplete="current-password" required></label>
    <button type="submit">دخول</button>
  </form><p class="hint">يمكن استخدام التطبيق دون إنترنت بآخر بيانات محفوظة أو بملف Excel.</p>`;
}

const TABS = [["search", "بحث ومقارنة"], ["destinations", "الوجهات"], ["rates", "الصرف والأرباح"], ["files", "مزامنة وملفات"], ["account", "الحساب"]];

function render() {
  const view = { search: searchView, destinations: destinationsView, rates: ratesView, files: filesView, account: accountView }[tab]();
  $("#app").innerHTML = `
    <header class="top"><div class="brand"><img src="img/logo.svg" alt="" width="34" height="34"><div><h1>نسائم لأسعار الطيران</h1><small>نسائم الحرمين · للاستخدام الداخلي</small></div></div>${syncing ? `<span class="spin">⟳</span>` : ""}</header>
    ${banner()}
    ${notice ? `<div class="notice ${notice.kind}">${esc(notice.text)}</div>` : ""}
    <main>${view}</main>
    <nav class="tabs">${TABS.map(([k, l]) => `<button data-tab="${k}" class="${tab === k ? "on" : ""}">${l}</button>`).join("")}</nav>`;
}

// ------------------------------------------------------------------ events
async function saveFile(name, bytes) {
  const plugins = Native();
  if (plugins?.Filesystem && plugins?.Share) {
    let b64 = "";
    for (let i = 0; i < bytes.length; i += 0x8000) b64 += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const res = await plugins.Filesystem.writeFile({ path: name, data: btoa(b64), directory: "CACHE" });
    await plugins.Share.share({ title: name, url: res.uri });
    return;
  }
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const a = document.createElement("a"); a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url);
}

document.addEventListener("click", async (e) => {
  const t = e.target.closest("button, li[data-o]");
  if (!t) return;
  if (t.dataset.tab) { tab = t.dataset.tab; render(); return; }
  if (t.dataset.o) { query = { ...query, origin: t.dataset.o, destination: t.dataset.d, date: "" }; tab = "search"; render(); return; }
  if (t.id === "swap") { query = { ...query, origin: query.destination, destination: query.origin }; render(); return; }
  if (t.id === "syncNow") { await sync(); return; }
  if (t.id === "clearSearch") { query = { origin: "", destination: "", date: "", airline: "", currency: "", pax: "" }; render(); return; }
  if (t.id === "resetRates") { store.setLocalRates(null); render(); toast("رجعت لريت الخادم"); return; }
  if (t.id === "logoutBtn") { const s = store.get().session; store.clearSession(); render(); await logout(s); return; }
  if (t.id === "undoImport") { if (confirm("استعادة البيانات السابقة لآخر استيراد؟")) { store.undoImport(); toast("تمت الاستعادة"); } return; }
  if (t.id === "exportBtn") {
    try { await saveFile(`Nasaem-Fares-${new Date().toISOString().slice(0, 10)}.xlsx`, faresToWorkbook(store.get().data.fares, store.rates())); toast("تم التصدير"); } catch (err) { toast(err.message || "تعذر التصدير", "error"); }
  }
});

document.addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const data = Object.fromEntries(new FormData(form));
  if (form.id === "searchForm") { query = { ...query, ...data }; render(); return; }
  if (form.id === "loginForm") {
    try { store.setSession(await login(data.server, data.email, data.password)); toast("تم الدخول"); tab = "search"; await sync(); } catch (err) { toast(err.message || "تعذر الدخول", "error"); }
    return;
  }
  if (form.id === "ratesForm") {
    const rates = Object.fromEntries(CURRENCIES.filter((c) => c !== "SDG").map((c) => [c, Number(data[c])]));
    if (Object.values(rates).some((v) => !(v > 0))) { toast("أدخل أسعار صرف موجبة وصحيحة", "error"); return; }
    if (e.submitter?.value === "server") {
      try { await saveRates(store.get().session, rates); store.setLocalRates(null); await sync({ silent: true }); toast("حُفظت أسعار الصرف مركزيًا"); } catch (err) { toast(err.message || "تعذر الحفظ على الخادم", "error"); }
    } else { store.setLocalRates(rates); toast("حُفظت على الهاتف فقط"); }
    return;
  }
  if (form.id === "calcForm") {
    const c = costInSdg({ totalAmount: Number(data.amount), currency: data.currency }, store.rates());
    const out = $("#calcOut");
    if (c.skip) { out.textContent = "لا يوجد سعر صرف لهذه العملة"; return; }
    const p = applyMargin(c.costSdg, { marginPercent: Number(data.margin), roundToSdg: Number(data.round) });
    out.innerHTML = `التكلفة: <b>${sdg(c.costSdg)}</b> · سعر البيع: <b>${sdg(p.saleSdg)}</b> · الربح: <b>${sdg(p.marginSdg)}</b>`;
  }
});

document.addEventListener("change", async (e) => {
  if (e.target.id === "autoSync") { store.setSettings({ autoSync: e.target.checked }); return; }
  if (e.target.id === "marginOverride") { store.setSettings({ marginOverride: e.target.value }); toast("تم تحديث الهامش للمقارنة"); return; }
  if (e.target.id === "importFile" && e.target.files[0]) {
    const file = e.target.files[0];
    if (file.size > 10 * 1024 * 1024) { toast("الملف كبير جدًا", "error"); return; }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let parsed = workbookToFares(bytes, { currencies: CURRENCIES });
      if (parsed.needsDate) {
        const day = prompt("الملف بلا تاريخ رحلة. أدخل التاريخ الذي تنطبق عليه هذه الأسعار (YYYY-MM-DD):", new Date().toISOString().slice(0, 10));
        if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) { toast("أُلغي الاستيراد: لا يوجد تاريخ", "warn"); e.target.value = ""; return; }
        parsed = workbookToFares(bytes, { currencies: CURRENCIES, defaultDate: day });
      }
      const { fares, rates, errors } = parsed;
      if (!fares.length) { toast(errors[0] || "لا توجد أسعار صالحة في الملف", "error"); return; }
      const msg = `سيُستبدل ما يُعرض بـ ${fares.length} سعرًا من الملف${errors.length ? ` (تجاهل ${errors.length} صفًا غير صالح)` : ""}. سيُحتفظ بنسخة للتراجع. متابعة؟`;
      if (!confirm(msg)) { e.target.value = ""; return; }
      store.applyImport({ fares, rates });
      toast("تم الاستيراد — لقطة وليست أسعارًا حية");
      e.target.value = "";
    } catch { toast("تعذر قراءة الملف", "error"); }
  }
});

document.addEventListener("input", (e) => {
  if (e.target.classList?.contains("liveRate")) {
    // Instant recalculation: every price on screen is redone with the new rate.
    const v = Number(e.target.value);
    if (!(v > 0)) return;
    const current = store.rates();
    store.setLocalRates({ ...Object.fromEntries(CURRENCIES.filter((c) => c !== "SDG").map((c) => [c, current[c]])), [e.target.dataset.cur]: v });
    const box = document.getElementById("results");
    if (box) box.innerHTML = resultsHtml();
    return;
  }
  if (e.target.id !== "destFilter") return;
  const v = e.target.value.trim().toUpperCase();
  for (const li of document.querySelectorAll("ul.dest li")) li.hidden = v && !(`${li.dataset.o} ${li.dataset.d}`).includes(v);
});

render();
startAutoSync();
