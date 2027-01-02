import { api } from "../api.js";
import { esc } from "../ui.js";
import { icon } from "../icons.js";
import { serviceArt } from "../service-art.js";
import { EIGHT_SERVICES, HOME_GROUPS, searchServices, withPublished } from "../service-finder.js";
import { photoHtml } from "../photos.js";
import { getCustomer, isAccountUnlocked } from "../auth.js";
import { loadCatalog, loadHomepage } from "../catalog.js";
import { CONFIG } from "../config.js";
import { catalogDisplayMode } from "../catalog-display-policy.js";
import { go, goToTab } from "../router.js";
import { openServiceItem } from "./services.js";
import { firstName, readPendingPayment } from "../experience-core.js";
import { listDrafts } from "../drafts.js";
import { tapFeedback } from "../motion.js";
import { formatRequestUpdatedAt, requestTurn } from "../request-list-view.js";
import { TRIP_ART, countdownText, placeText, tripDay } from "../trips-view.js";
import * as tracking from "../tracking.js";

// The first screen: find a service or an existing request at once. A returning
// customer sees what waits for them before anything else, and only when it is
// true (a payment left open, an unfinished request on this phone, a request
// the server says needs something). Prices and documents stay on each
// service's own page, from the agency's catalog.
export async function renderHomeScreen({ bodyEl }) {
  const signedIn = isAccountUnlocked();
  const name = signedIn ? firstName(getCustomer()?.fullName) : "";
  bodyEl.innerHTML = `
    <header class="hc-top nx-top">
      <h1 class="nx-brand"><img src="assets/brand/logo.webp" alt="نسائم الحرمين للسفر والسياحة" width="760" height="278"></h1>
      <button class="icon-btn home-bell" id="homeBell" aria-label="الإشعارات">${icon("bell", { size: 26 })}<span class="home-bell-dot" id="homeBellDot" hidden></span></button>
    </header>
    <div class="nx-home">
      <section class="nx-hero" aria-labelledby="homeBannerTitle" id="homeHero">
        ${photoHtml("home", { eager: true })}
        <div class="nx-hero-copy"><h2 id="homeBannerTitle">رحلتك تبدأ هنا</h2>${signedIn && name ? `<p>أهلًا ${esc(name)}</p>` : ""}</div>
      </section>

      <div class="nx-stack" id="homeTasks" aria-label="طلباتك"></div>

      <label class="nx-search">${icon("search", { size: 26 })}<span class="sr-only">ابحث عن خدمة</span>
        <input id="homeSearch" type="search" enterkeyhint="search" autocomplete="off" placeholder="ابحث عن خدمة"></label>
      <div class="nx-results" id="homeResults" role="status" hidden></div>
      <p class="field-hint stale-note" id="catalogStale" hidden>${icon("wifi-off", { size: 16 })} تعذّر تحديث الخدمات. افتح الخدمة لتحديث سعرها.</p>

      <section class="nx-stack" aria-labelledby="homeServicesTitle" id="homeServicesSection">
        <h2 id="homeServicesTitle" class="nx-gold-line">خدماتنا</h2>
        <ul class="nx-cards" id="homeServices">${HOME_GROUPS.map((group) => groupCard(group)).join("")}</ul>
      </section>

      <button class="nx-track" id="homeTicketsBtn">${icon("flight", { size: 28 })}<b>حجز تذكرة</b>${icon("chevron-end", { size: 24 })}</button>
      <button class="nx-track" id="homeTrackBtn">
        ${icon("route", { size: 34 })}<b>تتبّع طلبك</b>${icon("chevron-end", { size: 24 })}
      </button>
      <section class="nx-stack" id="homeBanners" aria-labelledby="homeBannersTitle" hidden></section>
      <div class="nx-more">
        <button type="button" class="nx-quiet" id="homeSmartGuideBtn"><span>محتاج مساعدة في الاختيار؟</span>${icon("chevron-start", { size: 18 })}</button>
        <button type="button" class="nx-quiet" id="homeAllServicesBtn"><span>خدمات الوكالة الأخرى</span>${icon("chevron-start", { size: 18 })}</button>
      </div>
    </div>`;

  let services = EIGHT_SERVICES.map((service) => ({ ...service, item: null }));
  let catalogReady = false;
  const open = async (key) => {
    tapFeedback();
    if (key === "visas") return go("visaServices", {}, { title: "التأشيرات والموافقات", tab: "home" });
    // A tap before the catalog arrived waits for it instead of doing nothing.
    if (!catalogReady) await catalogLoad;
    const service = services.find((candidate) => candidate.key === key);
    if (service?.item) openServiceItem(service.item);
    else showUnavailable(service);
  };
  const results = bodyEl.querySelector("#homeResults");
  const showUnavailable = (service) => {
    results.hidden = false;
    results.innerHTML = `<p class="info-note">«${esc(service?.label || "الخدمة")}» غير متاحة للطلب الآن. اسأل موظفنا من «المساعدة».</p>`;
  };

  bodyEl.querySelector("#homeServices").addEventListener("click", (event) => {
    const button = event.target.closest("[data-service]");
    if (button) open(button.dataset.service);
  });
  bodyEl.querySelector("#homeTicketsBtn").addEventListener("click", () => go("tickets", {}, { title: "حجز تذكرة", tab: "home" }));
  bodyEl.querySelector("#homeTrackBtn").addEventListener("click", () => goToTab("requests", "requests", { title: "طلباتي" }));
  bodyEl.querySelector("#homeSmartGuideBtn").addEventListener("click", () => go("smartGuide", {}, { title: "اختيار الخدمة", tab: "home" }));
  bodyEl.querySelector("#homeAllServicesBtn").addEventListener("click", () => go("services", {}, { title: "كل الخدمات", tab: "home" }));
  // Notifications belong to an account; a guest is told so and may sign in.
  bodyEl.querySelector("#homeBell").addEventListener("click", () => {
    tapFeedback();
    if (signedIn) go("notifications", {}, { title: "الإشعارات", tab: "home" });
    else go("login", { notice: "سجّل الدخول لتصلك إشعارات طلباتك هنا. طلبات الزائر تتابعها من «تتبّع طلبك»." }, { title: "تسجيل الدخول", tab: "account" });
  });

  const search = bodyEl.querySelector("#homeSearch");
  const grid = bodyEl.querySelector("#homeServicesSection");
  search.addEventListener("input", () => {
    const query = search.value;
    const found = searchServices(query).slice(0, 4);
    const typing = query.trim().length >= 2;
    results.hidden = !typing;
    grid.hidden = typing && found.length > 0;
    results.innerHTML = !typing ? "" : found.length
      ? found.map(({ service }) => `<button type="button" class="nx-result" data-service="${esc(service.key)}">${serviceArt(service.key, 40)}<span><b>${esc(service.label)}</b><small>${esc(service.start)}</small></span>${icon("chevron-start", { size: 18 })}</button>`).join("")
      : `<p class="info-note">لا توجد خدمة بهذا الاسم. جرّب اسم البلد أو نوع الرحلة، أو اضغط «محتاج مساعدة في الاختيار؟».</p>`;
  });
  results.addEventListener("click", (event) => {
    const button = event.target.closest("[data-service]");
    if (button) open(button.dataset.service);
  });

  const catalogLoad = loadCatalog().then((catalog) => {
    services = withPublished(catalog);
    catalogReady = true;
    if (!bodyEl.isConnected) return;
    // An old copy still finds the service; its own page refuses an old price.
    bodyEl.querySelector("#catalogStale").hidden = catalogDisplayMode(catalog) !== "REFRESH_REQUIRED";
    bodyEl.querySelector("#homeServices").innerHTML = HOME_GROUPS.map((group) => groupCard(group, !group.services.some((key) => services.find((service) => service.key === key)?.item))).join("");
  }).catch(() => {
    if (!bodyEl.isConnected) return;
    results.hidden = false;
    results.innerHTML = `<div class="info-note" role="alert" id="homeCatalogError">تعذّر تحميل الخدمات. تحقق من الاتصال. <button type="button" class="link-btn" id="homeCatalogRetry">إعادة المحاولة</button></div>`;
    results.querySelector("#homeCatalogRetry").addEventListener("click", () => renderHomeScreen({ bodyEl }));
  });

  showTasks(bodyEl, signedIn);
  showBanners(bodyEl, open, () => catalogLoad);
  return { cleanup: () => {} };
}

// A photograph with the service's name on it; the brand's own drawing where
// there is no licensed photograph.
function groupCard(group, unavailable = false) {
  const photo = photoHtml(`card-${group.key}`, { sizes: "50vw" });
  return `<li><button type="button" class="nx-card" data-service="${esc(group.key)}" ${unavailable ? "disabled" : ""}>${photo || serviceArt(group.key === "visas" ? "egypt" : group.key, 64)}<span>${esc(group.label)}</span>${unavailable ? "<small>غير متاحة الآن</small>" : ""}</button></li>`;
}

// What the agency announces now (admin «محتوى الرئيسية»). Nothing when there is none, or when it cannot be read.
async function showBanners(bodyEl, open, ready) {
  const { banners = [] } = await loadHomepage().catch(() => ({}));
  const mount = bodyEl.querySelector("#homeBanners");
  if (!mount || !banners.length) return;
  mount.hidden = false;
  mount.innerHTML = `<h2 id="homeBannersTitle" class="nx-gold-line">من الوكالة الآن</h2>${banners.map((banner, index) => `
    <button type="button" class="nx-card nx-banner" data-banner="${index}">${banner.imageKey ? `<img src="${esc(`${CONFIG.apiBaseUrl}/site-assets/${banner.imageKey}/file?v=${banner.version}`)}" alt="" loading="lazy" decoding="async">` : ""}<span>${esc(banner.title)}</span>${banner.description ? `<small>${esc(banner.description)}</small>` : ""}</button>`).join("")}`;
  mount.querySelectorAll("[data-banner]").forEach((button) => button.addEventListener("click", async () => {
    tapFeedback();
    const { serviceCode } = banners[Number(button.dataset.banner)];
    const eight = EIGHT_SERVICES.find((service) => service.codes.includes(serviceCode));
    if (eight) return open(eight.key);
    await ready();
    const catalog = await loadCatalog();
    const item = [...(catalog.services || []), ...(catalog.visaTypes || [])].find((candidate) => candidate.code === serviceCode);
    if (item) openServiceItem(item);
    else go("services", {}, { title: "كل الخدمات", tab: "home" });
  }));
}

async function nextTrip(signedIn) {
  const { trips, places } = (await (signedIn ? api("/customer/trips") : api("/tracking/trips", { headers: await tracking.trackingHeaders() }))).data;
  const trip = trips.find((candidate) => candidate.state === "UPCOMING" && candidate.confirmed);
  if (!trip) return null;
  const start = trip.departure || { date: trip.legs[0].date, time: trip.legs[0].departTime };
  return { trip, places, title: trip.legs.length ? `${placeText(trip.legs[0].from, places)} ← ${placeText((trip.roundTrip ? trip.legs[0] : trip.legs.at(-1)).to, places)}` : trip.title, when: [tripDay(start.date), start.time].filter(Boolean).join(" · ") };
}

const task = ({ id, kind, small, title, text = "", art = "", data = "" }) => `
  <button type="button" class="nx-task" id="${id}" data-kind="${kind}" ${data}>
    ${art ? `<span class="nx-task-art">${art}</span>` : ""}
    <span class="nx-task-copy"><small>${esc(small)}</small><b>${esc(title)}</b>${text ? `<span>${esc(text)}</span>` : ""}</span>
    ${icon("chevron-start", { size: 20 })}
  </button>`;
const artOf = (code) => serviceArt(EIGHT_SERVICES.find((service) => service.codes.some((candidate) => String(code || "").toUpperCase().startsWith(candidate)))?.key, 40);

// A submitted request (solid card) and an unfinished one on this phone (dashed
// card) never look alike.
async function showTasks(bodyEl, signedIn) {
  const mount = bodyEl.querySelector("#homeTasks");
  const pending = readPendingPayment(localStorage);
  const drafts = listDrafts().slice(0, 2);
  const local = [
    pending ? task({ id: "resumePaymentBtn", kind: "action", small: "مطلوب منك", title: "أكمل الدفع وارفع إشعار التحويل", text: pending.serviceName || "", art: icon("wallet", { size: 28 }) }) : "",
    ...drafts.map((draft, index) => task({ id: `resumeDraft${index}`, kind: "draft", small: "لم يُرسل بعد", title: `أكمل طلب ${draft.item.name}`, text: draft.stepTitle ? `بقيت: ${draft.stepTitle}` : "", art: artOf(draft.item.code) })),
  ];
  mount.innerHTML = local.join("");
  const bind = () => {
    mount.querySelector("#resumePaymentBtn")?.addEventListener("click", () => go("requestPayment", { ...pending, resumed: true }, { title: "الدفع" }));
    drafts.forEach((draft, index) => mount.querySelector(`#resumeDraft${index}`)?.addEventListener("click", () => resumeDraft(draft)));
  };
  bind();

  // Requests the server knows: the account's, or the phone verified here.
  let rows = [];
  let unread = 0;
  try {
    if (signedIn) {
      const [requests, notifications] = await Promise.all([
        api("/customer/requests?limit=20").catch(() => ({ data: [] })),
        api("/customer/notifications?limit=10").catch(() => ({ data: [] })),
      ]);
      rows = requests.data || [];
      unread = (notifications.data || []).filter((notification) => !notification.readAt).length;
    } else if (await tracking.hasTrackingSession()) rows = await tracking.listTrackedRequests().catch(() => []);
  } catch {
    return; // a convenience: Home works without it
  }
  if (!mount.isConnected) return;
  const dot = bodyEl.querySelector("#homeBellDot");
  if (dot) dot.hidden = !unread;
  const order = { action: 0, ready: 1, waiting: 2 };
  const open = rows.map((request) => ({ request, turn: requestTurn(request) })).filter(({ turn }) => turn.kind !== "done")
    .sort((a, b) => order[a.turn.kind] - order[b.turn.kind]).slice(0, 2);
  // The nearest confirmed journey, only when there is one.
  if (rows.length) {
    nextTrip(signedIn).then((found) => {
      if (!found || !mount.isConnected) return;
      mount.insertAdjacentHTML("beforeend", task({ id: "homeNextTrip", kind: "waiting", small: `رحلتك القادمة · ${countdownText(found.trip)}`, title: found.title, text: found.when, art: serviceArt(TRIP_ART[found.trip.kind], 40) }));
      mount.querySelector("#homeNextTrip").addEventListener("click", () => go("tripDetail", { trip: found.trip, places: found.places, channel: signedIn ? "customer" : "tracking" }, { title: "تفاصيل الرحلة", tab: "requests" }));
    }).catch(() => {});
  }
  if (!open.length) return;
  mount.innerHTML = open.map(({ request, turn }, index) => {
    const name = request.visaType?.name || request.serviceRef?.name || request.service?.name || "طلبك";
    const updated = formatRequestUpdatedAt(request.latestUpdateAt || request.updatedAt || request.createdAt);
    return task({
      id: `homeRequest${index}`, kind: turn.kind === "action" ? "action" : "waiting",
      small: turn.kind === "action" ? `مطلوب منك — ${name}` : name,
      title: turn.title,
      text: turn.kind === "waiting" ? `${turn.detail}${updated ? ` · آخر تحديث ${updated}` : ""}` : turn.reason || "",
      art: artOf(request.visaType?.code || request.serviceRef?.code || request.service?.code),
    });
  }).join("") + local.join("");
  bind();
  open.forEach(({ request }, index) => mount.querySelector(`#homeRequest${index}`)?.addEventListener("click", () =>
    go(signedIn ? "requestDetail" : "trackedRequestDetail", { requestId: request.id }, { title: "تفاصيل الطلب", tab: "requests" })));
}

export async function resumeDraft(draft) {
  const catalog = await loadCatalog();
  const items = [...(catalog.services || []), ...(catalog.visaTypes || [])];
  const item = items.find((candidate) => candidate.id === draft.item.id);
  // An Umrah package or an Egypt entry method opens inside its own chooser.
  openServiceItem(item || draft.item, { resume: true });
}
