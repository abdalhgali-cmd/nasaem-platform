// «التأشيرات والموافقات»: the five services behind the home card, each with
// what it is and its own page. Prices and documents stay on that page.
import { esc, emptyState } from "../ui.js";
import { icon } from "../icons.js";
import { serviceArt } from "../service-art.js";
import { HOME_GROUPS, withPublished } from "../service-finder.js";
import { photoHtml } from "../photos.js";
import { loadCatalog } from "../catalog.js";
import { openServiceItem } from "./services.js";

const LINES = {
  egypt: "للدخول جوًا أو عبر المعبر البري",
  ethiopia: "تأشيرة فقط، أو مع التذكرة",
  uganda: "تأشيرة فقط، أو مع التذكرة",
  "south-sudan": "تأشيرة فقط، أو مع التذكرة",
  family: "لزيارة أهلك المقيمين في السعودية",
};

export async function renderVisaServicesScreen({ bodyEl }) {
  const keys = HOME_GROUPS.find((group) => group.key === "visas").services;
  let services = [];
  const draw = () => {
    bodyEl.innerHTML = `
      ${photoHtml("card-visas", { eager: true }) ? `<div class="nx-page-photo">${photoHtml("card-visas", { eager: true })}</div>` : ""}
      <p class="nx-step-hint">اختر الوجهة. تعرف المطلوب والرسوم قبل أن تبدأ.</p>
      <ul class="nx-rows" id="visaServices">${services.map((service) => `
        <li><button type="button" class="nx-row" data-service="${esc(service.key)}" ${service.item ? "" : "disabled"}>
          <span class="nx-row-photo">${photoHtml(`place-${service.key}`, { sizes: "96px" }) || serviceArt(service.key, 48)}</span>
          <span class="nx-row-copy"><b>${esc(service.label)}</b><small>${service.item ? esc(LINES[service.key]) : "غير متاحة الآن"}</small></span>
          ${icon("chevron-start", { size: 20 })}
        </button></li>`).join("")}</ul>`;
  };
  try {
    const catalog = await loadCatalog();
    services = withPublished(catalog).filter((service) => keys.includes(service.key));
  } catch {
    if (bodyEl.isConnected) {
      bodyEl.innerHTML = `${emptyState({ icon: "wifi-off", title: "تعذّر تحميل الخدمات", hint: "تحقق من الاتصال ثم أعد المحاولة." })}<button type="button" class="primary" id="visaServicesRetry">إعادة المحاولة</button>`;
      bodyEl.querySelector("#visaServicesRetry").addEventListener("click", () => renderVisaServicesScreen({ bodyEl }));
    }
    return;
  }
  if (!bodyEl.isConnected) return;
  draw();
  bodyEl.querySelector("#visaServices").addEventListener("click", (event) => {
    const button = event.target.closest("[data-service]");
    const item = services.find((service) => service.key === button?.dataset.service)?.item;
    if (item) openServiceItem(item);
  });
}
