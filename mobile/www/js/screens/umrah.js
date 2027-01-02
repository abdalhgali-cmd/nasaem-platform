import { esc, toast, skeletonList, confirmDialog } from "../ui.js";
import { startingPrice, sdgText, sdgUnavailable, SDG_UNAVAILABLE_NOTICE, shortDescription, durationOf } from "../service-view.js";
import { umrahTripFacts, isApprovedUmrahPackage, isUmrahPackage, umrahLoadState, umrahOwnName, umrahPackageDetails, umrahPriceText, UMRAH_PRICE_MISSING } from "../umrah-view.js";
import { icon } from "../icons.js";
import { railHtml, stepHeadHtml } from "../step-rail.js";
import { enterStep } from "../flow-view.js";
import { loadCatalog, loadPackages } from "../catalog.js";
import { loadAgency, whatsappLink } from "../agency.js";
import { renderIntakeScreen } from "./intake.js";
import { setBackInterceptor } from "../router.js";

// Umrah in three steps: choose the package (its exact fixed price, the
// server's SDG equivalent and what it includes), add the requirements, then
// review and confirm the total. A package without a fixed price cannot be
// booked: it is shown as unavailable, never as «price later».
// `params.packageId`: a package already chosen on the home screen.
// The Umrah service (or its visa type) whose checklist a package without its
// own falls back to — never another package.
async function umrahBaseItem(item) {
  if (item && !isUmrahPackage(item)) return item;
  const catalog = await loadCatalog();
  const items = [...(catalog.services || []), ...(catalog.visaTypes || [])];
  return items.find((candidate) => candidate.code === "SVC-UMRAH") || items.find((candidate) => candidate.code === "VISA-UMRAH") || null;
}

// Before a choice only the names of the steps are known; the form counts them.
const CHOOSER_STEPS = [
  { key: "package", title: "نوع العمرة" }, { key: "count", title: "كم عدد المعتمرين؟" }, { key: "travelers", title: "جوازات المعتمرين" },
  { key: "documents", title: "الضامن" }, { key: "contact", title: "السفر والتواصل" }, { key: "review", title: "المراجعة والإرسال" },
];

export async function renderUmrahScreen({ bodyEl, params }) {
  const { packageId = null } = params;
  bodyEl.innerHTML = `
    <section id="umrahChooseSection">
      <div class="nx-flow">
        ${railHtml(CHOOSER_STEPS, "package", new Set(), esc)}
        <div class="nx-flow-main">
          ${stepHeadHtml(CHOOSER_STEPS, "package", esc, { title: "اختر نوع العمرة", hint: "افتح السهم لمعرفة ما تشمله كل خدمة، ثم اختر ما يناسبك." })}
          <div id="packagesList" class="package-list nx-step-body" role="radiogroup" aria-labelledby="stepTitle">${skeletonList(3)}</div>
        </div>
      </div>
      <div class="nx-actions" id="umrahChooseActions" hidden><button type="button" class="primary" id="umrahContinueBtn">متابعة بنفس الاختيار</button></div>
    </section>
    <div id="umrahIntakeMount"></div>
  `;
  enterStep(bodyEl);

  const packagesList = bodyEl.querySelector("#packagesList");
  let packages = [];
  let item;
  let loadError = null;
  try {
    [packages, item] = await Promise.all([loadPackages().then((list) => list.filter(isApprovedUmrahPackage)), umrahBaseItem(params.item)]);
  } catch (error) {
    loadError = error;
  }

  // A network or server failure is said as such, with a retry; only an
  // answer from the server can say that nothing is bookable.
  const state = umrahLoadState({ error: loadError, packages });
  if (state.kind === "NETWORK" || state.kind === "API_ERROR") {
    packagesList.innerHTML = `
      <p class="info-note error-note" id="umrahLoadError" data-state="${state.kind}" role="alert">${icon("info", { size: 15 })} ${esc(state.message)}</p>
      <button type="button" class="primary" id="umrahRetryBtn">إعادة المحاولة</button>`;
    packagesList.querySelector("#umrahRetryBtn").addEventListener("click", () => renderUmrahScreen({ bodyEl, params }));
    return;
  }

  const bookable = packages.filter((pkg) => umrahPriceText(pkg));
  if (!bookable.length) {
    // No package published, or published ones without a fixed price yet:
    // the published ones are still listed (not selectable) with the reason.
    packagesList.innerHTML = `
      <p class="info-note" id="umrahUnavailable" data-state="${state.kind}">${icon("info", { size: 15 })} ${esc(state.message)}</p>
      ${packages.map((pkg) => packageCard(pkg)).join("")}
      <a class="secondary" id="umrahWhatsapp" target="_blank" rel="noopener">تواصل معنا عبر واتساب</a>`;
    loadAgency().then((agency) => {
      const link = packagesList.querySelector("#umrahWhatsapp");
      if (link) link.href = whatsappLink(agency.whatsapp, "السلام عليكم، أريد الاستفسار عن باقات العمرة");
    });
    return;
  }

  packagesList.innerHTML = packages.map((pkg) => packageCard(pkg)).join("");

  // Three steps on this screen: the package (step 1), then the form (step 2)
  // and its review (step 3, inside the form). Steps only show or hide parts,
  // so «السابق», «تعديل» and the phone's back button keep what was typed and
  // every picked file.
  const chooseSection = bodyEl.querySelector("#umrahChooseSection");
  const intakeMount = bodyEl.querySelector("#umrahIntakeMount");
  let intake = null;
  const showPackageStep = () => {
    if (intake?.isBusy()) return;
    chooseSection.hidden = false;
    intakeMount.hidden = true;
    bodyEl.querySelector("#umrahChooseActions").hidden = false;
    enterStep(chooseSection);
  };
  const showFormStep = () => {
    chooseSection.hidden = true;
    intakeMount.hidden = false;
  };
  bodyEl.querySelector("#umrahContinueBtn").addEventListener("click", () => { if (currentId) choose(bookable.find((pkg) => pkg.id === currentId)); });
  // One step back inside the form; its first step answers with the chooser.
  setBackInterceptor(() => (intakeMount.hidden === false && currentId ? Boolean(intake?.back()) : false));

  let currentId = null;
  const choose = (pkg) => {
    if (intake?.isBusy()) return;
    if (pkg.id === currentId) {
      // The same package again (after «تعديل»): back to the form as it was.
      showFormStep(pkg);
      intake?.showDetails();
      return;
    }
    // Another package starts a new form: files already picked would be lost.
    if (currentId && bodyEl.querySelector("#umrahIntakeMount .slot-ok") && !confirmDialog("تغيير الباقة يمسح الملفات التي رفعتها. هل تريد المتابعة؟")) return;
    currentId = pkg.id;
    packagesList.querySelectorAll(".package-card").forEach((card) => {
      const selected = card.dataset.id === pkg.id;
      card.classList.toggle("selected", selected);
      card.setAttribute("aria-checked", String(selected));
    });
    intake = null;
    mountIntake(bodyEl, pkg, item, {
      onEditPackage: showPackageStep,
      onController: (controller) => { intake = controller; },
      onBusyChange: (busy) => {
        chooseSection.toggleAttribute("inert", busy);
        const backButton = bodyEl.parentElement?.querySelector(".back-btn");
        if (backButton) backButton.disabled = busy;
      },
    });
    showFormStep(pkg);
  };
  packagesList.querySelectorAll(".package-card:not([disabled])").forEach((card) => {
    card.addEventListener("click", () => {
      const pkg = bookable.find((candidate) => candidate.id === card.dataset.id);
      if (pkg) choose(pkg);
    });
  });

  // An explicit choice from the home screen is honoured or reported, never
  // swapped for another package; otherwise keep the chooser visible.
  if (packageId) {
    const requested = bookable.find((pkg) => pkg.id === packageId);
    if (requested) choose(requested);
    else packagesList.insertAdjacentHTML("beforebegin", `<p class="info-note" id="umrahPreselectGone">${icon("info", { size: 15 })} الباقة التي اخترتها لم تعد متاحة بسعر ثابت. اختر من الباقات التالية.</p>`);
  }
}

function packageCard(pkg) {
  const details = umrahPackageDetails(pkg);
  // The kind in the agency's own words; the package's name too when it says
  // more (two flight packages are told apart by it).
  const title = details.kindLabel || pkg.name;
  const own = details.kindLabel ? umrahOwnName(pkg) : "";
  const fixed = umrahPriceText(pkg);
  const price = startingPrice(pkg);
  const sdg = fixed && price ? sdgText(price) || (sdgUnavailable(price) ? SDG_UNAVAILABLE_NOTICE : "") : "";
  const trip = umrahTripFacts(pkg);
  return `
    <article class="nx-umrah-option"><button type="button" class="package-card${fixed ? "" : " package-unavailable"}" role="radio" aria-checked="false" data-id="${esc(pkg.id)}" aria-label="${esc(`${title}${own ? `، ${own}` : ""}${fixed ? `، ${fixed}` : `، ${UMRAH_PRICE_MISSING}`}`)}" ${fixed ? "" : 'disabled aria-disabled="true"'}>
      <span class="package-radio" aria-hidden="true"></span>
      <div class="package-body">
        <span class="package-title-row"><b>${esc(title)}</b>${own ? `<span class="package-own-name">${esc(own)}</span>` : ""}</span>
        ${shortDescription(pkg) ? `<span class="package-description">${esc(shortDescription(pkg, 82))}</span>` : ""}
        ${durationOf(pkg) ? `<span class="package-duration">${icon("clock", { size: 13 })} ${esc(durationOf(pkg))}</span>` : ""}
        ${trip.facts.map((fact) => `<span class="package-duration">${icon("calendar", { size: 13 })} ${esc(fact)}</span>`).join("")}

      </div>
      ${fixed
        ? `<strong class="package-price"><bdi>${esc(fixed)}</bdi>${sdg ? `<small><bdi>${esc(sdg)}</bdi></small>` : ""}</strong>`
        : `<span class="pending-price">${esc(UMRAH_PRICE_MISSING)}</span>`}
    </button>
    <details class="nx-package-details"><summary>الخدمات المشمولة <span class="nx-expand-arrow" aria-hidden="true">⌄</span></summary><div class="nx-package-content">${details.included.length ? `<ul>${details.included.map((entry) => `<li>${icon("check", { size: 15 })} ${esc(entry)}</li>`).join("")}</ul>` : `<p>تُعرض الخدمات عند اعتماد تفاصيل الباقة.</p>`}${details.excluded.length ? `<p>لا يشمل: ${esc(details.excluded.join("، "))}</p>` : ""}${details.kind === "VISA_ONLY" ? `<p>يمكنك حجز تذكرة من الوكالة اختياريًا بعد صدور التأشيرة.</p>` : ""}</div></details></article>`;
}

// `baseItem` (the Umrah service) supplies the checklist when the chosen package
// has none of its own. The package's own fixed price is the total; the form
// shows it beside the send button.
function mountIntake(bodyEl, item, baseItem = null, { onEditPackage = null, onController = null, onBusyChange = null } = {}) {
  // A fresh container per choice: an earlier choice still loading finishes
  // into its own detached container and can never replace this form.
  const mount = document.createElement("div");
  bodyEl.querySelector("#umrahIntakeMount").replaceChildren(mount);
  const fixed = umrahPriceText(item);
  const selection = {
    summary: `الباقة المختارة: ${[umrahPackageDetails(item).kindLabel, umrahOwnName(item)].filter(Boolean).join("، ") || item.name} — ${fixed}`,
    details: { type: "UMRAH_PACKAGE", packageId: item.id, name: item.name, basePrice: startingPrice(item)?.amount ?? null, currency: startingPrice(item)?.currency ?? null },
  };
  renderIntakeScreen({ bodyEl: mount, setTitle: () => {}, item, selection, fallbackRequirementsItem: baseItem, showSelection: false, requireChecklist: true, onEditPackage,
    onController: (controller) => { if (mount.isConnected) onController?.(controller); },
    onBusyChange: (busy) => { if (mount.isConnected) onBusyChange?.(busy); },
  })
    .catch((error) => toast(error.message, { tone: "error" }));
}
