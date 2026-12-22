import { esc, skeletonGrid, skeletonList, errorState, emptyState } from "../ui.js";
import { startingPrice, priceText, sdgText, durationOf, shortDescription, serviceDirectoryItems, groupServiceDirectory, hubVisaTypes, travelPackageItems, VISAS_HUB_ITEM, PACKAGES_HUB_ITEM } from "../service-view.js";
import { stagger } from "../motion.js";
import { icon, iconForService } from "../icons.js";
import { loadCatalog, cachedCatalog } from "../catalog.js";
import { isUmrahPackage } from "../umrah-view.js";
import { isEgyptClearanceItem } from "../egypt-view.js";
import { go } from "../router.js";
import { renderApplicationForm } from "./application-form.js";
import { renderIntakeScreen } from "./intake.js";

export const VISAS_HUB_CODE = VISAS_HUB_ITEM.id;
export const PACKAGES_HUB_CODE = PACKAGES_HUB_ITEM.id;

function findItemById(catalog, id) {
  return catalog.services.find((s) => s.id === id) || catalog.visaTypes.find((v) => v.id === id);
}

// The single dispatcher every service card in the app calls through — it
// decides, per item, whether a dedicated screen exists (Umrah, Flights,
// Hotels, Ferries, Egypt Security Approval, Saudi Family Visit) or falls
// back to the generic-but-requirement-driven detail screen. Mirrors
// web/src/lib/service-routes.ts's resolveServiceHref.
export async function openServiceById(id, catalogHint) {
  if (id === VISAS_HUB_CODE) {
    go("visasHub", {}, { title: "التأشيرات", tab: "home" });
    return;
  }
  if (id === PACKAGES_HUB_CODE) {
    go("packagesHub", {}, { title: "باقات السفر", tab: "services" });
    return;
  }
  let catalog = catalogHint;
  let item = catalog && findItemById(catalog, id);
  if (!item) {
    catalog = await loadCatalog();
    item = findItemById(catalog, id);
  }
  if (!item) return;
  openServiceItem(item);
}

// Opening a service shows its details first (price, duration, what is
// needed, steps) with a fixed "start the request" button; the request form
// itself is the dedicated screen resolveServiceScreen() picks. Umrah and the
// Egypt approval skip the details page: their own screen already shows each
// option's fixed price and what it includes, so it would only add a tap.
// `extra` (e.g. { packageId }) preselects an option there.
// An Umrah package found in any list opens the same chooser, with that
// package selected, so it is never booked outside its fixed price.
const isUmrahEntry = (item) => ["SVC-UMRAH", "VISA-UMRAH"].includes(String(item?.code || "").toUpperCase()) || String(item?.category || "").toLowerCase() === "umrah";

function umrahService() {
  const catalog = cachedCatalog();
  const items = [...(catalog?.services || []), ...(catalog?.visaTypes || [])];
  return items.find((candidate) => candidate.code === "SVC-UMRAH") || items.find((candidate) => candidate.code === "VISA-UMRAH") || null;
}

export function openServiceItem(item, extra = {}) {
  if (isUmrahPackage(item)) {
    // The Umrah screen resolves the Umrah service itself when it is not cached.
    go("umrah", { item: umrahService(), packageId: item.id, ...extra }, { title: "العمرة", tab: "services" });
    return;
  }
  if (isUmrahEntry(item)) {
    go("umrah", { item, ...extra }, { title: "العمرة", tab: "services" });
    return;
  }
  if (isEgyptClearanceItem(item)) {
    go("egyptClearance", { item, ...extra }, { title: "الموافقة الأمنية لمصر", tab: "services" });
    return;
  }
  go("serviceInfo", { item }, { title: item.name, tab: "services" });
}

export async function renderServicesScreen({ bodyEl }) {
  bodyEl.innerHTML = `<div class="svc-flow">${skeletonList(5)}</div>`;
  try {
    const catalog = await loadCatalog();
    const groups = groupServiceDirectory(catalog);
    if (!groups.length) {
      bodyEl.innerHTML = emptyState({ icon: "inbox", title: "لا توجد خدمات منشورة حالياً" });
      return;
    }
    bodyEl.innerHTML = `
      ${catalog.stale ? `<p class="field-hint stale-note">${icon("wifi-off", { size: 14 })} تعذر تحديث الخدمات الآن؛ المعروض آخر نسخة محفوظة وقد لا تكون محدثة.</p>` : ""}
      <div class="svc-groups">
        ${groups.map((group) => `
          <section class="svc-group" aria-label="${esc(group.title)}">
            <h2 class="svc-group-title"><span class="svc-group-diamond" aria-hidden="true"></span>${esc(group.title)}</h2>
            <ul class="svc-flow svc-group-list">
              ${group.items.map(serviceRow).join("")}
            </ul>
          </section>`).join("")}
      </div>`;
    bodyEl.querySelectorAll("[data-id]").forEach((row) => {
      row.addEventListener("click", () => openServiceById(row.dataset.id, catalog));
    });
    bodyEl.querySelectorAll(".svc-flow").forEach((list) => stagger(list));
  } catch (error) {
    bodyEl.innerHTML = errorState(error.message, { onRetry: () => renderServicesScreen({ bodyEl }) });
  }
}

function serviceRow(item) {
  const price = startingPrice(item);
  const duration = durationOf(item);
  const description = shortDescription(item);
  return `
    <li class="svc-step">
      <button class="svc-card" data-id="${esc(item.id)}" aria-label="عرض تفاصيل ${esc(item.name)}">
        <span class="svc-node" aria-hidden="true">${icon(iconForService(item), { size: 20 })}</span>
        <span class="svc-head"><strong>${esc(item.name)}</strong>${item.country ? `<small>${esc(item.country)}</small>` : ""}</span>
        ${description ? `<span class="svc-desc">${esc(description)}</span>` : ""}
        <span class="svc-meta">
          ${price ? `<span class="chip chip-price">${item.pricingMode === "FIXED" ? "" : "من "}<bdi>${esc(priceText(price))}</bdi>${sdgText(price) ? ` <i><bdi>${esc(sdgText(price))}</bdi></i>` : ""}</span>` : `<span class="chip">${item.pricingMode === "FIXED" ? "السعر غير متاح حالياً" : "السعر بعد مراجعة الطلب"}</span>`}
          ${duration ? `<span class="chip">${icon("clock", { size: 13 })} ${esc(duration)}</span>` : ""}
        </span>
        <span class="svc-cta">عرض التفاصيل ${icon("chevron-start", { size: 15 })}</span>
      </button>
    </li>`;
}

export async function renderVisasHubScreen({ bodyEl }) {
  bodyEl.innerHTML = `<div class="services-grid">${skeletonGrid(6)}</div>`;
  try {
    const catalog = await loadCatalog();
    const visaTypes = hubVisaTypes(catalog);
    if (!visaTypes.length) {
      bodyEl.innerHTML = emptyState({ icon: "inbox", title: "لا توجد أنواع تأشيرات منشورة حالياً" });
      return;
    }
    bodyEl.innerHTML = `
      <p class="field-hint section-intro">اختر نوع التأشيرة لعرض المتطلبات والسعر وبدء الطلب.</p>
      <div class="package-list">
        ${visaTypes.map((visaType) => `
          <button class="package-card" data-id="${esc(visaType.id)}">
            <span class="service-card-icon">${icon(iconForService(visaType), { size: 22 })}</span>
            <div>
              <b>${esc(visaType.name)}</b>
              ${visaType.country ? `<span>${esc(visaType.country)}</span>` : ""}
            </div>
            <span class="chevron">${icon("chevron-start", { size: 16 })}</span>
          </button>`).join("")}
      </div>`;
    bodyEl.querySelectorAll(".package-card").forEach((card) => {
      card.addEventListener("click", () => {
        const visaType = visaTypes.find((v) => v.id === card.dataset.id);
        if (visaType) openServiceItem(visaType);
      });
    });
  } catch (error) {
    bodyEl.innerHTML = errorState(error.message, { onRetry: () => renderVisasHubScreen({ bodyEl }) });
  }
}

export async function renderPackagesHubScreen({ bodyEl }) {
  bodyEl.innerHTML = `<div class="svc-flow">${skeletonList(3)}</div>`;
  try {
    const catalog = await loadCatalog({ fresh: true });
    if (!bodyEl.isConnected) return;
    const packages = travelPackageItems(catalog);
    if (!packages.length) {
      bodyEl.innerHTML = emptyState({ icon: "package", title: "لا توجد باقات سفر منشورة حالياً" });
      return;
    }
    bodyEl.innerHTML = `
      <p class="field-hint section-intro">اختر باقة السفر، ثم حدد الوجهة والتواريخ والمسافرين ليتابع فريق الوكالة طلبك.</p>
      <ul class="svc-flow" id="travelPackagesList">${packages.map(serviceRow).join("")}</ul>`;
    bodyEl.querySelectorAll("[data-id]").forEach((card) => {
      card.addEventListener("click", () => openServiceById(card.dataset.id, catalog));
    });
    stagger(bodyEl.querySelector("#travelPackagesList"));
  } catch (error) {
    if (bodyEl.isConnected) bodyEl.innerHTML = errorState(error.message, { onRetry: () => renderPackagesHubScreen({ bodyEl }) });
  }
}

// Generic dedicated-service screen: a short hero + what's included + the
// real requirement-driven intake form. Used for every service/visa type
// that doesn't have a hand-built experience of its own (International
// Visa, Work Visa, Tasheel, a future catalog addition, ...).
export async function renderServiceDetailScreen({ bodyEl, setTitle, params }) {
  const { item } = params;
  setTitle(item.name);
  bodyEl.innerHTML = `
    <div class="service-hero">
      <div class="service-hero-icon">${icon(iconForService(item), { size: 36 })}</div>
      <h2>${esc(item.name)}</h2>
      <p>${esc(item.description || "خدمة متاحة عبر نسائم الحرمين، يتابعها فريقنا من الطلب حتى التسليم.")}</p>
    </div>
    <div id="intakeMount"></div>
  `;
  const mount = bodyEl.querySelector("#intakeMount");
  if (item.applicationForm) await renderApplicationForm({ bodyEl: mount, item });
  else await renderIntakeScreen({ bodyEl: mount, setTitle: () => {}, item });
}
