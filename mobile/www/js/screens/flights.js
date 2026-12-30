import { api } from "../api.js";
import { esc, money, toast, setLoading, emptyState, errorState } from "../ui.js";
import { icon } from "../icons.js";
import { setBackInterceptor } from "../router.js";
import { renderApplicationForm } from "./application-form.js";
import { attachAirportPicker } from "../airports.js";
import { arrange, durationText, flightView, freshText, listTools, nextDay, stopsText } from "../flight-list.js";

// Flights: the customer describes the trip (direction, cities, dates,
// travelers), sees what the agency's inventory and provider offer, and sends a
// BOOKING REQUEST. Choosing a flight is a preference, not a ticket: the agency
// confirms availability and the price, and nothing here issues a ticket.

const TRIP_TYPES = { ONE_WAY: "ذهاب فقط", ROUND_TRIP: "ذهاب وعودة" };

export async function renderFlightsScreen({ bodyEl, params }) {
  const { item } = params;
  const today = new Date().toISOString().slice(0, 10);
  let tripType = "ONE_WAY";
  bodyEl.innerHTML = `
    <p class="nx-step-hint" id="flightIntro">الأسعار الظاهرة مبدئية. يؤكد الموظف التوفر والسعر قبل الدفع، ولا تصدر تذكرة تلقائيًا.</p>
    <form id="flightSearchForm" class="form" novalidate>
      <div class="segmented" id="tripTypeSwitch" role="group" aria-label="اتجاه الرحلة">
        ${Object.entries(TRIP_TYPES).map(([key, label]) => `<button type="button" class="segmented-btn ${key === tripType ? "active" : ""}" data-trip="${key}">${label}</button>`).join("")}
      </div>
      <div class="field-row">
        <label class="field"><span>من (مدينة أو رمز مطار) *</span><input name="from" list="fromList" autocomplete="off" placeholder="الخرطوم أو KRT" dir="auto"><datalist id="fromList"></datalist></label>
        <label class="field"><span>إلى (مدينة أو رمز مطار) *</span><input name="to" list="toList" autocomplete="off" placeholder="جدة أو JED" dir="auto"><datalist id="toList"></datalist></label>
      </div>
      <div class="field-row">
        <label class="field"><span>تاريخ الذهاب *</span><input name="date" type="date" min="${today}"></label>
        <label class="field" id="returnField" hidden><span>تاريخ العودة *</span><input name="returnDate" type="date" min="${today}"></label>
      </div>
      <label class="field"><span>عدد المسافرين</span><input name="travelers" type="number" min="1" max="9" value="1"></label>
      <p class="step-errors" id="flightErrors" role="alert" hidden></p>
      <button type="submit" class="primary" id="flightSearchBtn">بحث عن الرحلات</button>
    </form>
    <div id="flightResults"></div>
  `;

  const form = bodyEl.querySelector("#flightSearchForm");
  const resultsEl = bodyEl.querySelector("#flightResults");
  const errorsEl = bodyEl.querySelector("#flightErrors");
  const fromPicker = attachAirportPicker(form.elements.from, bodyEl.querySelector("#fromList"));
  const toPicker = attachAirportPicker(form.elements.to, bodyEl.querySelector("#toList"));

  bodyEl.querySelector("#tripTypeSwitch").addEventListener("click", (event) => {
    const button = event.target.closest("[data-trip]");
    if (!button) return;
    tripType = button.dataset.trip;
    bodyEl.querySelectorAll("#tripTypeSwitch .segmented-btn").forEach((b) => b.classList.toggle("active", b === button));
    bodyEl.querySelector("#returnField").hidden = tripType !== "ROUND_TRIP";
  });

  function showErrors(messages) {
    errorsEl.hidden = !messages.length;
    errorsEl.innerHTML = messages.map((message) => `<span>${esc(message)}</span>`).join("");
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    const from = fromPicker.code();
    const to = toPicker.code();
    const problems = [];
    if (!from) problems.push("اختر مدينة أو مطار المغادرة من القائمة، أو اكتب رمز المطار (3 أحرف).");
    if (!to) problems.push("اختر مدينة أو مطار الوصول من القائمة، أو اكتب رمز المطار (3 أحرف).");
    if (from && to && from === to) problems.push("مدينة المغادرة والوصول متطابقتان.");
    if (!data.date) problems.push("اختر تاريخ الذهاب.");
    if (tripType === "ROUND_TRIP") {
      if (!data.returnDate) problems.push("اختر تاريخ العودة.");
      else if (data.date && data.returnDate < data.date) problems.push("تاريخ العودة قبل تاريخ الذهاب.");
    }
    showErrors(problems);
    if (problems.length) return;

    const search = { tripType, from, to, date: data.date, returnDate: tripType === "ROUND_TRIP" ? data.returnDate : "", travelers: Math.max(1, Number(data.travelers) || 1) };
    const submitBtn = bodyEl.querySelector("#flightSearchBtn");
    setLoading(submitBtn, true, "جارٍ البحث…");
    resultsEl.innerHTML = `<div class="loading-block">${icon("clock", { size: 24 })}<p>جارٍ البحث عن الرحلات المتاحة…</p></div>`;
    try {
      const query = new URLSearchParams({ tripType, from, to, date: search.date, travelers: String(search.travelers) });
      if (search.returnDate) query.set("returnDate", search.returnDate);
      const res = await api(`/flights/search?${query.toString()}`);
      // The stored fares the airline monitors read, and the nearest days with flights.
      const stored = await Promise.all((res.legs || []).map((_, index) => api(`/flights/booking/offers?${new URLSearchParams(index ? { from: to, to: from, date: search.returnDate } : { from, to, date: search.date })}`).then((r) => r.data).catch(() => null)));
      setLoading(submitBtn, false);
      renderResults(res, search, stored);
    } catch (error) {
      setLoading(submitBtn, false);
      resultsEl.innerHTML = errorState(error.message);
      toast(error.message, { tone: "error" });
    }
  });

  function renderResults(res, search, stored = []) {
    const legs = (res.legs || []).map((leg, index) => ({
      index,
      title: index === 0 ? `رحلات الذهاب: ${search.from} ← ${search.to}` : `رحلات العودة: ${search.to} ← ${search.from}`,
      // Only flights the agency published itself. External provider results
      // («trip») stay hidden while the airline integration is postponed: the
      // app never shows availability or fares the agency has not verified.
      flights: [...(leg.manual || []), ...(stored[index]?.offers || []).filter((o) => o.source === "MONITOR").map((o) => ({ ...o, offerId: o.id }))],
      near: stored[index]?.alternatives || [],
    })).map((leg) => ({ ...leg, views: leg.flights.map(flightView), show: {} }));
    const chosen = new Map();

    const noResults = legs.every((leg) => !leg.flights.length);
    resultsEl.innerHTML = `
      ${noResults ? emptyState({ icon: "flight", title: "لا توجد رحلة مطابقة حالياً", hint: "يمكنك إرسال طلب حجز بهذه التفاصيل وسيتحقق فريقنا من البدائل المتاحة." }) : legs.map((leg) => `
        <section class="flight-leg" data-leg="${leg.index}">
          <h3>${esc(leg.title)}</h3>
          ${leg.flights.length ? `${toolsHtml(leg)}<div class="flight-list" data-list="${leg.index}">${cardsHtml(leg, chosen)}</div><p class="field-hint">كل وقت بتوقيت مطاره.</p>` : `<p class="field-hint">لا توجد رحلات لهذا الاتجاه في التاريخ المحدد.</p>`}
        </section>`).join("")}
      ${legs.some((leg) => leg.near.length) ? `<div class="detail-block" id="nearDays"><b>أقرب الأيام المتاحة</b>${legs.filter((leg) => leg.near.length).map((leg) => `<p>${legs.length > 1 ? `${leg.index ? "العودة" : "الذهاب"}: ` : ""}${leg.near.map((d) => `<button type="button" class="chip-btn" data-near="${esc(d.date)}" data-leg="${leg.index}"><bdi>${esc(d.date)}</bdi> · من ${money(d.from, d.currency)}</button>`).join(" ")}</p>`).join("")}</div>` : ""}
      <div class="flight-actions">
        ${noResults ? "" : `<button class="primary" id="continueWithSelection" disabled>متابعة بطلب الحجز</button>`}
        <button class="${noResults ? "primary" : "link-btn"}" id="requestWithoutSelection">${noResults ? "إرسال طلب حجز بهذه التفاصيل" : "أرسل طلبًا دون اختيار رحلة محددة"}</button>
      </div>`;

    resultsEl.querySelectorAll(".flight-tools").forEach((tools) => tools.addEventListener("change", () => {
      const leg = legs[Number(tools.dataset.tools)];
      const field = (name) => tools.querySelector(`[name="${name}"]`);
      leg.show = { sort: field("sort")?.value, airline: field("airline")?.value || "", part: field("part")?.value || "", direct: Boolean(field("direct")?.checked), baggage: Boolean(field("baggage")?.checked) };
      resultsEl.querySelector(`[data-list="${leg.index}"]`).innerHTML = cardsHtml(leg, chosen);
    }));
    resultsEl.querySelectorAll("[data-near]").forEach((button) => button.addEventListener("click", () => {
      form.elements[button.dataset.leg === "1" ? "returnDate" : "date"].value = button.dataset.near;
      form.requestSubmit();
    }));
    const continueBtn = resultsEl.querySelector("#continueWithSelection");
    const refreshContinue = () => {
      if (continueBtn) continueBtn.disabled = !legs.filter((leg) => leg.flights.length).every((leg) => chosen.has(leg.index));
    };
    resultsEl.querySelectorAll(".flight-list").forEach((list) => list.addEventListener("click", (event) => {
      const button = event.target.closest(".pick-flight-btn");
      if (!button) return;
      const leg = legs[Number(list.dataset.list)];
      chosen.set(leg.index, leg.flights[Number(button.dataset.index)]);
      list.innerHTML = cardsHtml(leg, chosen);
      list.querySelector(".pick-flight-btn.is-picked")?.focus({ preventScroll: true });
      refreshContinue();
    }));
    continueBtn?.addEventListener("click", () => openIntake(bodyEl, item, { search, chosen }));
    resultsEl.querySelector("#requestWithoutSelection").addEventListener("click", () => openIntake(bodyEl, item, { search, chosen: new Map() }));
  }
}

// Orders and filters: only those the returned flights can answer.
function toolsHtml(leg) {
  const tools = listTools(leg.views);
  if (leg.flights.length < 2) return "";
  const select = (name, label, rows, all) => (rows.length > (all ? 0 : 1) ? `<label class="field"><span>${label}</span><select name="${name}">${all ? `<option value="">${all}</option>` : ""}${rows.map(([key, text]) => `<option value="${esc(key)}">${esc(text)}</option>`).join("")}</select></label>` : "");
  const box = (name, label, shown) => (shown ? `<label class="nx-check"><input type="checkbox" name="${name}"><span>${label}</span></label>` : "");
  const html = select("sort", "الترتيب", tools.sorts) + select("airline", "الشركة", tools.airlines.map((name) => [name, name]), "كل الشركات") + select("part", "وقت الإقلاع", tools.parts, "أي وقت") + box("direct", "المباشرة فقط", tools.direct) + box("baggage", "الأمتعة مذكورة", tools.baggage);
  return html ? `<div class="flight-tools" data-tools="${leg.index}" role="group" aria-label="ترتيب الرحلات وتصفيتها">${html}</div>` : "";
}
function cardsHtml(leg, chosen) {
  const order = arrange(leg.views, leg.show);
  if (!order.length) return '<p class="info-note" role="status">لا رحلة بهذه التصفية. غيّرها لترى البقية.</p>';
  return order.map((index) => flightCard(leg.views[index], leg.index, index, chosen.get(leg.index) === leg.flights[index])).join("");
}
const dayName = (date) => (/^\d{4}-\d{2}-\d{2}$/.test(date) ? new Intl.DateTimeFormat("ar-SD", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`)) : date);
function flightCard(view, legIndex, index, picked) {
  const middle = [durationText(view.minutes), stopsText(view.stops)].filter(Boolean);
  const facts = [view.connection && `مدة التوقف ${durationText(view.connection)}`, view.cabin && `الدرجة: ${view.cabin}`, view.baggage && `الأمتعة: ${view.baggage}`, view.conditions && `الشروط: ${view.conditions}`].filter(Boolean);
  return `
    <article class="travel-card flight-card ${picked ? "selected" : ""}">
      <header><strong>${esc(view.airline || "رحلة")}</strong>${view.flightNumber ? `<bdi>${esc(view.flightNumber)}</bdi>` : ""}</header>
      <p class="flight-day">${esc(dayName(view.date))}</p>
      <div class="flight-line">
        <span><b><bdi>${esc(view.departTime || "—")}</bdi></b><small>${esc(view.from)}</small></span>
        <span class="flight-path"><small>${middle.map(esc).join(" · ")}</small><i aria-hidden="true"></i></span>
        <span><b><bdi>${esc(view.arriveTime || "—")}</bdi>${nextDay(view) ? `<sup aria-label="يصل في يوم لاحق">${nextDay(view)}</sup>` : ""}</b><small>${esc(view.to)}</small></span>
      </div>
      ${view.departTime && view.arriveTime ? "" : `<p class="flight-fact">${view.departTime ? "وقت الوصول" : "الوقت"} يُؤكَّد مع الحجز.</p>`}
      ${facts.map((fact) => `<p class="flight-fact">${esc(fact)}</p>`).join("")}
      <footer><span class="flight-price">${view.price ? `<b>${money(view.price, "SDG")}</b><small>للبالغ، سعر مبدئي${freshText(view.updatedAt) ? ` · ${freshText(view.updatedAt)}` : ""}</small>` : "<small>السعر بعد مراجعة الموظف</small>"}</span>
      <button type="button" class="secondary pick-flight-btn ${picked ? "is-picked" : ""}" data-leg="${legIndex}" data-index="${index}" aria-pressed="${picked}">${picked ? "تم الاختيار" : "اختيار"}</button></footer>
    </article>`;
}

// The trip goes to the server's own form (application-forms/): it checks the
// passengers, and the agency reserves before any payment.
function openIntake(bodyEl, item, { search, chosen }) {
  // The passengers' steps take the screen; «رجوع» from the first one brings
  // the search and its results back as they were.
  bodyEl.querySelector("#flightIntakeMount")?.remove();
  const mount = document.createElement("div");
  mount.id = "flightIntakeMount";
  const searchParts = [...bodyEl.children];
  searchParts.forEach((part) => { part.hidden = true; });
  bodyEl.appendChild(mount);
  const onExit = () => { setBackInterceptor(null); mount.remove(); searchParts.forEach((part) => { part.hidden = false; }); };
  const leg = (index, from, to, date) => { const flight = chosen.get(index); return { from, to, date, offerId: flight ? flight.offerId || `inv:${flight.id}` : null }; };
  const legs = [leg(0, search.from, search.to, search.date), ...(search.tripType === "ROUND_TRIP" ? [leg(1, search.to, search.from, search.returnDate)] : [])];
  // The traveller count was given in the search: the form starts with it.
  renderApplicationForm({ bodyEl: mount, item, service: true, initialCase: { legs: JSON.stringify(legs) }, travelers: search.travelers, onExit });
}
