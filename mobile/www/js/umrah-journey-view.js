// «رحلتي إلى الحرمين» — the Umrah request screen. Renders the server's
// journey object (progress.umrah, built by backend umrah-journey.js) as is:
// no stage, status or action is inferred on the device, so the app, the
// website and the staff dashboard always agree.

const VISA_STATE = { ISSUED: "صدرت التأشيرة", IN_PROGRESS: "قيد الإجراءات", PENDING: "لم تبدأ بعد", DELAYED: "تأشيرة متأخرة", REJECTED: "تأشيرة مرفوضة" };
const SERVICE_STATE = { DELIVERED: "سُلّمت الخدمات", PREPARING: "قيد التجهيز", PENDING: "لم تبدأ بعد" };
const ACTOR = { CUSTOMER: "مطلوب منك", AGENCY: "الوكالة", NONE: "—" };
const STAGE_STATE = { done: "مكتملة", current: "الآن", upcoming: "لاحقًا", not_included: "غير مشمولة" };

// Each server action key opens the screen's real control for it. A button
// is only rendered when that control exists (see bindUmrahJourney).
export const UMRAH_ACTION_TARGETS = {
  COMPLETE_DOCUMENTS: { target: "#documentsBlock", mode: "show" },
  REVIEW_DATA: { target: "#documentsBlock", mode: "show" },
  PAY: { target: "#uploadReceiptBtn", mode: "open" },
  REUPLOAD_RECEIPT: { target: "#uploadReceiptBtn", mode: "open" },
  DOWNLOAD_VISAS: { target: "#umrahPilgrims", mode: "show" },
  VIEW_FILES: { target: "#umrahPilgrims", mode: "show" },
};

function formatDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("ar", { day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });
}

// Flight/sea packages: the trip the agency arranged (backend
// umrah-travel-plan.js). Absent for visa-only; null until staff add it.
const TRIP_ROWS = [
  ["carrier", "الناقل"], ["tripNumber", "رقم الرحلة", "ltr"], ["departureCity", "مدينة المغادرة"], ["departurePlace", "مكان المغادرة"],
  ["departureAt", "موعد المغادرة", "when"], ["returnAt", "موعد العودة", "when"], ["makkahHotel", "فندق مكة"], ["madinahHotel", "فندق المدينة"],
  ["transport", "النقل"], ["meetingPoint", "نقطة التجمع"], ["contactNumbers", "أرقام التواصل", "ltr"],
];

export function travelPlanHtml(plan, esc) {
  if (plan === undefined) return "";
  const body = !plan
    ? `<p>ستضيف الوكالة تفاصيل الرحلة (الناقل والفنادق ونقطة التجمع) هنا عند اعتمادها.</p>`
    : `<dl class="umrah-facts">${TRIP_ROWS.filter(([key]) => plan[key]).map(([key, label, kind]) => `<div><dt>${esc(label)}</dt><dd>${kind === "when" ? esc(formatDate(plan[key])) : kind === "ltr" ? `<bdi>${esc(plan[key])}</bdi>` : esc(plan[key])}</dd></div>`).join("")}</dl>${plan.instructions ? `<p class="umrah-trip-instructions">${esc(plan.instructions)}</p>` : ""}`;
  return `<div class="detail-block" id="umrahTravelPlan"><h4>تفاصيل الرحلة</h4>${body}</div>`;
}

const groupTime = (value) => {
  const date = value ? new Date(value) : null;
  return !date || Number.isNaN(date.getTime()) ? "تُحدد لاحقًا" : date.toLocaleString("ar-EG-u-nu-latn", { timeZone: "Africa/Khartoum", weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });
};

// The published program of the group (backend umrah-group-schedule.js), in
// order, with the last change of its dates.
export function groupProgramHtml(group, esc) {
  if (!group) return "";
  const change = group.lastChange;
  return `<div class="detail-block" id="umrahGroup"><h4>برنامج الفوج: ${esc(group.name)}</h4>
    ${change ? `<p class="status-note" id="umrahGroupChange" role="status"><b>${change.postponed ? "أُجّل موعد الفوج" : "تغيّرت مواعيد الفوج"}.</b> ${esc(change.reason)}. ${change.previousDepartureAt ? `الموعد السابق: ${esc(groupTime(change.previousDepartureAt))}. ` : ""}طلبك وباقتك كما هما.</p>` : ""}
    <dl class="umrah-facts"><div><dt>المغادرة</dt><dd>${esc(groupTime(group.departureAt))}</dd></div><div><dt>العودة</dt><dd>${esc(groupTime(group.returnAt))}</dd></div></dl>
    <ol class="umrah-program">${group.events.map((event) => `<li><time>${esc(groupTime(event.startsAt))}</time><b>${esc(event.title)}</b>${event.place ? `<span>${esc(event.place)}${/^https:\/\//.test(event.mapUrl || "") ? ` — <a href="${esc(event.mapUrl)}" target="_blank" rel="noopener">الموقع على الخريطة</a>` : ""}</span>` : ""}${event.notes ? `<span>${esc(event.notes)}</span>` : ""}</li>`).join("")}</ol>
    <p class="field-hint">المواعيد بتوقيت السودان.</p></div>`;
}

// Trips are booked in Saudi time: shown as YYYY-MM-DD HH:mm with the zone named.
function saudiTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${new Date(date.getTime() + 3 * 3_600_000).toISOString().slice(0, 16).replace("T", " ")} (السعودية)`;
}

// The visa number (once the visa is published) and the trip the agency
// confirmed (once that pilgrim's tickets are published): the server only
// sends them then, so nothing here guesses.
export function pilgrimFactsHtml(pilgrim, esc) {
  const parts = [];
  if (pilgrim.visaNumber) {
    parts.push(`<p class="umrah-visa-number">رقم التأشيرة: <bdi>${esc(pilgrim.visaNumber)}</bdi>${pilgrim.visaIssuedAt ? ` — صدرت <bdi>${esc(String(pilgrim.visaIssuedAt).slice(0, 10))}</bdi>` : ""}</p>`);
  }
  const t = pilgrim.travel;
  if (t && t.tripNumber && t.departureAt) {
    const route = t.from || t.to ? ` (${esc(t.from || "—")} ← ${esc(t.to || "—")})` : "";
    parts.push(`<p class="umrah-trip">الرحلة: <b>${esc(t.carrier || "")} <bdi>${esc(t.tripNumber)}</bdi></b>${route} — المغادرة <bdi>${esc(saudiTime(t.departureAt))}</bdi>${t.returnAt ? ` — العودة <bdi>${esc(saudiTime(t.returnAt))}</bdi>` : ""}${t.bookingRef ? ` — رقم الحجز <bdi>${esc(t.bookingRef)}</bdi>` : ""}</p>`);
  }
  return parts.join("");
}

function fileButtons(files, esc, icon) {
  return files.map((file) => `<button type="button" class="secondary deliverable-btn umrah-file-btn" data-id="${esc(file.id)}">${icon("download", { size: 16 })} ${esc(file.label || "تحميل")}</button>`).join("");
}

export function umrahJourneyHtml(journey, esc, icon, { detailsHtml = "" } = {}) {
  if (!journey) return "";
  const action = journey.primaryAction && UMRAH_ACTION_TARGETS[journey.primaryAction.key] ? journey.primaryAction : null;
  const now = journey.now || {};
  const files = journey.pilgrims.some((p) => p.visaFiles?.length || p.serviceFiles?.length);
  return `
    <section class="detail-block umrah-journey" id="umrahJourney" aria-labelledby="umrahJourneyTitle">
      <header class="umrah-head">
        <span class="umrah-icon" aria-hidden="true">${icon("umrah", { size: 22 })}</span>
        <div>
          <h3 id="umrahJourneyTitle">${esc(journey.title)}</h3>
          <p class="umrah-status" role="status">${esc(journey.status)}</p>
        </div>
      </header>

      ${/* What to do now, then the files; the offer of tickets never comes before them. */ ""}
      <div class="umrah-now${now.actionRequired ? " needs-action" : ""}" id="umrahNow">
        <h4>ماذا يحدث الآن؟</h4>
        ${now.stepLabel ? `<p class="umrah-now-step"><small>المرحلة الحالية</small><b>${esc(now.stepLabel)}</b></p>` : ""}
        <p class="umrah-now-message">${esc(now.actionRequired ? now.message : (now.noActionMessage || now.message || ""))}</p>
        <dl class="umrah-now-meta">
          <div><dt>المسؤول</dt><dd>${esc(ACTOR[now.actor] || "—")}</dd></div>
          <div><dt>هل يلزمك إجراء؟</dt><dd>${now.actionRequired ? "نعم" : "لا"}</dd></div>
          ${now.nextStepLabel ? `<div><dt>الخطوة التالية</dt><dd>${esc(now.nextStepLabel)}</dd></div>` : ""}
        </dl>
        ${action ? `<button type="button" class="primary umrah-action" id="umrahActionBtn" data-umrah-action="${esc(action.key)}" data-progress-target="${esc(UMRAH_ACTION_TARGETS[action.key].target)}" data-progress-mode="${esc(UMRAH_ACTION_TARGETS[action.key].mode)}">${esc(action.label)}</button>` : ""}
      </div>

      <div class="umrah-pilgrims" id="umrahPilgrims" tabindex="-1">
        <h4>المعتمرون${journey.servicesIncluded ? " والخدمات" : ""}</h4>
        <p class="umrah-count">${esc(journey.visaSummary || `صدرت ${journey.visasIssued} من ${journey.pilgrims.length} تأشيرات`)}${journey.servicesIncluded ? ` — سُلّمت خدمات ${esc(String(journey.servicesDelivered ?? 0))} من ${esc(String(journey.pilgrims.length))}` : ""}</p>
        <ul>
          ${journey.pilgrims.map((pilgrim) => `
            <li class="umrah-pilgrim">
              <div class="umrah-pilgrim-head">
                <b>${esc(pilgrim.name)}</b>
                <span class="umrah-badge umrah-badge-${esc(pilgrim.visa.toLowerCase())}">${icon("visa", { size: 14 })} ${esc(VISA_STATE[pilgrim.visa] || pilgrim.visa)}</span>
                ${pilgrim.services ? `<span class="umrah-badge umrah-badge-${esc(pilgrim.services.toLowerCase())}">${icon("package", { size: 14 })} ${esc(SERVICE_STATE[pilgrim.services] || pilgrim.services)}</span>` : ""}
              </div>
              ${pilgrim.visaNote ? `<p class="field-hint">${esc(pilgrim.visaNote)}</p>` : ""}
              ${pilgrimFactsHtml(pilgrim, esc)}
              ${pilgrim.visa === "DELAYED" || pilgrim.visa === "REJECTED" ? `<p class="umrah-visa-reason" role="status">${pilgrim.visaReason ? `${esc(pilgrim.visaReason)}. ` : ""}${pilgrim.visa === "DELAYED" && pilgrim.visaFollowUpAt ? `المتابعة القادمة: <bdi>${esc(String(pilgrim.visaFollowUpAt).slice(0, 10))}</bdi>. ` : ""}ستتواصل معك الوكالة بالقرار؛ لا يُغلق الطلب قبل ذلك.</p>` : ""}${pilgrim.visaFiles?.length || pilgrim.serviceFiles?.length ? `<div class="umrah-files">${fileButtons(pilgrim.visaFiles || [], esc, icon)}${fileButtons(pilgrim.serviceFiles || [], esc, icon)}</div>` : ""}
            </li>`).join("")}
        </ul>
        ${files ? "" : `<p class="umrah-files-empty">تظهر هنا التأشيرات ومستندات الخدمات فور نشرها.</p>`}
      </div>

      ${travelPlanHtml(journey.travelPlan, esc)}
      ${groupProgramHtml(journey.group, esc)}

      <ol class="umrah-stages" aria-label="مراحل رحلتك">
        ${journey.stages.map((stage) => `
          <li class="umrah-stage umrah-stage-${esc(stage.state)}"${stage.state === "current" ? ' aria-current="step"' : ""}>
            <span class="umrah-dot" aria-hidden="true">${stage.state === "done" ? icon("check", { size: 14 }) : ""}</span>
            <span class="umrah-stage-text"><b>${esc(stage.label)}</b>${stage.state === "current" && stage.status ? `<small>${esc(stage.status)}</small>` : stage.state === "not_included" ? `<small>غير مشمولة في باقتك</small>` : ""}<span class="sr-only"> — ${esc(STAGE_STATE[stage.state] || "")}</span></span>
          </li>`).join("")}
      </ol>

      <dl class="umrah-facts">
        <div><dt>رقم الطلب</dt><dd><bdi class="umrah-ref" id="umrahReference">${esc(journey.reference)}</bdi></dd></div>
        <div><dt>الباقة</dt><dd>${esc(journey.packageLabel)}</dd></div>
        <div><dt>عدد المعتمرين</dt><dd>${esc(String(journey.pilgrimCount))}</dd></div>
        ${journey.updatedAt ? `<div><dt>آخر تحديث</dt><dd>${esc(formatDate(journey.updatedAt))}</dd></div>` : ""}
      </dl>

      ${journey.ticketBooking?.available || journey.ticketBooking?.inquiryId ? `
        <div class="detail-block" id="umrahTicketBooking">
          <h4>محتاج تذكرة؟</h4>
          <p>خدمة اختيارية؛ يؤكد موظف الوكالة السعر والتوفر قبل الحجز. تأشيراتك متاحة للتنزيل في كل الأحوال.</p>
          ${journey.ticketBooking.inquiryId ? `<p role="status">أُرسل طلب الحجز إلى الوكالة. رقم الطلب: <bdi>${esc(journey.ticketBooking.inquiryId)}</bdi></p>` : `<button type="button" class="primary umrah-tickets-btn" id="umrahBookTicket">حجز تذكرة الآن</button>`}
        </div>` : ""}

      ${detailsHtml ? `<details class="journey-details"><summary>تفاصيل كل المراحل</summary>${detailsHtml}</details>` : ""}
    </section>`;
}

// Drops the action button when its control is not on the screen (e.g. the
// payment button is hidden for this state): never a button that cannot act.
export function bindUmrahJourney(root, runAction) {
  const button = root.querySelector("#umrahActionBtn");
  if (!button) return;
  if (!root.querySelector(button.dataset.progressTarget)) {
    button.remove();
    return;
  }
  button.addEventListener("click", (event) => runAction(root, event.currentTarget));
}
