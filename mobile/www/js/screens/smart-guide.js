import { loadCatalog } from "../catalog.js";
import { loadAgency, whatsappLink } from "../agency.js";
import { esc } from "../ui.js";
import { icon } from "../icons.js";
import { goToTab } from "../router.js";
import { openServiceItem } from "./services.js";
import { serviceArt } from "../service-art.js";
import { FINDER_PLACES, FINDER_PURPOSES, finderResult, withPublished } from "../service-finder.js";

// «محتاج مساعدة في الاختيار؟»: where to, then only when needed why. It names a
// service, says why and lets the customer change it. Not a chat: nothing typed,
// nothing sent; prices and documents stay on the service's own page.
export async function renderSmartGuideScreen({ bodyEl }) {
  let place = "";
  let purpose = "";
  let published = null;
  let failed = false;
  const catalogLoad = loadCatalog().then((catalog) => { published = withPublished(catalog); }).catch(() => { failed = true; });

  const row = (attribute, key, label, selected) => `<button type="button" class="nx-choice" ${attribute}="${esc(key)}" aria-pressed="${selected}"><span>${esc(label)}</span></button>`;
  const other = (service) => `<button type="button" class="nx-result" data-open="${esc(service.key)}">${serviceArt(service.key, 40)}<span><b>${esc(service.label)}</b></span>${icon("chevron-start", { size: 18 })}</button>`;

  function draw(focus = "") {
    const result = place ? finderResult(place, purpose) : null;
    const item = result && published?.find((service) => service.key === result.service.key)?.item;
    bodyEl.innerHTML = `
      <div class="nx-help">
        <section class="nx-stack" aria-labelledby="guidePlace"><h2 class="nx-step-title" id="guidePlace" tabindex="-1">إلى أين تسافر؟</h2>
          <div class="nx-choices nx-two" id="smartGuideChoices">${FINDER_PLACES.map((option) => row("data-guide", option.key, option.label, option.key === place)).join("")}</div></section>
        ${FINDER_PURPOSES[place] ? `
          <section class="nx-stack" aria-labelledby="guideWhy"><h2 class="nx-step-title" id="guideWhy" tabindex="-1">ما الذي تحتاجه؟</h2>
            <div class="nx-choices">${FINDER_PURPOSES[place].map((option) => row("data-purpose", option.key, option.label, option.key === purpose)).join("")}</div></section>` : ""}
        ${result ? `
          <section class="nx-stack" id="guideResult" aria-labelledby="guideTitle">
            <div class="nx-review nx-total">
              ${serviceArt(result.service.key, 56)}
              <h2 class="nx-step-title" id="guideTitle" tabindex="-1">${esc(result.service.label)}</h2>
              <p class="nx-step-hint">${esc(result.why)}</p>
              ${item || !published ? `<button type="button" class="primary" data-open="${esc(result.service.key)}">اعرف المطلوب والرسوم</button>` : '<p class="info-note" id="smartGuideMessage">هذه الخدمة غير متاحة للطلب الآن. اسأل موظفنا.</p>'}
            </div>
            ${result.others.length ? `<h3>أو ربما تقصد</h3>${result.others.map(other).join("")}` : ""}
          </section>` : ""}
        <button type="button" class="nx-quiet" id="guideTrack"><span>أرسلت طلبًا من قبل؟ تتبّعه</span>${icon("chevron-start", { size: 18 })}</button>
        <a class="nx-quiet" id="smartGuideHelp" target="_blank" rel="noopener" href="#"><span>اسأل موظفًا على واتساب</span>${icon("chevron-start", { size: 18 })}</a>
      </div>`;
    loadAgency().then((agency) => { const link = bodyEl.querySelector("#smartGuideHelp"); if (link) link.href = whatsappLink(agency.whatsapp, "السلام عليكم، أحتاج مساعدة في اختيار الخدمة"); });
    if (focus) { const title = bodyEl.querySelector(focus); title?.focus({ preventScroll: true }); title?.scrollIntoView({ block: "start", behavior: "smooth" }); }
  }

  const onClick = async (event) => {
    const hit = (name) => event.target.closest?.(`[data-${name}]`)?.dataset[name];
    if (event.target.closest?.("#guideTrack")) { goToTab("requests", "requests", { title: "طلباتي" }); return; }
    if (hit("guide")) { place = hit("guide"); purpose = ""; draw(FINDER_PURPOSES[place] ? "#guideWhy" : "#guideTitle"); return; }
    if (hit("purpose")) { purpose = hit("purpose"); draw("#guideTitle"); return; }
    const key = hit("open");
    if (!key) return;
    await catalogLoad;
    const item = published?.find((service) => service.key === key)?.item;
    if (item) openServiceItem(item);
    else bodyEl.querySelector("#guideResult")?.insertAdjacentHTML("beforeend", `<p class="info-note" role="alert">${failed ? "تعذّر تحميل الخدمات. تحقق من الاتصال وأعد المحاولة." : "هذه الخدمة غير متاحة للطلب الآن. اسأل موظفنا."}</p>`);
  };
  bodyEl.addEventListener("click", onClick);
  draw();
}
