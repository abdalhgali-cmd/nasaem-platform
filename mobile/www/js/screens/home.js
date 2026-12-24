import { api } from "../api.js";
import { esc } from "../ui.js";
import { icon } from "../icons.js";
import { serviceArt } from "../service-art.js";
import { EIGHT_SERVICES, searchServices, withPublished } from "../service-finder.js";
import { getCustomer, isAccountUnlocked } from "../auth.js";
import { loadCatalog } from "../catalog.js";
import { catalogDisplayMode } from "../catalog-display-policy.js";
import { go, goToTab } from "../router.js";
import { openServiceItem } from "./services.js";
import { firstName, readPendingPayment } from "../experience-core.js";
import { listDrafts } from "../drafts.js";
import { tapFeedback } from "../motion.js";
import { formatRequestUpdatedAt, requestTurn } from "../request-list-view.js";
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
      <h1 class="nx-brand">
        <img src="assets/brand/logo-mark.png" alt="" width="48" height="48">
        <span><b>نسائم الحرمين</b><small>${signedIn && name ? `أهلًا ${esc(name)}` : "للسفر والسياحة"}</small></span>
      </h1>
      ${signedIn
        ? `<button class="icon-btn home-bell" id="homeBell" aria-label="الإشعارات">${icon("bell", { size: 22 })}<span class="home-bell-dot" id="homeBellDot" hidden></span></button>
           <button class="nx-enter" id="homeAccountBtn">${icon("user", { size: 18 })}<span>حسابي</span></button>`
        : `<button class="nx-enter" id="homeLoginBtn">تسجيل الدخول</button>`}
    </header>
    <div class="nx-home">
      <div class="nx-stack" id="homeTasks" aria-label="طلباتك"></div>

      <section class="nx-banner" aria-labelledby="homeBannerTitle">
        <img src="assets/art/makkah.svg" alt="" width="720" height="360">
        <div class="nx-banner-copy">
          <h2 id="homeBannerTitle">عمرتك من التأشيرة إلى العودة</h2>
          <p>تأشيرة فقط، أو برنامج كامل يتابعه موظف مخصص.</p>
          <button type="button" class="nx-cta" id="homeUmrahBtn">ابدأ طلب العمرة</button>
        </div>
      </section>

      <button class="nx-track" id="homeTrackBtn">
        ${icon("requests", { size: 24 })}
        <span><b>تتبّع طلبك</b><small>${signedIn ? "كل طلباتك في مكان واحد" : "برقم هاتفك، دون حساب"}</small></span>
        ${icon("chevron-start", { size: 18 })}
      </button>

      <section class="nx-stack" aria-labelledby="homeServicesTitle">
        <h2 id="homeServicesTitle">خدماتنا</h2>
        <label class="nx-search">${icon("search", { size: 22 })}<span class="sr-only">ابحث عن خدمة</span>
          <input id="homeSearch" type="search" enterkeyhint="search" autocomplete="off" placeholder="مثلًا: باخرة، مصر، زيارة"></label>
        <div class="nx-results" id="homeResults" role="status" hidden></div>
        <p class="field-hint stale-note" id="catalogStale" hidden>${icon("wifi-off", { size: 16 })} تعذّر تحديث الخدمات. افتح الخدمة لتحديث سعرها.</p>
        <div class="nx-services-wrap"><ul class="nx-services" id="homeServices">${EIGHT_SERVICES.map((service) => tile(service)).join("")}</ul></div>
        <button type="button" class="nx-quiet" id="homeSmartGuideBtn"><span>محتاج مساعدة في الاختيار؟</span>${icon("chevron-start", { size: 18 })}</button>
        <button type="button" class="nx-quiet" id="homeAllServicesBtn"><span>خدمات الوكالة الأخرى</span>${icon("chevron-start", { size: 18 })}</button>
      </section>
    </div>`;

  let services = EIGHT_SERVICES.map((service) => ({ ...service, item: null }));
  let catalogReady = false;
  const open = async (key) => {
    tapFeedback();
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
  bodyEl.querySelector("#homeUmrahBtn").addEventListener("click", () => open("umrah"));
  bodyEl.querySelector("#homeTrackBtn").addEventListener("click", () => goToTab("requests", "requests", { title: "طلباتي" }));
  bodyEl.querySelector("#homeSmartGuideBtn").addEventListener("click", () => go("smartGuide", {}, { title: "اختيار الخدمة", tab: "home" }));
  bodyEl.querySelector("#homeAllServicesBtn").addEventListener("click", () => go("services", {}, { title: "كل الخدمات", tab: "home" }));
  bodyEl.querySelector("#homeLoginBtn")?.addEventListener("click", () => go("login", {}, { title: "تسجيل الدخول", tab: "account" }));
  bodyEl.querySelector("#homeAccountBtn")?.addEventListener("click", () => goToTab("account", "account", { title: "حسابي" }));
  bodyEl.querySelector("#homeBell")?.addEventListener("click", () => { tapFeedback(); go("notifications", {}, { title: "الإشعارات", tab: "home" }); });

  const search = bodyEl.querySelector("#homeSearch");
  const grid = bodyEl.querySelector(".nx-services-wrap");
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
    bodyEl.querySelector("#homeServices").innerHTML = services.map((service) => tile(service, !service.item)).join("");
  }).catch(() => {
    if (!bodyEl.isConnected) return;
    results.hidden = false;
    results.innerHTML = `<div class="info-note" role="alert" id="homeCatalogError">تعذّر تحميل الخدمات. تحقق من الاتصال. <button type="button" class="link-btn" id="homeCatalogRetry">إعادة المحاولة</button></div>`;
    results.querySelector("#homeCatalogRetry").addEventListener("click", () => renderHomeScreen({ bodyEl }));
  });

  showTasks(bodyEl, signedIn);
  return { cleanup: () => {} };
}

function tile(service, unavailable = false) {
  return `<li><button type="button" class="nx-service" data-service="${esc(service.key)}" ${unavailable ? "disabled" : ""}>${serviceArt(service.key, 48)}<span>${esc(service.short || service.label)}</span>${unavailable ? "<small>غير متاحة الآن</small>" : ""}</button></li>`;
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
