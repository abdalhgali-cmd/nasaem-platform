// Before a request starts: what comes out, what is needed, the fees, how long
// and how it is delivered, then the steps. Every amount, document and
// duration is the agency's (catalog, checklist or the server's form).
import { api } from "../api.js";
import { esc } from "../ui.js";
import { icon, iconForService } from "../icons.js";
import { go, goToTab, setFlowMode } from "../router.js";
import { loadCatalog, loadPackages, resolveServiceScreen } from "../catalog.js";
import { egyptVariantOptions } from "../egypt-view.js";
import { umrahKindOffers, UMRAH_UNAVAILABLE } from "../umrah-view.js";
import { serviceArt } from "../service-art.js";
import { EIGHT_SERVICES } from "../service-finder.js";
import {
  startingPrice,
  priceText,
  sdgText,
  sdgUnavailable,
  SDG_UNAVAILABLE_NOTICE,
  durationOf,
  groupRequirements,
  requestSteps,
  priceNote,
  FIXED_REQUEST_STEPS,
} from "../service-view.js";
import { stepPhotoHtml } from "../flow-view.js";
import { servicePhoto } from "../photos.js";
import { fixedPricing } from "../pricing-view.js";

const START_TITLES = {
  umrah: "طلب العمرة",
  flights: "تذاكر الطيران",
  ferries: "العبّارات",
  hotels: "حجز الفنادق",
  egyptClearance: "الموافقة الأمنية لمصر",
  saudiFamilyVisit: "الزيارة العائلية",
};

export function startRequest(item) {
  const screen = resolveServiceScreen(item);
  go(screen, { item }, { title: START_TITLES[screen] || item.name, tab: "home" });
}

async function fetchRequirements(item) {
  const scope = item.isVisaType ? "visa-types" : "services";
  const res = await api(`/${scope}/${item.id}/requirements/public`);
  return Array.isArray(res.data) ? res.data : [];
}

// What the customer ends up with, and how: said once, for every service.
const OUTCOMES = {
  umrah: ["تأشيرة العمرة لكل معتمر، وتذاكر وخدمات البرنامج إذا اخترت برنامجًا.", "ملفات داخل طلبك. ينزل ملف كل معتمر فور صدوره."],
  egypt: ["الموافقة الأمنية لدخول مصر، للمسافرين في الطلب.", "صورة الموافقة داخل طلبك، ثم التعميم بعد أن تحدد موعد سفرك."],
  ethiopia: ["تأشيرة إثيوبيا لكل مسافر، مع تذكرة طيران إن طلبتها.", "ملف التأشيرة داخل طلبك فور صدوره."],
  uganda: ["تأشيرة أوغندا لكل مسافر، مع تذكرة طيران إن طلبتها.", "ملف التأشيرة داخل طلبك فور صدوره."],
  "south-sudan": ["تأشيرة جنوب السودان لكل مسافر، مع تذكرة طيران إن طلبتها.", "ملف التأشيرة داخل طلبك فور صدوره."],
  family: ["تأشيرة زيارة عائلية للسعودية لكل زائر، بعد موعد البصمة.", "ملف التأشيرة داخل طلبك. الأصول المطلوبة تُسلَّم في الفرع قبل الموعد."],
  ferry: ["تذاكر العبّارة للمسافرين، ذهابًا بين سواكن وجدة أو عكسه.", "ملف التذكرة داخل طلبك فور صدوره."],
  flight: ["تذكرة طيران لكل مسافر بعد تأكيد الحجز والسداد.", "ملف التذكرة داخل طلبك فور إصدارها."],
};
const eightOf = (item) => EIGHT_SERVICES.find((service) => service.codes.includes(String(item?.code || "").toUpperCase())) || null;

function needsHtml(groups) {
  const all = [...groups.documents, ...groups.information];
  if (!all.length) return "تظهر البيانات المطلوبة في الطلب خطوة خطوة.";
  const required = all.filter((requirement) => requirement.required);
  const optional = all.filter((requirement) => !requirement.required);
  return `<ul class="need-list-plain">${required.map((requirement) => `<li>${esc(requirement.name)}</li>`).join("")}</ul>${optional.length ? `<p class="field-hint">إن وُجد: ${esc(optional.map((requirement) => requirement.name).join("، "))}.</p>` : ""}`;
}

export function feesText(item) {
  const price = startingPrice(item);
  if (!price) return "السعر بعد المراجعة. ترسل لك الوكالة السعر، ولا تدفع قبل موافقتك.";
  const amount = `<b><bdi>${esc(priceText(price))}</bdi></b>${sdgText(price) ? ` <bdi>(${esc(sdgText(price))})</bdi>` : sdgUnavailable(price) ? `<br><small>${esc(SDG_UNAVAILABLE_NOTICE)}</small>` : ""}`;
  return fixedPricing(item) ? `${amount}${item.priceUnit === "PER_TRAVELER" ? " لكل مسافر" : ""}. سعر ثابت.` : `يبدأ من ${amount}. ${esc(priceNote(item))}`;
}

export async function renderServiceInfoScreen({ bodyEl, setTitle, params }) {
  const { item } = params;
  const eight = eightOf(item);
  const [outcome, delivery] = OUTCOMES[eight?.key] || [item.description || item.name, "النتيجة داخل طلبك فور جاهزيتها."];
  setTitle?.(eight?.label || item.name);
  const photo = eight ? servicePhoto(eight.key) : "";
  const duration = durationOf(item);
  const fixed = Boolean(fixedPricing(item));
  bodyEl.innerHTML = `
    ${photo ? stepPhotoHtml(photo) : ""}
    <div class="nx-brief">
      <header class="nx-brief-head">
        ${photo ? "" : eight ? serviceArt(eight.key, 72) : `<span class="info-hero-icon">${icon(iconForService(item), { size: 34 })}</span>`}
        <h2>${esc(eight?.label || item.name)}</h2>
        ${item.description ? `<p>${esc(item.description)}</p>` : ""}
      </header>
      <dl class="nx-facts">
        <div><dt>الناتج</dt><dd>${esc(outcome)}</dd></div>
        <div><dt>المطلوب منك</dt><dd><div id="needsMount" role="status">جارٍ التحميل…</div></dd></div>
        <div><dt>الرسوم</dt><dd id="feesMount">${feesText(item)}</dd></div>
        <div><dt>المدة المتوقعة</dt><dd id="durationMount">${esc(duration || "يحددها الموظف بعد مراجعة طلبك.")}</dd></div>
        <div><dt>طريقة الاستلام</dt><dd>${esc(delivery)}</dd></div>
      </dl>
      <section class="nx-stack"><h3>كيف يسير الطلب؟</h3>
        <ol class="nx-seq flow-steps">${(fixed ? FIXED_REQUEST_STEPS : requestSteps(item)).map((step) => `<li><span><b>${esc(step.title)}.</b> ${esc(step.text)}</span></li>`).join("")}</ol></section>
      <div id="noticesMount"></div>
      <section class="nx-stack" aria-labelledby="briefTrust"><h3 id="briefTrust">نلتزم لك بالآتي</h3>
        <ul class="nx-trust">
          <li>${icon("wallet", { size: 20 })}لا دفع قبل ظهور المبلغ والحساب المعتمد.</li>
          <li>${icon("requests", { size: 20 })}رقم مرجعي ومتابعة لكل طلب، دون حساب.</li>
          <li>${icon("shield-check", { size: 20 })}لا نعلن اكتمال الخدمة قبل تأكيد الجهة المنفذة.</li>
        </ul></section>
      <button type="button" class="nx-quiet" id="briefHelpBtn"><span>لديك سؤال قبل أن تبدأ؟</span>${icon("chevron-start", { size: 18 })}</button>
    </div>
    <div class="nx-actions"><button class="primary" id="startRequestBtn">${esc(eight?.start || "ابدأ الطلب")}</button></div>`;
  setFlowMode(true);
  bodyEl.querySelector("#startRequestBtn").addEventListener("click", () => startRequest(item));
  bodyEl.querySelector("#briefHelpBtn").addEventListener("click", () => goToTab("help", "help", { title: "المساعدة" }));

  // The server's own form says what it needs now; other services have their checklist.
  const [form, checklist] = await Promise.all([
    item.applicationForm || ["SVC-FERRY", "SVC-FLIGHT"].includes(item.code) ? api(`/application-forms/${encodeURIComponent(item.id)}`).then((r) => r.data).catch(() => null) : null,
    fetchRequirements(item).catch(() => null),
  ]);
  showOptionFees(bodyEl, item);
  const mount = bodyEl.querySelector("#needsMount");
  if (!mount) return;
  const requirements = form?.requirements?.length ? form.requirements : checklist;
  const asked = form ? ["fullName", "passportNo", "birthDate", "nationality"].filter((key) => key === "fullName" || form.basics[key]).map((key) => ({ fullName: form.basics.arabicFourNames ? "الاسم الرباعي بالعربية" : "الاسم كما في الجواز", passportNo: "رقم الجواز", birthDate: "تاريخ الميلاد", nationality: "الجنسية" }[key])) : [];
  mount.innerHTML = requirements
    ? `${requirements.length || !asked.length ? needsHtml(groupRequirements(requirements)) : ""}${asked.length ? `<p class="field-hint">بيانات كل مسافر: ${esc(asked.join("، "))}.</p>` : ""}`
    : "تعذر تحميل قائمة المتطلبات الآن. ستظهر كاملة في نموذج الطلب.";
  if (form && !startingPrice(item)) showFormFees(bodyEl, item, form);
  if (form?.notices?.length) bodyEl.querySelector("#noticesMount").innerHTML = `<section class="nx-stack"><h3>قبل أن تبدأ</h3>${form.notices.map((notice) => `<p class="info-note">${esc(notice)}</p>`).join("")}</section>`;
}

// A server-described service: what the server answers for one traveler and the
// plain option. Fares and family prices depend on answers, so they are said later.
async function showFormFees(bodyEl, item, form) {
  const say = (html) => { const mount = bodyEl.querySelector("#feesMount"); if (mount) mount.innerHTML = html; };
  if (form.kind === "FERRY") return say("تظهر الأجرة مع كل درجة عند اختيار الرحلة، والإجمالي قبل الإرسال.");
  if (form.kind === "FLIGHT") return say("سعر مبدئي عند البحث. يؤكد الموظف السعر النهائي، ولا تدفع قبل موافقتك.");
  if (form.kind !== "COUNTRY_VISA") return say("حسب عمر كل زائر. يظهر الإجمالي قبل الإرسال إذا كان محددًا، وإلا يرسله الموظف بعد المراجعة.");
  const plain = Object.fromEntries(form.fields.filter((field) => field.scope !== "TRAVELER" && field.options?.length).map((field) => [field.key, field.options[0].value]));
  try {
    const { data } = await api(`/application-forms/${encodeURIComponent(item.id)}/check`, { method: "POST", body: JSON.stringify({ details: { case: plain, travelers: [{}] }, travelers: [{}] }) });
    if (data.price) say(`<b><bdi>${esc(`${Number(data.price.total).toLocaleString("en-US")} ${data.price.currency}`)}</bdi></b> لكل مسافر (تأشيرة فقط).`);
  } catch { /* «بعد المراجعة» stays */ }
}

// Umrah and Egypt are booked by option: each published option with its own price.
async function showOptionFees(bodyEl, item) {
  const mount = bodyEl.querySelector("#feesMount");
  const key = eightOf(item)?.key;
  if (!mount || !["umrah", "egypt"].includes(key)) return;
  try {
    const rows = key === "umrah"
      ? umrahKindOffers(await loadPackages()).map((offer) => [offer.label, offer.packageId ? offer.priceText : UMRAH_UNAVAILABLE, offer.sdgText])
      : egyptVariantOptions(await loadCatalog()).map((option) => [option.name, option.priceText, option.sdgText]);
    if (rows.length && mount.isConnected) mount.innerHTML = `<ul id="optionFees">${rows.map(([name, price, sdg]) => `<li>${esc(name)}: <b><bdi>${esc(price)}</bdi></b>${sdg ? ` <small><bdi>${esc(sdg)}</bdi></small>` : ""}</li>`).join("")}</ul>`;
  } catch { /* the options show their prices on the next screen */ }
}
