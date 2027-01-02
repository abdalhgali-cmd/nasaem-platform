import { esc } from "../ui.js";
import { icon } from "../icons.js";
import { go } from "../router.js";
import { AGENCY, loadAgency, telLink, whatsappLink } from "../agency.js";
import { LEGAL_DOCS } from "../legal-content.js";

// «المساعدة»: a person first, then the answers people look for most. The
// contact details are the agency's own (agency.js and its settings).
const contact = (agency) => `
  <li><button type="button" id="helpChatBtn">${icon("chat", { size: 24 })}<span>محادثة داخل التطبيق<small>اكتب أو أرسل صوتًا أو ملفًا، وتبقى المحادثة محفوظة</small></span>${icon("chevron-start", { size: 18 })}</button></li>
  <li><a id="helpWhatsapp" href="${esc(whatsappLink(agency.whatsapp, "السلام عليكم، أحتاج مساعدة"))}" target="_blank" rel="noopener">${icon("phone", { size: 24 })}<span>واتساب<small>محادثة منفصلة عن محادثة التطبيق · <bdi dir="ltr">+${esc(agency.whatsapp)}</bdi></small></span>${icon("chevron-start", { size: 18 })}</a></li>
  <li><a id="helpCall" href="${esc(telLink(agency.phone))}">${icon("phone", { size: 24 })}<span>اتصال<small><bdi dir="ltr">${esc(agency.phone)}</bdi></small></span>${icon("chevron-start", { size: 18 })}</a></li>`;
const STEPS = ["اختر الخدمة واقرأ المطلوب والرسوم.", "أدخل بيانات المسافرين وارفع المستندات خطوة خطوة.", "تدفع للحساب الظاهر في طلبك فقط، ثم ترفع إشعار التحويل.", "يراجع المحاسب التحويل، وينفّذ الموظف الطلب.", "تستلم ملفاتك داخل الطلب فور صدورها."];

export async function renderHelpScreen({ bodyEl }) {
  bodyEl.innerHTML = `
    <div class="nx-help">
      <section class="nx-stack" aria-labelledby="helpTalk"><h3 id="helpTalk">تحدّث مع موظف</h3><ul class="nx-list" id="helpContacts">${contact(AGENCY)}</ul></section>
      <section class="nx-stack" aria-labelledby="helpHow"><h3 id="helpHow">كيف يسير الطلب؟</h3><ol class="nx-seq">${STEPS.map((step) => `<li>${esc(step)}</li>`).join("")}</ol></section>
      <section class="nx-stack" aria-labelledby="helpBranch"><h3 id="helpBranch">زيارة الفرع</h3>
        <ul class="nx-list"><li><a id="helpMap" target="_blank" rel="noopener" href="#">${icon("map-pin", { size: 24 })}<span>فرع ${esc(AGENCY.city)}<small id="helpAddress">${esc(AGENCY.address)}</small></span>${icon("chevron-start", { size: 18 })}</a></li></ul></section>
      <section class="nx-stack" aria-labelledby="helpMore"><h3 id="helpMore">معلومات</h3>
        <ul class="nx-list">
          <li><button type="button" id="helpAbout">${icon("info", { size: 24 })}<span>من نحن</span>${icon("chevron-start", { size: 18 })}</button></li>
          ${Object.entries(LEGAL_DOCS).map(([id, doc]) => `<li><button type="button" data-legal="${esc(id)}">${icon("document", { size: 24 })}<span>${esc(doc.title)}</span>${icon("chevron-start", { size: 18 })}</button></li>`).join("")}
        </ul></section>
    </div>`;
  const wire = () => bodyEl.querySelector("#helpChatBtn").addEventListener("click", () => go("support", {}, { title: "المحادثات", tab: "help" }));
  wire();
  bodyEl.querySelector("#helpAbout").addEventListener("click", () => go("about", {}, { title: "من نحن", tab: "help" }));
  bodyEl.querySelectorAll("[data-legal]").forEach((button) => button.addEventListener("click", () => go("legal", { doc: button.dataset.legal }, { title: LEGAL_DOCS[button.dataset.legal].title, tab: "help" })));
  const showMap = (agency) => { bodyEl.querySelector("#helpMap").href = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${agency.name || AGENCY.name} ${agency.address}`)}`; };
  showMap(AGENCY);
  const agency = await loadAgency();
  if (!bodyEl.isConnected) return;
  bodyEl.querySelector("#helpContacts").innerHTML = contact(agency);
  bodyEl.querySelector("#helpAddress").textContent = agency.address;
  wire();
  showMap(agency);
}
