// «رحلاتي» and «وثائقي»: the account's own, or those of the phone verified by
// a code. Both are read each time; nothing is kept on the phone.
import { api, getToken } from "../api.js";
import { CONFIG } from "../config.js";
import { esc, emptyState, errorState, skeletonList, toast, setLoading, confirmDialog } from "../ui.js";
import { icon } from "../icons.js";
import { serviceArt } from "../service-art.js";
import { isAccountUnlocked } from "../auth.js";
import { go, goToTab } from "../router.js";
import * as tracking from "../tracking.js";
import { openFile, fileNameFor } from "../open-file.js";
import { FILE_GROUPS, TRIP_ART, TRIP_EMPTY, TRIP_TABS, countdownText, filePath, legFacts, placeText, tripDay, warningText } from "../trips-view.js";

const channelOf = async () => (isAccountUnlocked() ? "customer" : (await tracking.hasTrackingSession()) ? "tracking" : null);
const read = async (channel, path) => (await api(`/${channel}/${path}`, channel === "tracking" ? { headers: await tracking.trackingHeaders() } : {})).data;

export async function openCustomerFile(channel, file) {
  try {
    const path = filePath(channel, file);
    let blob;
    if (channel === "tracking") blob = await tracking.fetchTrackedFile(path);
    else {
      const token = await getToken();
      const response = await fetch(`${CONFIG.apiBaseUrl}${path}`, { credentials: "include", headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (!response.ok) throw new Error("تعذّر فتح الملف. أعد المحاولة.");
      blob = await response.blob();
    }
    await openFile(blob, fileNameFor(file.label || file.fileName, file.mimeType));
  } catch (error) { toast(error.message, { tone: "error" }); }
}

function askWho(bodyEl, title) {
  bodyEl.innerHTML = `${emptyState({ icon: "requests", title, hint: "سجّل الدخول، أو تحقق من رقم الهاتف الذي أرسلت به طلبك." })}
    <div class="nx-stack"><button type="button" class="primary" id="tripsLogin">تسجيل الدخول</button><button type="button" class="secondary" id="tripsTrack">المتابعة برقم الهاتف</button></div>`;
  bodyEl.querySelector("#tripsLogin").addEventListener("click", () => go("login", {}, { title: "تسجيل الدخول", tab: "account" }));
  bodyEl.querySelector("#tripsTrack").addEventListener("click", () => goToTab("requests", "requests", { title: "طلباتي" }));
}

async function load(bodyEl, path, title, draw) {
  bodyEl.innerHTML = `<div class="nx-stack">${skeletonList(3)}</div>`;
  const channel = await channelOf();
  if (!channel) return askWho(bodyEl, title);
  try {
    const data = await read(channel, path);
    if (bodyEl.isConnected) draw(data, channel);
  } catch (error) {
    if (!bodyEl.isConnected) return;
    if (error.status === 401) return askWho(bodyEl, title);
    bodyEl.innerHTML = errorState(error.message, { onRetry: () => load(bodyEl, path, title, draw) });
  }
}

const fileButton = (file, index) => `<button type="button" class="nx-file" data-file="${index}">${icon(file.type === "INVOICE" ? "wallet" : "document", { size: 24 })}<span><b>${esc(file.label)}</b><small>${esc([file.travelers.join("، "), file.service].filter(Boolean).join(" · "))}</small></span>${icon("download", { size: 22 })}</button>`;

export async function renderTripsScreen({ bodyEl }) {
  let tab = "UPCOMING";
  await load(bodyEl, "trips", "رحلاتي", ({ trips, places }, channel) => {
    const draw = () => {
      const rows = trips.filter((trip) => trip.state === tab);
      bodyEl.innerHTML = `
        <div class="segmented" role="group" aria-label="رحلاتي">${TRIP_TABS.map(([key, label]) => `<button type="button" class="segmented-btn ${key === tab ? "active" : ""}" aria-pressed="${key === tab}" data-trips="${key}">${label}${trips.some((t) => t.state === key) ? ` (${trips.filter((t) => t.state === key).length.toLocaleString("ar-EG")})` : ""}</button>`).join("")}</div>
        <ul class="nx-trips">${rows.map((trip) => tripCard(trip, places)).join("")}</ul>
        ${rows.length ? "" : emptyState({ icon: "plane", title: "لا رحلات هنا", hint: TRIP_EMPTY[tab] })}`;
    };
    draw();
    bodyEl.addEventListener("click", (event) => {
      const chosen = event.target.closest("[data-trips]");
      if (chosen) { tab = chosen.dataset.trips; draw(); bodyEl.querySelector(`[data-trips="${tab}"]`)?.focus({ preventScroll: true }); return; }
      const card = event.target.closest("[data-trip]");
      const trip = trips.find((t) => t.id === card?.dataset.trip);
      if (trip) go("tripDetail", { trip, places, channel }, { title: "تفاصيل الرحلة", tab: "requests" });
    });
  });
}

const routeText = (trip, places) => (trip.legs.length ? `${placeText(trip.legs[0].from, places)} ← ${placeText((trip.roundTrip ? trip.legs[0] : trip.legs.at(-1)).to, places)}` : trip.title);
const firstDay = (trip) => (trip.departure ? trip.departure : { date: trip.legs[0].date, time: trip.legs[0].departTime });

function tripCard(trip, places) {
  const start = firstDay(trip);
  const count = countdownText(trip);
  return `<li><button type="button" class="nx-trip" data-trip="${esc(trip.id)}" data-kind="${trip.kind}">
    <span class="nx-trip-top">${serviceArt(TRIP_ART[trip.kind], 44)}<span><b>${esc(routeText(trip, places))}</b><small>${esc(trip.service)}${trip.roundTrip ? " · ذهاب وعودة" : ""}</small></span>${count ? `<em>${esc(count)}</em>` : ""}</span>
    <span class="nx-trip-when">${esc(tripDay(start.date))}${start.time ? ` · <bdi>${esc(start.time)}</bdi>` : ""}</span>
    <span class="nx-trip-state" data-ok="${trip.confirmed ? 1 : 0}">${icon(trip.confirmed ? "check-circle" : "clock", { size: 20 })}${esc(trip.statusText)}</span>
    ${trip.warnings.length ? `<span class="nx-trip-warn">${icon("alert", { size: 20 })}رحلتان بحجزين منفصلين</span>` : ""}
  </button></li>`;
}

export function renderTripDetailScreen({ bodyEl, params }) {
  const { trip, places = {}, channel } = params;
  if (!trip) { goToTab("requests", "requests", { title: "طلباتي" }); return; }
  const count = countdownText(trip);
  const stop = (place, date, time, label) => `<div class="nx-stop"><i aria-hidden="true"></i><div><small>${label}</small><b>${esc(placeText(place, places))}${places[place] ? ` <bdi>(${esc(place)})</bdi>` : ""}</b><span>${esc(tripDay(date))}${time ? ` · <bdi>${esc(time)}</bdi>` : " · الوقت يُؤكَّد"}</span>${places[place]?.name && places[place].name !== places[place].city ? `<span>${esc(places[place].name)}</span>` : ""}</div></div>`;
  bodyEl.innerHTML = `
    <section class="nx-trip-head"><h2>${esc(routeText(trip, places))}</h2>${count ? `<p class="nx-trip-count">${esc(count)}</p>` : ""}
      <p class="nx-trip-state" data-ok="${trip.confirmed ? 1 : 0}">${icon(trip.confirmed ? "check-circle" : "clock", { size: 20 })}${esc(trip.statusText)}</p>
      ${trip.reference ? `<p class="nx-trip-ref">${trip.kind === "FLIGHT" ? "مرجع الحجز (PNR)" : "رقم الرحلة"}: <bdi>${esc(trip.reference)}</bdi></p>` : ""}</section>
    ${trip.warnings.map((warning) => `<p class="nx-trip-warn" role="note">${icon("alert", { size: 24 })}<span>${esc(warningText(warning, places))}</span></p>`).join("")}
    ${trip.legs.map((leg) => `<section class="detail-block nx-leg"><h3>${esc([leg.carrier, leg.vehicle].filter(Boolean).join(" · ") || "الرحلة")}${leg.number ? ` <bdi>${esc(leg.number)}</bdi>` : ""}</h3>
      <div class="nx-line">${stop(leg.from, leg.date, leg.departTime, "المغادرة")}${stop(leg.to, leg.arriveDate || (leg.arriveTime ? leg.date : ""), leg.arriveTime, "الوصول")}</div>
      ${legFacts(leg, places).length ? `<ul class="nx-leg-facts">${legFacts(leg, places).map((fact) => `<li>${esc(fact)}</li>`).join("")}</ul>` : ""}</section>`).join("")}
    ${trip.legs.length ? '<p class="field-hint">كل وقت بتوقيت مكانه.</p>' : ""}
    ${trip.departure ? `<section class="detail-block nx-leg"><h3>المواعيد</h3><div class="nx-line"><div class="nx-stop"><i aria-hidden="true"></i><div><small>المغادرة</small><b>${esc(tripDay(trip.departure.date))}</b><span><bdi>${esc(trip.departure.time)}</bdi></span></div></div>
      ${(trip.program || []).map((event) => `<div class="nx-stop"><i aria-hidden="true"></i><div><small>${esc(event.kind)}</small><b>${esc(event.title)}</b><span>${esc(tripDay(event.at.date))} · <bdi>${esc(event.at.time)}</bdi></span>${event.place ? `<span>${esc(event.place)}</span>` : ""}</div></div>`).join("")}
      ${trip.comeBack ? `<div class="nx-stop"><i aria-hidden="true"></i><div><small>العودة</small><b>${esc(tripDay(trip.comeBack.date))}</b><span><bdi>${esc(trip.comeBack.time)}</bdi></span></div></div>` : ""}</div><p class="field-hint">المواعيد بتوقيت السودان.</p>
      ${(trip.facts || []).length ? `<dl class="nx-facts">${trip.facts.map(([term, value]) => `<div><dt>${esc(term)}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl>` : ""}</section>` : ""}
    ${trip.notes ? `<p class="info-note">${esc(trip.notes)}</p>` : ""}
    <section class="detail-block"><h3>المسافرون</h3><ul class="nx-people">${trip.travelers.map((name) => `<li>${icon("user", { size: 20 })}${esc(name)}${trip.tickets.filter((t) => t.travelers.includes(name)).map((t) => ` <bdi>${esc(t.number)}</bdi>`).join("")}</li>`).join("")}</ul></section>
    <section class="detail-block"><h3>الملفات والفاتورة</h3>${trip.files.length ? `<div class="nx-stack">${trip.files.map(fileButton).join("")}</div>` : '<p class="field-hint">تظهر التذاكر والملفات هنا فور صدورها.</p>'}</section>
    <div class="nx-stack"><button type="button" class="secondary" id="tripRequest">فتح الطلب</button><button type="button" class="link-btn" id="tripHelp">أحتاج مساعدة في هذه الرحلة</button></div>`;
  bodyEl.querySelectorAll("[data-file]").forEach((button) => button.addEventListener("click", () => openCustomerFile(channel, trip.files[Number(button.dataset.file)])));
  bodyEl.querySelector("#tripRequest").addEventListener("click", () => go(channel === "customer" ? "requestDetail" : "trackedRequestDetail", { requestId: trip.id }, { title: "تفاصيل الطلب", tab: "requests" }));
  bodyEl.querySelector("#tripHelp").addEventListener("click", () => goToTab("help", "help", { title: "المساعدة" }));
}

export async function renderTravelFilesScreen({ bodyEl }) {
  await load(bodyEl, "files", "وثائقي", (files, channel) => {
    if (!files.length) { bodyEl.innerHTML = emptyState({ icon: "document", title: "لا وثائق صادرة بعد", hint: "تظهر هنا التأشيرات والتذاكر والموافقات والفواتير فور صدورها." }); return; }
    bodyEl.innerHTML = FILE_GROUPS.map(([type, label]) => {
      const rows = files.map((file, index) => ({ file, index })).filter(({ file }) => file.type === type);
      return rows.length ? `<section class="nx-stack nx-file-group"><h2 class="nx-gold-line">${label}</h2>${rows.map(({ file, index }) => fileButton(file, index)).join("")}</section>` : "";
    }).join("");
    bodyEl.querySelectorAll("[data-file]").forEach((button) => button.addEventListener("click", () => openCustomerFile(channel, files[Number(button.dataset.file)])));
  });
}

// ---- «المسافرون المحفوظون» (account only)
export const savedTravelers = async () => (isAccountUnlocked() ? (await api("/customer/saved-travelers")).data : { available: false, travelers: [] });
/**
 * The saved travelers offered above a traveler's fields; nothing for a guest
 * or when there is none. `names` says which input takes which value; what is
 * picked is written as if typed, so the form checks and keeps it as usual.
 */
export async function savedTravelerPicker(mount, scope, names) {
  if (!mount || mount.dataset.asked || !isAccountUnlocked()) return;
  mount.dataset.asked = "1";
  const onPick = (row) => {
    for (const [key, name] of Object.entries(names)) {
      const input = scope.querySelector(`[name="${CSS.escape(name)}"]`);
      if (!input || !row[key]) continue;
      input.value = row[key];
      for (const type of ["input", "change"]) input.dispatchEvent(new Event(type, { bubbles: true }));
    }
  };
  const { travelers } = await savedTravelers().catch(() => ({ travelers: [] }));
  if (!mount?.isConnected || !travelers.length) return;
  mount.innerHTML = `<label class="field"><span>من المسافرين المحفوظين</span><select><option value="">اختر لتعبئة البيانات</option>${travelers.map((t) => `<option value="${esc(t.id)}">${esc(t.fullName)}${t.expired ? " (الجواز منتهٍ)" : ""}</option>`).join("")}</select></label>`;
  mount.querySelector("select").addEventListener("change", (event) => { const row = travelers.find((t) => t.id === event.target.value); if (row) onPick(row); });
}

export async function renderSavedTravelersScreen({ bodyEl }) {
  bodyEl.innerHTML = `<div class="nx-stack">${skeletonList(2)}</div>`;
  let data;
  try { data = await savedTravelers(); } catch (error) { bodyEl.innerHTML = errorState(error.message, { onRetry: () => renderSavedTravelersScreen({ bodyEl }) }); return; }
  if (!bodyEl.isConnected) return;
  if (!data.available) { bodyEl.innerHTML = emptyState({ icon: "users", title: "حفظ المسافرين غير متاح الآن", hint: "تكتب بيانات كل مسافر داخل الطلب كالمعتاد." }); return; }
  const today = new Date().toISOString().slice(0, 10);
  bodyEl.innerHTML = `
    <p class="nx-step-hint">تحفظ هنا بيانات من تسافر معهم لتعبئة الطلب القادم أسرع. تُحفظ مشفّرة في حسابك، ولا يراها غيرك، وتحذفها متى شئت.</p>
    <ul class="nx-people nx-saved-people" id="savedPeople">${data.travelers.map((t) => `<li><span><b>${esc(t.fullName)}</b><small>${esc([t.nationality, t.passportNo].filter(Boolean).join(" · "))}${t.expired ? " · الجواز منتهٍ" : ""}</small></span><button type="button" class="link-btn" data-remove-saved="${esc(t.id)}" aria-label="حذف ${esc(t.fullName)}">حذف</button></li>`).join("")}</ul>
    <form id="savedTravelerForm" class="form" novalidate><h2 class="nx-gold-line">إضافة مسافر</h2>
      <label class="field"><span>الاسم كما في الجواز *</span><input name="fullName" autocomplete="off"></label>
      <label class="field"><span>رقم الجواز</span><input name="passportNo" dir="ltr" autocapitalize="characters" autocomplete="off"></label>
      <label class="field"><span>الجنسية</span><input name="nationality" autocomplete="off"></label>
      <div class="field-row"><label class="field"><span>تاريخ الميلاد</span><input name="birthDate" type="date" max="${today}"></label><label class="field"><span>انتهاء الجواز</span><input name="passportExpiry" type="date"></label></div>
      <label class="nx-check"><input type="checkbox" name="consent"><span>أوافق على حفظ هذه البيانات في حسابي. إذا كانت لغيري فقد أخذت موافقته.</span></label>
      <p class="step-errors" id="savedErrors" role="alert" hidden></p>
      <button type="submit" class="primary" id="saveTravelerBtn">حفظ المسافر</button></form>`;
  const form = bodyEl.querySelector("#savedTravelerForm");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    const errors = bodyEl.querySelector("#savedErrors");
    const button = bodyEl.querySelector("#saveTravelerBtn");
    errors.hidden = true;
    setLoading(button, true, "جارٍ الحفظ…");
    try {
      await api("/customer/saved-travelers", { method: "POST", body: JSON.stringify({ ...values, consent: values.consent === "on" }) });
      toast("حُفظ المسافر");
      renderSavedTravelersScreen({ bodyEl });
    } catch (error) { setLoading(button, false); errors.hidden = false; errors.innerHTML = `<span>${esc(error.message)}</span>`; }
  });
  bodyEl.querySelectorAll("[data-remove-saved]").forEach((button) => button.addEventListener("click", async () => {
    if (!confirmDialog("حذف هذا المسافر من حسابك؟")) return;
    try { await api(`/customer/saved-travelers/${button.dataset.removeSaved}`, { method: "DELETE" }); renderSavedTravelersScreen({ bodyEl }); } catch (error) { toast(error.message, { tone: "error" }); }
  }));
}
