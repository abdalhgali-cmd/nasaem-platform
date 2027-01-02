import { esc, errorState, skeletonList } from "../ui.js";
import { icon } from "../icons.js";
import { loadCatalog } from "../catalog.js";
import { go } from "../router.js";
import { withPublished } from "../service-finder.js";
import { ticketChoices } from "../ticket-options.js";

export async function renderTicketsScreen({ bodyEl, params = {} }) {
  bodyEl.innerHTML = skeletonList(2);
  try {
    const catalog = await loadCatalog({ fresh: true });
    if (!bodyEl.isConnected) return;
    const services = withPublished(catalog);
    const choices = ticketChoices(services, params.modes);
    bodyEl.innerHTML = `<section class="nx-stack"><h2 class="nx-gold-line">اختر وسيلة السفر</h2><div class="nx-stack">${choices.length ? "" : "<p>لا توجد وسيلة سفر متاحة الآن.</p>"}${choices.map((row) => `<button type="button" class="nx-row" data-ticket-mode="${row.mode}" ${row.item ? "" : "disabled"}><span class="nx-row-copy"><b>${icon(row.icon, { size: 24 })} ${esc(row.label)}</b><small>${row.item ? "متابعة الحجز" : "غير متاحة الآن"}</small></span>${icon("chevron-start", { size: 20 })}</button>`).join("")}</div></section>`;
    bodyEl.querySelectorAll("[data-ticket-mode]").forEach((button) => button.addEventListener("click", () => {
      const row = choices.find((choice) => choice.mode === button.dataset.ticketMode);
      if (row?.item) go(row.screen, { item: row.item }, { title: row.mode === "AIR" ? "حجز طيران" : "حجز بحري" });
    }));
  } catch (error) {
    if (bodyEl.isConnected) bodyEl.innerHTML = errorState(error.message, { onRetry: () => renderTicketsScreen({ bodyEl, params }) });
  }
}
