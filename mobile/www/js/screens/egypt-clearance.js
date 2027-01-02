import { esc, confirmDialog, skeletonList } from "../ui.js";
import { setBackInterceptor } from "../router.js";
import { railHtml, stepHeadHtml } from "../step-rail.js";
import { enterStep } from "../flow-view.js";
import { icon } from "../icons.js";
import { loadCatalog, loadPublicSettings, parseFaq } from "../catalog.js";
import { EGYPT_UNAVAILABLE, egyptVariantOptions } from "../egypt-view.js";
import { renderIntakeScreen } from "./intake.js";

// Egypt security approval (موافقة حربي): the entry method with its configured
// price, then the request step by step. A variant without a published fixed
// price is shown as unavailable; new bookings never fall back to a quote.
const CHOOSER_STEPS = [
  { key: "package", title: "طريقة الدخول" }, { key: "count", title: "كم عدد المسافرين؟" }, { key: "travelers", title: "بيانات المسافرين" },
  { key: "route", title: "الرحلة والتذكرة" }, { key: "contact", title: "كيف نتواصل معك؟" }, { key: "review", title: "المراجعة والإرسال" },
];

export async function renderEgyptClearanceScreen({ bodyEl, params }) {
  // `variantCode`: an entry method already chosen on the home screen.
  const { item, variantCode = null } = params;
  bodyEl.innerHTML = `
    <section id="egyptChooseSection">
      <div class="nx-flow">
        ${railHtml(CHOOSER_STEPS, "package", new Set(), esc)}
        <div class="nx-flow-main">
          ${stepHeadHtml(CHOOSER_STEPS, "package", esc, { title: "كيف ستدخل مصر؟", hint: "تقدر تطلب الموافقة وحدها الآن، وتحدد موعد السفر لاحقًا." })}
          <div class="nx-step-body" id="egyptVariants">${skeletonList(2)}</div>
          <details class="nx-why"><summary>ما معنى «التعميم»؟</summary><p>التعميم هو إرسال اسمك وموعد وصولك إلى المنفذ الذي ستدخل منه بعد صدور الموافقة. نطلبه بعد أن ترسل لنا الحجز أو تاريخ الوصول، ولا نبدأه قبل ذلك.</p></details>
          <div id="egyptFaq"></div>
        </div>
      </div>
      <div class="nx-actions" id="egyptChooseActions" hidden><button type="button" class="primary" id="egyptContinueBtn">متابعة بنفس الاختيار</button></div>
    </section>
    <div id="egyptIntakeMount" hidden></div>
  `;
  enterStep(bodyEl);

  const variantsEl = bodyEl.querySelector("#egyptVariants");
  const mount = bodyEl.querySelector("#egyptIntakeMount");
  const chooseSection = bodyEl.querySelector("#egyptChooseSection");
  loadFaq(bodyEl.querySelector("#egyptFaq"));

  let catalog;
  try {
    // Booking must use a freshly confirmed catalog, never cached prices.
    catalog = await loadCatalog({ fresh: true });
    if (catalog.stale) throw new Error("تعذر تحديث الأسعار الحالية من الخادم.");
  } catch {
    variantsEl.innerHTML = '<p role="alert" class="info-note">تعذر تحميل أسعار الموافقة من الخادم. تحقق من الاتصال وأعد المحاولة؛ لم يتم إيقاف الخدمة.</p><button type="button" class="btn secondary" id="egyptRetryCatalog">إعادة المحاولة</button>';
    variantsEl.querySelector("#egyptRetryCatalog").addEventListener("click", () => renderEgyptClearanceScreen({ bodyEl, params }));
    return;
  }
  // A confirmed catalog without active, FIXED-priced variants is genuinely
  // unavailable; unlike a network error this is an agency configuration issue.
  const options = egyptVariantOptions(catalog);
  const bookable = options.filter((option) => option.bookable);

  let currentCode = null;
  let intake = null;
  const showChooser = () => {
    if (intake?.isBusy()) return;
    chooseSection.hidden = false;
    mount.hidden = true;
    bodyEl.querySelector("#egyptChooseActions").hidden = false;
    enterStep(chooseSection);
  };
  const showForm = () => { chooseSection.hidden = true; mount.hidden = false; };
  setBackInterceptor(() => (!mount.hidden && currentCode ? Boolean(intake?.back()) : false));
  const choose = async (option) => {
    if (option.code === currentCode) { showForm(); intake?.showDetails(); return; }
    // Another entry method starts a new form: files already picked would be lost.
    if (currentCode && mount.querySelector(".slot-ok") && !confirmDialog("تغيير طريقة الدخول يمسح الملفات التي رفعتها. هل تريد المتابعة؟")) return;
    currentCode = option.code;
    variantsEl.querySelectorAll("[data-code]").forEach((button) => {
      const selected = button.dataset.code === option.code;
      button.classList.toggle("selected", selected);
      button.setAttribute("aria-checked", String(selected));
    });
    // A fresh container per choice: an earlier choice still loading finishes
    // into its own detached container and can never replace this form.
    const form = document.createElement("div");
    mount.replaceChildren(form);
    intake = null;
    showForm();
    await renderIntakeScreen({
      bodyEl: form, setTitle: () => {}, item: option.item, onEditPackage: showChooser,
      onController: (controller) => { if (form.isConnected) intake = controller; },
    });
  };

  variantsEl.innerHTML = `
    <div class="variant-list nx-choices" role="radiogroup" aria-labelledby="stepTitle">
      ${options.map((option) => `
        <button type="button" class="variant-card nx-choice${option.bookable ? "" : " variant-unavailable"}" role="radio" aria-checked="false" data-code="${esc(option.code)}" ${option.bookable ? "" : 'disabled aria-disabled="true"'}>
          <span class="variant-method-icon" aria-hidden="true">${icon(option.entryMode === "AIR" ? "plane" : "map-pin", { size: 26 })}</span>
          <span class="variant-copy"><strong>${esc(option.name)}</strong>
            <span class="variant-price${option.bookable ? "" : " variant-price-quote"}"><bdi>${esc(option.priceText)}</bdi></span>
            ${option.sdgText ? `<small class="variant-sdg"><bdi>${esc(option.sdgText)}</bdi></small>` : ""}
          </span>
          ${option.bookable ? icon("chevron-start", { size: 18 }) : ""}
        </button>`).join("")}
    </div>`;
  variantsEl.querySelectorAll("[data-code]:not([disabled])").forEach((button) => {
    button.addEventListener("click", () => choose(options.find((option) => option.code === button.dataset.code)));
  });
  bodyEl.querySelector("#egyptContinueBtn").addEventListener("click", () => { const option = options.find((candidate) => candidate.code === currentCode); if (option) choose(option); });

  if (!bookable.length) {
    variantsEl.insertAdjacentHTML("beforeend", `<p class="info-note" id="egyptUnavailable">${esc(EGYPT_UNAVAILABLE)}. يرجى التواصل مع الوكالة.</p>`);
    return;
  }
  // An explicit choice from the home screen is honoured or reported, never
  // swapped for the other entry method.
  if (variantCode && !bookable.some((option) => option.code === variantCode)) {
    variantsEl.insertAdjacentHTML("beforeend", '<p class="info-note" id="egyptPreselectGone">طريقة الدخول التي اخترتها غير متاحة الآن بسعر ثابت. اختر من الخيارات أعلاه.</p>');
    return;
  }
  const preselected = bookable.find((option) => option.code === variantCode) || bookable.find((option) => option.item.id === item?.id) || (!variantCode && bookable.length === 1 ? bookable[0] : null);
  if (preselected) await choose(preselected);
}

async function loadFaq(el) {
  try {
    const settings = await loadPublicSettings();
    const faq = parseFaq(settings.EGYPT_CLEARANCE_FAQ);
    if (!faq.length) return;
    // Help, not the main flow: collapsed, below the request form.
    el.innerHTML = `
      <details class="section faq-section faq-collapsed" id="egyptFaqHelp">
        <summary><h3>مساعدة: الأسئلة الشائعة</h3></summary>
        ${faq.map((entry) => `<details class="faq-item"><summary>${esc(entry.question)}</summary><p>${esc(entry.answer)}</p></details>`).join("")}
      </details>`;
  } catch {
    // FAQ is supplementary content — never block the intake form on it.
  }
}
