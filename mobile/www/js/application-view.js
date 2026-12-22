// A server-described application (backend application-forms/): the pure parts
// of the form and of the submitted request's view, tested without a DOM.
const TODAY = () => new Date().toISOString().slice(0, 10);

export function fieldShown(field, values = {}) {
  return !field.showWhen || Object.entries(field.showWhen).every(([key, allowed]) => [].concat(allowed).includes(values[key] ?? ""));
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
  const { price, target, warnings = [], extras = [] } = check;
  return `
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
  const { target, flight } = application;
  return `
    <div class="detail-block review" id="applicationBlock">
      <h4>تفاصيل الطلب</h4>
      ${rowsHtml(application.rows, esc)}
      ${target && !closed ? `<p class="field-hint">${target.dueAt ? `الموعد المستهدف للإنجاز: <bdi>${esc(target.dueAt.slice(0, 10))}</bdi>` : `المدة المستهدفة ${esc(target.hours)} ساعة عمل بعد تأكيد السداد`} (غير مضمون).</p>` : ""}
      ${application.travelers.map((t) => `
        <div class="info-note" data-application-traveler="${esc(t.id)}">
          <b>${esc(t.name)}</b> — <span class="${t.visa.issued ? "egypt-status-done" : ""}">${esc(t.visa.label)}</span>
          ${t.visa.reason ? `<p>${esc(t.visa.reason)}${t.visa.followUpAt ? ` — المتابعة <bdi>${esc(String(t.visa.followUpAt).slice(0, 10))}</bdi>` : ""}</p>` : ""}
          ${rowsHtml(t.rows, esc)}
        </div>`).join("")}
      ${application.changes.slice(0, 3).map((c) => `<p class="info-note" data-change-status="${esc(c.status)}"><b>${esc(c.label)}</b>${c.requested?.entryDate ? ` إلى <bdi>${esc(c.requested.entryDate)}</bdi>` : ""}: ${esc(c.statusText)}${c.status === "REJECTED" && c.reviewNote ? ` — ${esc(c.reviewNote)}` : ""}${c.canCancel ? ` <button type="button" class="link-btn" data-cancel-change="${esc(c.id)}">إلغاء</button>` : ""}</p>`).join("")}
      ${closed ? "" : (application.availableChanges || []).filter((c) => c.kind === "APPLICATION_TRAVEL_DATE").map((c) => `<button type="button" class="secondary" id="applicationDateBtn">${esc(c.label)}</button>`).join("")}
      ${flight?.state === "OFFERED" ? `<p><b>صدرت التأشيرة. هل تريد حجز تذكرة الطيران معنا؟</b></p><button type="button" class="primary" id="applicationFlightBtn">نعم، أرسلوا لي السعر</button>`
        : flight?.state === "REQUESTED" ? '<p class="field-hint">طلب تذكرة الطيران لدى الوكالة، وسيصلك السعر.</p>' : flight?.state === "READY" ? '<p class="field-hint">تذكرتك جاهزة في طلب التذكرة المرتبط.</p>' : ""}
    </div>`;
}
