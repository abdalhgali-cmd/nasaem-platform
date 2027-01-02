// A server-described application (backend application-forms/): the pure parts
// of the form and of the submitted request's view, tested without a DOM.
const TODAY = () => new Date().toISOString().slice(0, 10);

export function fieldShown(field, values = {}) {
  return !field.showWhen || Object.entries(field.showWhen).every(([key, allowed]) => [].concat(allowed).includes(values[key] ?? ""));
}
/** The values after one changes: answers that depended on the old one are dropped. */
export function withValue(fields, values, key, value) {
  const next = { ...values, [key]: value };
  const drop = (changed) => { for (const f of fields) if (f.showWhen?.[changed] !== undefined && next[f.key]) { delete next[f.key]; drop(f.key); } };
  if (values[key] !== value) drop(key);
  return next;
}
/** What a passport reading may fill: only what is still empty, never the Arabic name. */
export function fillFromPassport(traveler, read, basics = {}) {
  if (!traveler.fullName.trim() && !basics.arabicFourNames && read.latinName) traveler.fullName = read.latinName;
  if (!traveler.passportNo.trim() && read.passportNo) traveler.passportNo = read.passportNo;
  if (!traveler.birthDate && read.birthDate) traveler.birthDate = read.birthDate;
  if (basics.nationality && !traveler.nationality.trim() && read.nationality) traveler.nationality = read.nationality;
  return traveler;
}

export const slotKeyOf = (slot) => `${slot.requirementId}::${slot.travelerIndex ?? ""}`;

// What is sent: a later traveler's shared fields only when their trip differs.
export function detailsOf(form, values) {
  const own = form.fields.filter((f) => f.scope === "TRAVELER");
  return {
    case: values.case,
    travelers: values.travelers.map((t, index) => Object.fromEntries(own.filter((f) => index === 0 || !f.shared || t.own).map((f) => [f.key, t.values[f.key] ?? ""]))),
  };
}

// Files move down with their travelers when one is removed.
export function filesWithoutTraveler(files, index) {
  const next = new Map();
  for (const [key, file] of files) {
    const [requirementId, position] = key.split("::");
    if (position === "") { next.set(key, file); continue; }
    const at = Number(position);
    if (at !== index) next.set(`${requirementId}::${at > index ? at - 1 : at}`, file);
  }
  return next;
}

export const amountText = (value, currency) => `${Number(value).toLocaleString("en-US")} ${currency}`;

export function fieldHtml(field, name, value, esc) {
  const label = `${esc(field.label)}${field.required ? " *" : " <small>(اختياري)</small>"}`;
  const hint = field.hint ? `<span class="field-hint">${esc(field.hint)}</span>` : "";
  const options = field.type === "YES_NO" ? [{ value: "true", label: "نعم" }, { value: "false", label: "لا" }] : field.options || [];
  if (field.type === "SELECT" || field.type === "YES_NO") {
    if (options.length <= 4) {
      return `<fieldset class="choice-group" data-field="${esc(field.key)}"><legend>${label}</legend>${options.map((o) => `<label class="choice-row"><input type="radio" name="${esc(name)}" value="${esc(o.value)}" ${value === o.value ? "checked" : ""}> <span>${esc(o.label)}</span></label>`).join("")}${hint}</fieldset>`;
    }
    return `<label class="field" data-field="${esc(field.key)}"><span>${label}</span><select name="${esc(name)}"><option value="">اختر</option>${options.map((o) => `<option value="${esc(o.value)}" ${value === o.value ? "selected" : ""}>${esc(o.label)}</option>`).join("")}</select>${hint}</label>`;
  }
  const type = field.type === "DATE" ? "date" : field.type === "NUMBER" ? "number" : "text";
  const list = field.suggestions ? `<datalist id="${esc(name)}-list">${field.suggestions.map((s) => `<option value="${esc(s)}"></option>`).join("")}</datalist>` : "";
  return `<label class="field" data-field="${esc(field.key)}"><span>${label}</span><input name="${esc(name)}" type="${type}" ${field.minToday ? `min="${TODAY()}"` : ""} ${field.maxLength ? `maxlength="${field.maxLength}"` : ""} ${list ? `list="${esc(name)}-list"` : ""} value="${esc(value ?? "")}">${list}${hint}</label>`;
}

export function summaryHtml(check, confirmed, esc) {
  if (!check) return '<p class="field-hint" role="status">جارٍ التحقق من البيانات…</p>';
  const { price, target, warnings = [], extras = [], summary = [] } = check;
  return `
    ${summary.map((row) => `<div class="review-row"><span>${esc(row.label)}</span><b>${esc(row.value)}</b></div>`).join("")}
    ${warnings.map((w) => `<p class="info-note application-warning" role="status">${esc(w)}</p>`).join("")}
    ${target?.completesAt ? `<p class="field-hint">الموعد المستهدف للإنجاز إذا أُكد السداد اليوم: <bdi>${esc(target.completesAt.slice(0, 10))}</bdi> (غير مضمون).</p>` : ""}
    ${price ? `
      ${price.lines.map((line) => `<div class="review-row"><span>${esc(line.label)} × ${esc(line.quantity)}</span><b><bdi>${esc(amountText(line.total, price.currency))}</bdi></b></div>`).join("")}
      <div class="review-row"><span>الإجمالي</span><b id="applicationTotal"><bdi>${esc(amountText(price.total, price.currency))}</bdi></b></div>
      ${price.amountSdg ? `<p class="field-hint">يعادل <bdi>${esc(amountText(price.amountSdg, "SDG"))}</bdi> بسعر الصرف الحالي.</p>` : ""}
      <label class="confirm-check"><input type="checkbox" id="confirmApplicationTotal" ${confirmed ? "checked" : ""}> <span>أؤكد الإجمالي وعملته.</span></label>`
    : `<p id="applicationQuote"><b>${check.priceUnavailable ? "تعذّر تحديث السعر الآن؛ الإرسال متوقف مؤقتًا." : "السعر بعد المراجعة: ترسل لك الوكالة السعر، ولا دفع قبل موافقتك."}</b></p>
      ${extras.map((extra) => `<p class="field-hint">${esc(extra.label)}: <bdi>${esc(amountText(extra.amount, extra.currency))}</bdi></p>`).join("")}`}`;
}

const rowsHtml = (rows, esc) => (rows || []).map((row) => `<div class="review-row"><span>${esc(row.label)}</span><b><bdi>${esc(row.value)}</bdi></b></div>`).join("");

/** The submitted request (backend applicationView). */
export function applicationHtml(application, esc, { closed = false } = {}) {
  if (!application) return "";
  const { target, tickets = [] } = application;
  const issued = application.travelers.some((t) => t.visa.issued);
  const offered = tickets.filter((t) => t.state === "OFFERED");
  return `
    <div class="detail-block review" id="applicationBlock">
      <h4>تفاصيل الطلب</h4>
      ${rowsHtml(application.rows, esc)}
      ${application.ferry ? ferryTripHtml(application.ferry, esc) : ""}
      ${target && !closed ? `<p class="field-hint">${target.dueAt ? `الموعد المستهدف للإنجاز: <bdi>${esc(target.dueAt.slice(0, 10))}</bdi>` : `المدة المستهدفة ${esc(target.hours)} ساعة عمل بعد تأكيد السداد`} (غير مضمون).</p>` : ""}
      ${application.travelers.map((t) => `
        <div class="info-note" data-application-traveler="${esc(t.id)}">
          <b>${esc(t.name)}</b> — <span class="${t.visa.issued ? "egypt-status-done" : ""}">${esc(t.visa.label)}</span>
          ${t.visa.reason ? `<p>${esc(t.visa.reason)}${t.visa.followUpAt ? ` — المتابعة <bdi>${esc(String(t.visa.followUpAt).slice(0, 10))}</bdi>` : ""}</p>` : ""}
          ${rowsHtml(t.rows, esc)}
        </div>`).join("")}
      ${application.changes.slice(0, 3).map((c) => `<p class="info-note" data-change-status="${esc(c.status)}"><b>${esc(c.label)}</b>${c.requested?.entryDate ? ` إلى <bdi>${esc(c.requested.entryDate)}</bdi>` : ""}: ${esc(c.statusText)}${c.status === "REJECTED" && c.reviewNote ? ` — ${esc(c.reviewNote)}` : ""}${c.canCancel ? ` <button type="button" class="link-btn" data-cancel-change="${esc(c.id)}">إلغاء</button>` : ""}</p>`).join("")}
      ${closed ? "" : (application.availableChanges || []).filter((c) => c.kind === "APPLICATION_TRAVEL_DATE").map((c) => `<button type="button" class="secondary" id="applicationDateBtn">${esc(c.label)}</button>`).join("")}
      ${application.familyVisit ? familyVisitHtml(application.familyVisit, esc, { closed, issued, canChange: !closed && (application.availableChanges || []).some((c) => c.kind === "BIOMETRIC_APPOINTMENT") }) : ""}
      ${offered.length ? "<p><b>صدرت التأشيرة. هل تريد حجز التذكرة معنا؟ (اختياري)</b></p>" : ""}
      ${tickets.map((t) => (t.state === "OFFERED" ? `<button type="button" class="primary" data-application-ticket="${esc(t.mode)}">${esc(t.label)}: أرسلوا لي السعر</button>` : `<p class="field-hint">${esc(t.label)}: ${t.state === "READY" ? "جاهزة في الطلب المرتبط." : "الطلب لدى الوكالة، وسيصلك السعر."}</p>`)).join("")}
    </div>`;
}

/** The booked sailing as it stands now (backend ferries/ferry-booking.js). */
export function ferryTripHtml(trip, esc) {
  const times = [trip.arriveBy && `الحضور ${trip.arriveBy}`, trip.departureTime && `الإبحار ${trip.departureTime}`, trip.arrivalTime && `الوصول ${trip.arrivalTime}`, trip.operator && `شركة ${trip.operator}`].filter(Boolean).join(" · ");
  return `
    <div class="info-note" id="ferryTrip" data-status="${esc(trip.status)}">
      <b>${esc(trip.vessel)} — ${esc(trip.classLabel)}</b>: ${esc(trip.statusText)}
      <p>من ${esc(trip.origin)} إلى ${esc(trip.destination)} — <bdi>${esc(trip.date)}</bdi></p>
      <p class="field-hint">${esc(times)}</p>
      ${trip.notes ? `<p class="field-hint">${esc(trip.notes)}</p>` : ""}
      <p>${trip.supplierBooked ? "✓ أكدت شركة النقل الحجز" : "لم يتأكد الحجز لدى شركة النقل بعد."}</p>
    </div>
    ${trip.messages.map((m) => `<div class="info-note application-warning" data-sailing-message="${esc(m.id)}"><b>${esc(m.title)}</b> <bdi>${esc(String(m.at).slice(0, 10))}</bdi><p>${esc(m.body)}</p></div>`).join("")}`;
}

const legText = (leg, booked) => `${leg.from} ← ${leg.to} · ${leg.date}${leg.offer ? ` · ${leg.offer.airline}${leg.offer.flightNumber ? ` ${leg.offer.flightNumber}` : ""}${leg.offer.departTime ? ` · ${leg.offer.departTime}` : " · الوقت يُؤكَّد مع الحجز"}` : booked ? " · حجزتها الوكالة" : " · تقترح الوكالة الرحلة"}`;
/** "1 يوم و 02:03:04", or null once the deadline has passed. */
export function timeLeft(deadline, now = Date.now()) {
  const left = new Date(deadline).getTime() - now;
  if (!(left > 0)) return null;
  const two = (n) => String(n).padStart(2, "0");
  return `${left >= 86_400_000 ? `${Math.floor(left / 86_400_000)} يوم و ` : ""}${two(Math.floor(left / 3_600_000) % 24)}:${two(Math.floor(left / 60_000) % 60)}:${two(Math.floor(left / 1000) % 60)}`;
}
/** The preliminary reservation of a flight request (backend flight-reservations/). */
export function flightReservationHtml(flight, esc, now = Date.now()) {
  if (!flight) return "";
  const money = (p) => esc(amountText(p.total, p.currency));
  const counting = ["AWAITING_PAYMENT", "RESERVED"].includes(flight.state) && flight.deadline;
  return `
    <div class="detail-block review" id="flightReservation" data-state="${esc(flight.state)}">
      <h4>${esc(flight.stateText)}</h4>
      ${flight.legs.map((leg) => `<p>${esc(legText(leg, Boolean(flight.pnr)))}</p>`).join("")}
      ${flight.pnr ? `<div class="review-row"><span>مرجع الحجز (PNR)${flight.state === "TICKETED" ? "" : " — ليس تذكرة بعد"}</span><b><bdi>${esc(flight.pnr)}</bdi></b></div>` : ""}
      ${flight.previousPrice && flight.price ? `<p class="info-note application-warning" id="flightPriceChange">تغيّر السعر عند الحجز: كان <bdi>${money(flight.previousPrice)}</bdi> وأصبح <bdi>${money(flight.price)}</bdi>. وافق عليه أولًا ليُفتح الدفع.</p>`
        : flight.price ? `<div class="review-row"><span>السعر المؤكد</span><b><bdi>${money(flight.price)}</bdi></b></div>`
          : flight.indicative ? `<div class="review-row"><span>السعر المبدئي (يُؤكَّد قبل الدفع)</span><b><bdi>${money(flight.indicative)}</bdi></b></div>` : ""}
      ${counting ? `<p class="info-note" id="flightCountdown" data-deadline="${esc(flight.deadline)}">تنتهي مهلة الدفع بعد <bdi>${esc(timeLeft(flight.deadline, now) || "00:00:00")}</bdi></p>` : ""}
      ${flight.paymentLock ? `<p class="field-hint">${esc(flight.paymentLock)}</p>` : ""}
      ${flight.tickets.map((t) => `<div class="review-row"><span>تذكرة ${esc(t.travelers.join("، "))}</span><b><bdi>${esc(t.number)}</bdi></b></div>`).join("")}
      ${flight.canRevalidate ? '<button type="button" class="primary" id="flightRevalidateBtn">أعد التحقق من السعر والمقاعد</button>' : ""}
      ${flight.canReselect ? '<button type="button" class="secondary" id="flightReselectBtn">اختيار رحلة بديلة</button>' : ""}
    </div>`;
}
/** Other flights for a reservation that lapsed or has no seats. */
export function flightAlternativesHtml(legs, esc) {
  return `
    <form id="flightAlternativesForm" class="form detail-block">
      <h4>اختيار رحلة بديلة</h4>
      ${legs.map((leg, i) => `<label class="field"><span>${esc(leg.from)} ← ${esc(leg.to)}</span><select name="leg${i}"><option value="">تقترح الوكالة (${esc(leg.date)})</option>${leg.offers.map((o) => `<option value="${esc(`${o.date}#${o.id}`)}">${esc(`${o.date} · ${o.airline} ${o.flightNumber || ""}${o.departTime ? ` · ${o.departTime}` : ""}${o.prices.adult ? ` · ${amountText(o.prices.adult, o.currency)}` : ""}`)}</option>`).join("")}${leg.alternatives.map((d) => `<option value="${esc(`${d.date}#`)}">${esc(`${d.date} · من ${amountText(d.from, d.currency)}`)}</option>`).join("")}</select></label>`).join("")}
      <button type="submit" class="primary">اطلب حجز هذه الرحلة</button>
    </form>`;
}

/** Changing or cancelling a paid ticket (backend ticket-cases/). */
export function ticketCasesHtml(data, esc) {
  const extras = data?.extras || [];
  if (!data || (!data.canAsk && !data.cases.length && !extras.length)) return "";
  const line = (label, value, currency) => `<div class="review-row"><span>${esc(label)}</span><b><bdi>${esc(value)} ${esc(currency)}</bdi></b></div>`;
  const quote = (c) => {
    const q = c.quote;
    const refund = c.kind === "CANCEL" || Number(q.refundable) > 0;
    return `${c.kind === "CANCEL" && q.base ? line("المدفوع عن هذه التذاكر", q.base, q.currency) : ""}${q.lines.map((l) => line(l.label, `${c.kind === "CANCEL" ? "- " : ""}${l.amount}`, q.currency)).join("")}${refund ? line("المبلغ المسترد", q.refundable, q.currency) : line("المطلوب سداده", q.total, q.currency)}<p class="field-hint">الشروط: ${esc(q.conditions)}</p>`;
  };
  const answer = (c) => `
    <form class="form" data-case-answer="${esc(c.id)}">
      ${Number(c.quote.refundable) > 0 ? `<p><b>الحساب الذي نحوّل إليه</b></p>
      <label class="field"><span>اسم صاحب الحساب *</span><input name="beneficiary" required minlength="3" maxlength="120"></label>
      <label class="field"><span>البنك *</span><input name="bankName" required minlength="2" maxlength="120"></label>
      <label class="field"><span>رقم الحساب أو الآيبان *</span><input name="accountNumber" dir="ltr" required minlength="6" maxlength="40" autocomplete="off"></label>
      <p class="field-hint">تظهر بيانات الحساب للمالية فقط.</p>` : ""}
      <label class="confirm-check"><input type="checkbox" name="agree" required> <span>أوافق على المبالغ والشروط أعلاه.</span></label>
      <button type="submit" class="primary">${c.extra ? "موافق على السعر والشروط" : c.kind === "CANCEL" ? "تأكيد الإلغاء" : "تأكيد التعديل"}</button>
      <button type="button" class="secondary" data-case-decline="${esc(c.id)}">لا أوافق</button>
    </form>`;
  return `
    <div class="detail-block review" id="ticketCases">
      <h4>بعد الحجز: التعديل والخدمات</h4>
      ${data.cases.slice(0, 8).map((c) => `
        <div class="info-note" data-ticket-case="${esc(c.id)}" data-status="${esc(c.status)}">
          <b>${esc(c.label)}</b>: ${esc(c.statusText)}
          ${c.requested ? `<p>${esc(c.requested)}</p>` : ""}${c.kind === "CANCEL" ? `<p class="field-hint">${esc(c.travelers.join("، "))}</p>` : ""}${c.note ? `<p>${esc(c.note)}</p>` : ""}
          ${c.quote ? quote(c) : ""}
          ${c.status === "QUOTED" ? answer(c) : ""}
          ${c.status === "ACCEPTED" && c.payment ? "<p><b>أكمل سداد الرسوم من الطلب المرتبط في طلباتي.</b></p>" : ""}
          ${c.canWithdraw ? `<button type="button" class="link-btn" data-case-withdraw="${esc(c.id)}">سحب الطلب</button>` : ""}
        </div>`).join("")}
      ${data.canAsk ? '<button type="button" class="secondary" data-case-ask="MODIFY">طلب تعديل</button><button type="button" class="secondary" data-case-ask="CANCEL">طلب إلغاء</button>' : ""}
      ${extras.length ? `<div class="nx-links nx-extras" id="afterBooking">${extras.map((extra) => `<button type="button" class="secondary" data-case-ask="${esc(extra.kind)}">${esc(extra.label)}</button>`).join("")}</div>` : ""}
    </div>`;
}

/** The request form for a change (`sailings` for a ferry) or a cancellation. */
export function ticketCaseFormHtml(kind, data, sailings, esc) {
  const extra = (data.extras || []).find((row) => row.kind === kind);
  if (extra) return extraFormHtml(extra, data, esc);
  const change = kind === "MODIFY";
  const terms = change ? data.terms?.change : data.terms?.cancel;
  const choices = change ? (sailings || []).flatMap((s) => s.classes.map((c) => ({ value: `${s.id}|${c.key}`, label: `${s.directionLabel} — ${s.date} — ${s.vessel}${s.departureTime ? ` — ${s.departureTime}` : ""} — ${c.label}` }))) : [];
  return `
    <form id="ticketCaseForm" class="form detail-block">
      <h4>${change ? "طلب تعديل التذكرة" : "طلب إلغاء التذكرة"}</h4>
      ${terms ? `<p class="info-note application-warning">الشروط: ${esc(terms)}</p>` : ""}
      ${choices.length ? `<label class="field"><span>الرحلة الجديدة</span><select name="sailing"><option value="">اختر</option>${choices.map((c) => `<option value="${esc(c.value)}">${esc(c.label)}</option>`).join("")}</select></label>` : ""}
      ${data.travelers.length > 1 ? (change && data.wholeRequest ? '<p class="field-hint">يشمل التعديل كل ركاب الطلب.</p>' : `<fieldset><legend>لمن؟</legend>${data.travelers.map((t) => `<label class="confirm-check"><input type="checkbox" name="traveler" value="${esc(t.id)}" checked> <span>${esc(t.name)}</span></label>`).join("")}</fieldset>`) : ""}
      <label class="field"><span>${change ? "التعديل المطلوب أو ملاحظة" : "السبب (اختياري)"}</span><input name="note" maxlength="300"></label>
      <p class="field-hint">تعرض عليك الوكالة المبالغ والشروط أولًا، ولا يُنفَّذ شيء قبل موافقتك.</p>
      <button type="submit" class="primary">إرسال الطلب</button>
    </form>`;
}

/** A service after booking, drawn from what the server describes (after-booking.js). */
function extraFormHtml(extra, data, esc) {
  const input = (f) => (f.type === "SELECT" ? `<select name="x.${esc(f.key)}" ${f.required ? "required" : ""}><option value="">اختر</option>${f.options.map((o) => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join("")}</select>`
    : `<input name="x.${esc(f.key)}" type="${f.type === "NUMBER" ? "number" : "text"}" ${f.min ? `min="${f.min}"` : ""} ${f.max ? `max="${f.max}"` : ""} ${f.maxLength ? `maxlength="${f.maxLength}"` : ""} ${f.required ? "required" : ""}>`);
  return `
    <form id="ticketCaseForm" class="form detail-block" data-extra="${esc(extra.kind)}">
      <h4>${esc(extra.label)}</h4><p class="field-hint">${esc(extra.hint)}</p>
      ${extra.terms ? `<p class="info-note application-warning">الشروط: ${esc(extra.terms)}</p>` : ""}
      ${extra.fee ? `<p>الرسوم المعتادة: <b><bdi>${esc(extra.fee)} ${esc(extra.currency)}</bdi></b>. يؤكدها الموظف قبل موافقتك.</p>` : ""}
      ${extra.fields.map((f) => `<label class="field"><span>${esc(f.label)}${f.required ? " *" : " (اختياري)"}</span>${input(f)}</label>`).join("")}
      ${data.travelers.length > 1 ? `<fieldset><legend>لمن؟</legend>${data.travelers.map((t) => `<label class="confirm-check"><input type="checkbox" name="traveler" value="${esc(t.id)}" checked> <span>${esc(t.name)}</span></label>`).join("")}</fieldset>` : ""}
      <p class="field-hint">تعرض عليك الوكالة السعر والشروط أولًا، ولا يُنفَّذ شيء قبل موافقتك.</p>
      <button type="submit" class="primary">إرسال الطلب</button>
    </form>`;
}

const feeText = (fee) => `${fee.perPerson} ${fee.currency} × ${fee.people} = ${fee.total} ${fee.currency}`;

/** The family visit's own part (backend family-visit-view.js). */
export function familyVisitHtml(visit, esc, { closed = false, issued = false, canChange = false } = {}) {
  const a = visit.appointment;
  const doc = (d) => `
    <div class="info-note" data-supporting="${esc(d.id)}" data-state="${esc(d.state)}">
      <b>${esc(d.label)}${d.traveler ? ` — ${esc(d.traveler)}` : ""}</b>: ${esc(d.stateLabel)}
      <p class="field-hint">${esc(d.reason)}. ${esc(d.hint)}</p>
      ${d.attestations.length && d.state !== "WAIVED" ? `<p class="field-hint">التوثيق: ${d.attestations.map((x) => `${esc(x.authority)}${x.done ? " ✓" : ""}`).join("، ")}${d.originalRequired ? " · الأصل مطلوب" : ""}</p>` : ""}
      ${d.note ? `<p>${esc(d.note)}</p>` : ""}
      ${d.canUpload ? `<label class="chip-btn slot-pick"><span>${d.state === "MISSING" ? "رفع صورة المستند" : "رفع صورة بديلة"}</span><input type="file" class="sr-only" accept="image/*,.pdf" data-supporting-upload="${esc(d.id)}" aria-label="رفع ${esc(d.label)}"></label>` : ""}
      ${d.assistance.map((h) => (h.request
        ? `<p class="field-hint">${h.type === "OBTAIN" ? "طلبت استخراجه" : "طلبت توثيقه"}: ${h.request.paymentStatus === "CONFIRMED" ? "تأكد السداد والعمل جارٍ." : h.request.paymentStatus === "NOT_REQUIRED" ? "ستصلك الوكالة بالسعر." : "أكمل السداد من الطلب المرتبط في طلباتي."}</p>`
        : `<button type="button" class="link-btn" data-assistance="${esc(d.id)}" data-type="${esc(h.type)}" data-total="${esc(h.price?.total || "")}" data-currency="${esc(h.price?.currency || "")}">${esc(h.label)}${h.price ? ` (<bdi>${esc(h.price.total)} ${esc(h.price.currency)}</bdi>)` : ""}</button>`)).join(" ")}
    </div>`;
  return `
    ${visit.documents.length ? `<h4>مستندات إثبات القرابة</h4><p class="field-hint">الصورة للمراجعة الأولية. ما يلزم أصله يُسلَّم في الفرع قبل موعد البصمة.</p>${visit.documents.map(doc).join("")}` : ""}
    <div id="biometricBlock" data-status="${esc(a?.status || "NONE")}">
      <h4>موعد البصمة</h4>
      ${a ? `<p><b>${esc(a.label)}</b> — ${esc(a.center)}، ${a.time ? `<bdi>${esc(a.time)}</bdi>` : `التاريخ المفضل <bdi>${esc(a.preferredDate)}</bdi>`}</p>` : visit.canRequest ? "" : '<p class="field-hint">يُطلب الموعد بعد تأكيد السداد.</p>'}
      ${a?.status === "CONFIRMED" ? `<p class="field-hint">احضر إلى فرع الوكالة قبل الموعد بـ${esc(visit.arriveBeforeHours)} ساعة لاستلام الأوراق.</p>` : ""}
      ${a?.status === "PROPOSED" ? '<button type="button" class="primary" data-proposal="yes">أوافق على هذا الموعد</button><button type="button" class="secondary" data-proposal="no">لا يناسبني</button>' : ""}
      ${visit.noShowFee && !visit.canRequest ? (visit.noShowFee.request
        ? '<p class="info-note">أكمل سداد رسوم عدم الحضور من الطلب المرتبط، ثم اطلب موعدًا جديدًا.</p>'
        : `<label class="confirm-check"><input type="checkbox" id="noShowAgree"> <span>لطلب موعد جديد أوافق على رسوم عدم الحضور: <bdi>${esc(feeText(visit.noShowFee))}</bdi>.</span></label><button type="button" class="primary" id="noShowBtn" disabled>الموافقة والانتقال للسداد</button>`) : ""}
      ${visit.canRequest ? '<button type="button" class="primary" id="biometricRequestBtn">طلب موعد البصمة</button>' : ""}
      ${canChange ? '<button type="button" class="secondary" id="biometricChangeBtn">تغيير موعد البصمة</button>' : ""}
    </div>
    ${visit.embassyReceipts.length ? `<h4>إيصالات رسوم السفارة</h4>${visit.embassyReceipts.map((r) => `<button type="button" class="secondary deliverable-btn" data-id="${esc(r.id)}">${esc(r.label)}</button>`).join("")}` : ""}
    ${issued && !(closed && visit.yellowCard) ? `<h4>هل لدى المسافرين كرت الحمى الصفراء؟</h4>${visit.yellowCard === "HAVE" ? "<p>نعم، لديهم الكرت.</p>" : visit.yellowCard === "NONE" ? "<p>أبلغنا الموظف وسيتواصل معك.</p>" : '<button type="button" class="secondary" data-yellow-card="yes">لدي الكرت</button><button type="button" class="secondary" data-yellow-card="no">ليس لدي</button>'}` : ""}`;
}

/** The form for a preferred (or changed) biometric date. */
export function biometricFormHtml(visit, esc, { change = false, tomorrow }) {
  const fee = change ? visit.changeFee : null;
  return `
    <form id="biometricForm" class="form detail-block">
      <h4>${change ? "تغيير موعد البصمة" : "طلب موعد البصمة"}</h4>
      <label class="field"><span>المركز *</span><select name="centerId" required>${visit.centers.map((c) => `<option value="${esc(c.id)}" ${c.id === visit.preferredCenter ? "selected" : ""}>${esc(c.name)} — ${esc(c.city)}</option>`).join("")}</select></label>
      <label class="field"><span>التاريخ المفضل *</span><input name="preferredDate" type="date" min="${esc(tomorrow)}" required></label>
      ${visit.centers[0]?.suggested.length ? `<p class="field-hint">نقترح: ${visit.centers[0].suggested.map((d) => `<button type="button" class="chip-btn" data-suggested="${esc(d)}"><bdi>${esc(d)}</bdi></button>`).join(" ")}</p>` : ""}
      ${fee ? `<label class="confirm-check"><input type="checkbox" name="agree" required> <span>أوافق على رسوم التغيير: <bdi>${esc(feeText(fee))}</bdi>.</span></label>` : `<p class="field-hint">${change ? "يراجع موظف طلبك أولًا. لا رسوم قبل موافقتك." : "تحجز الوكالة الموعد، ولا يُعد مؤكدًا قبل إشعارك."}</p>`}
      <button type="submit" class="primary">إرسال الطلب</button>
    </form>`;
}
