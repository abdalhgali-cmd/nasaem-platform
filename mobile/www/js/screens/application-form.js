import { api, ApiError, apiUpload } from "../api.js";
import { esc, errorState, setLoading, toast } from "../ui.js";
import { icon } from "../icons.js";
import { getCustomer, isAccountUnlocked } from "../auth.js";
import { newSubmissionKey, showSubmitted, submitFailureMessage, submitRequestForm } from "../submission.js";
import { draftKey, parseDraft, serializeDraft, travelerLabel, validateContact, validateFile } from "../intake-core.js";
import { detailsOf, fieldHtml, fieldShown, fillFromPassport, filesWithoutTraveler, slotKeyOf, summaryHtml, withValue } from "../application-view.js";

/** Puts the kept draft into the form's values; true when there was one. */
export function restoreDraft(storageKey, values, { initialCase, travelers, newTraveler }) {
  let draft = null;
  try { draft = parseDraft(localStorage.getItem(storageKey)); } catch { /* storage blocked */ }
  if (!draft?.values?.travelers?.length) return false;
  const chosen = Object.keys(initialCase).length > 0;
  const people = draft.values.travelers.map((t) => ({ ...newTraveler(), ...t }));
  if (chosen) { people.length = Math.min(people.length, Math.max(1, travelers)); while (people.length < travelers) people.push(newTraveler()); }
  Object.assign(values, { name: draft.values.name || values.name, phone: draft.values.phone || values.phone, email: draft.values.email || values.email, case: { ...draft.values.case, ...initialCase }, travelers: people });
  return true;
}

// The app's side of a server-described application (application-view.js).
// Every change is checked by the server; the submission is checked again.
// `service`: the item is a service (ferry), not a visa type.
export async function renderApplicationForm({ bodyEl, item, service = false, initialCase = {}, travelers = 1 }) {
  bodyEl.innerHTML = `<div class="loading-block">${icon("clock", { size: 28 })}<p>جارٍ تحميل النموذج…</p></div>`;
  let form;
  try {
    form = (await api(`/application-forms/${encodeURIComponent(item.id)}`)).data;
  } catch (error) {
    bodyEl.innerHTML = errorState(error.message, { onRetry: () => renderApplicationForm({ bodyEl, item, service, initialCase, travelers }), title: "تعذر تحميل نموذج الطلب" });
    return;
  }
  const customer = isAccountUnlocked() ? getCustomer() : null;
  const newTraveler = (fullName = "") => ({ fullName, passportNo: "", birthDate: "", nationality: "", own: false, values: {} });
  const values = { case: { ...initialCase }, travelers: Array.from({ length: Math.max(1, travelers) }, (_, i) => newTraveler(i ? "" : customer?.fullName || "")), name: customer?.fullName || "", phone: customer?.phone || "", email: customer?.email || "" };
  // What was typed before the app closed or the connection dropped (never the
  // files). A chosen flight and its number of travelers win over the draft.
  const storageKey = `${draftKey({ ...item, isVisaType: !service })}:form`;
  const restored = restoreDraft(storageKey, values, { initialCase, travelers, newTraveler });
  let saveTimer = null;
  const store = (action) => { try { action(localStorage); } catch { /* the form works without a draft */ } };
  const saveDraft = () => {
    clearTimeout(saveTimer);
    const typed = { ...values, travelers: values.travelers.map(({ note, reading, ...t }) => t) };
    saveTimer = setTimeout(() => store((s) => s.setItem(storageKey, serializeDraft(typed))), 400);
  };
  const dropDraft = () => { clearTimeout(saveTimer); store((s) => s.removeItem(storageKey)); };
  const travelerFields = form.fields.filter((f) => f.scope === "TRAVELER");
  const requirements = new Map(form.requirements.map((r) => [r.id, r]));
  const submissionKey = newSubmissionKey();
  let files = new Map();
  let check = null;
  let confirmedFor = "";
  let generation = 0;
  let timer = null;
  let submitting = false;

  const priceKey = () => (check?.price ? `${check.price.total} ${check.price.currency}` : "");
  const people = () => values.travelers.map(({ fullName, passportNo, birthDate, nationality }) => ({ fullName, passportNo, birthDate, ...(form.basics.nationality ? { nationality } : {}) }));

  function slotHtml(slot) {
    const requirement = requirements.get(slot.requirementId);
    if (!requirement) return "";
    const key = slotKeyOf(slot);
    const file = files.get(key);
    return `
      <div class="slot ${file ? "slot-ok" : ""}">
        <div class="slot-main"><b>${esc(requirement.name)}${slot.required ? ' <i class="req-star">*</i>' : " <small>(اختياري)</small>"}</b>
          <span class="slot-file">${esc(file ? file.name : slot.hint || requirement.description || "صورة واضحة أو PDF")}</span></div>
        <div class="slot-actions"><label class="chip-btn slot-pick">${icon("upload", { size: 16 })}<span>${file ? "تغيير" : "رفع"}</span>
          <input type="file" class="sr-only" accept="${esc(requirement.allowedMimeTypes?.join(",") || "image/*,.pdf")}" data-slot="${esc(key)}" aria-label="${esc(requirement.name)}"></label></div>
      </div>`;
  }

  function travelerHtml(traveler, index) {
    const context = { ...values.case, ...traveler.values };
    const visible = travelerFields.filter((f) => fieldShown(f, context) && (index === 0 || !f.shared || traveler.own));
    return `
      <fieldset class="traveler-card" data-traveler="${index}">
        <legend>المسافر ${index + 1}</legend>
        ${values.travelers.length > 1 ? `<button type="button" class="link-btn traveler-remove" data-remove="${index}">إزالة</button>` : ""}
        ${form.basics.passportNo || !form.basics.arabicFourNames ? `<label class="chip-btn passport-read">${icon("camera", { size: 16 })}<span>املأ البيانات من صورة الجواز</span><input type="file" class="sr-only" accept="image/jpeg,image/png,image/webp" data-passport="${index}"></label><p class="field-hint" data-passport-note="${index}" role="status">${esc(traveler.note || "")}</p>` : ""}
        <label class="field"><span>${form.basics.arabicFourNames ? "الاسم الرباعي بالعربية *" : "الاسم كما في الجواز *"}</span><input name="t${index}.fullName" value="${esc(traveler.fullName)}" autocomplete="off"></label>
        ${form.basics.passportNo ? `<label class="field"><span>رقم الجواز *</span><input name="t${index}.passportNo" dir="ltr" value="${esc(traveler.passportNo)}" autocomplete="off"></label>` : ""}
        ${form.basics.birthDate ? `<label class="field"><span>تاريخ الميلاد *</span><input name="t${index}.birthDate" type="date" value="${esc(traveler.birthDate)}"></label>` : ""}
        ${form.basics.nationality ? `<label class="field"><span>الجنسية *</span><input name="t${index}.nationality" value="${esc(traveler.nationality)}" autocomplete="off"></label>` : ""}
        ${index > 0 && travelerFields.some((f) => f.shared) ? `<label class="confirm-check"><input type="checkbox" name="t${index}.own" ${traveler.own ? "checked" : ""}> <span>رحلته تختلف عن المسافر الأول</span></label>` : ""}
        ${visible.map((f) => fieldHtml(f, `t${index}.v.${f.key}`, traveler.values[f.key], esc)).join("")}
        ${(check?.documents || []).filter((s) => s.travelerIndex === index).map(slotHtml).join("")}
      </fieldset>`;
  }

  function draw() {
    const focused = document.activeElement?.getAttribute?.("name");
    const caseSlots = (check?.documents || []).filter((s) => s.travelerIndex === null);
    bodyEl.innerHTML = `
      <form id="applicationForm" class="form" novalidate>
        ${restored ? `<p class="draft-note" id="draftNote">${icon("info", { size: 15 })} استعدنا ما كتبته سابقًا. الملفات تُختار من جديد. <button type="button" class="link-btn" id="discardDraftBtn">ابدأ من جديد</button></p>` : ""}
        ${form.notices.map((n) => `<p class="field-hint">${esc(n)}</p>`).join("")}
        <section class="form-section">${form.fields.filter((f) => f.scope !== "TRAVELER" && f.type !== "HIDDEN" && fieldShown(f, values.case)).map((f) => fieldHtml(f, `c.${f.key}`, values.case[f.key], esc)).join("")}</section>
        <section class="form-section"><h3>المسافرون</h3>${values.travelers.map(travelerHtml).join("")}
          ${values.travelers.length < form.maxTravelers ? `<button type="button" class="secondary add-traveler" id="addApplicationTraveler">${icon("plus", { size: 18 })} أضف مسافرًا</button>` : ""}</section>
        ${caseSlots.length ? `<section class="form-section"><h3>مستندات الطلب</h3>${caseSlots.map(slotHtml).join("")}</section>` : ""}
        <section class="form-section"><h3>للتواصل معك</h3>
          <label class="field"><span>اسمك *</span><input name="name" value="${esc(values.name)}" autocomplete="name"></label>
          <label class="field"><span>رقم هاتفك (واتساب) *</span><input name="phone" inputmode="tel" dir="ltr" value="${esc(values.phone)}" autocomplete="tel"></label>
          <label class="field"><span>البريد الإلكتروني <small>(اختياري)</small></span><input name="email" type="email" dir="ltr" value="${esc(values.email)}" autocomplete="email"></label></section>
        <section class="form-section review" id="applicationSummary">${summaryHtml(check, confirmedFor === priceKey(), esc)}</section>
        <div id="applicationErrors" role="alert"></div>
        <button type="submit" class="primary" id="sendApplicationBtn">${check?.price ? "تأكيد الطلب والانتقال للدفع" : "إرسال الطلب"}</button>
      </form>`;
    if (focused) bodyEl.querySelector(`[name="${CSS.escape(focused)}"]`)?.focus();
  }

  const showErrors = (messages) => {
    const box = bodyEl.querySelector("#applicationErrors");
    box.innerHTML = messages.length ? `<ul class="field-error">${messages.map((m) => `<li>${esc(m)}</li>`).join("")}</ul>` : "";
    if (messages.length) box.scrollIntoView?.({ block: "center" });
  };

  async function runCheck() {
    const mine = ++generation;
    const before = JSON.stringify([check?.documents, priceKey()]);
    try {
      const { data } = await api(`/application-forms/${encodeURIComponent(item.id)}/check`, { method: "POST", body: JSON.stringify({ details: detailsOf(form, values), travelers: people() }) });
      if (mine !== generation || submitting || !bodyEl.isConnected) return false;
      check = data;
      // Redraw only when the slots or the price moved, so typing is not interrupted.
      if (before !== JSON.stringify([check.documents, priceKey()])) draw();
      else bodyEl.querySelector("#applicationSummary").innerHTML = summaryHtml(check, confirmedFor === priceKey(), esc);
      return true;
    } catch {
      return false; // the submission is checked again by the server
    }
  }
  const scheduleCheck = () => { clearTimeout(timer); generation += 1; timer = setTimeout(runCheck, 400); };

  function read(target) {
    const { name } = target;
    const value = target.type === "checkbox" ? target.checked : target.value;
    const traveler = /^t(\d+)\.(?:(v)\.)?(.+)$/.exec(name || "");
    if (traveler) {
      const row = values.travelers[Number(traveler[1])];
      if (traveler[2]) row.values = withValue(travelerFields, row.values, traveler[3], value);
      else row[traveler[3]] = traveler[3] === "passportNo" ? String(value).toUpperCase() : value;
    } else if (name?.startsWith("c.")) values.case = withValue(form.fields, values.case, name.slice(2), value);
    else if (name in values) values[name] = value;
  }

  // «قراءة الجواز» (backend passport-reader.js): fills only what is still
  // empty, for the customer to review; the same picture becomes their file.
  async function readPassport(index, file) {
    const traveler = values.travelers[index];
    if (!file || !traveler || traveler.reading) return;
    traveler.reading = true;
    traveler.note = "نقرأ الجواز…";
    bodyEl.querySelector(`[data-passport-note="${index}"]`).textContent = traveler.note;
    try {
      const payload = new FormData();
      payload.set("image", file, file.name);
      const { data } = await apiUpload(`/application-forms/${encodeURIComponent(item.id)}/passport`, payload);
      fillFromPassport(traveler, data, form.basics);
      const slot = (check?.documents || []).find((s) => s.travelerIndex === values.travelers.indexOf(traveler) && /جواز/.test(requirements.get(s.requirementId)?.name || ""));
      if (slot && !files.has(slotKeyOf(slot)) && !validateFile(file, requirements.get(slot.requirementId))) files.set(slotKeyOf(slot), file);
      traveler.note = data.expired ? "قرأنا الجواز، لكنه منتهي الصلاحية. راجع البيانات، وقد تحتاج إلى تجديده." : "قرأنا الجواز. راجع البيانات قبل الإرسال.";
    } catch (error) {
      traveler.note = error.offline ? "لا يوجد اتصال. اكتب البيانات يدويًا أو أعد المحاولة." : error.message;
    } finally {
      traveler.reading = false;
    }
    if (bodyEl.isConnected && !submitting) { saveDraft(); draw(); scheduleCheck(); }
  }

  bodyEl.addEventListener("input", (event) => {
    if (submitting || !event.target.name || !event.target.closest("#applicationForm")) return;
    read(event.target);
    saveDraft();
    if (!["name", "phone", "email"].includes(event.target.name)) scheduleCheck();
  });
  bodyEl.addEventListener("change", (event) => {
    const { target } = event;
    if (submitting || !target.closest("#applicationForm")) return;
    if (target.id === "confirmApplicationTotal") { confirmedFor = target.checked ? priceKey() : ""; return; }
    if (target.dataset.passport) { readPassport(Number(target.dataset.passport), target.files?.[0]); return; }
    if (target.dataset.slot) {
      const file = target.files?.[0];
      const problem = validateFile(file, requirements.get(target.dataset.slot.split("::")[0]));
      if (problem) { target.value = ""; showErrors([problem]); return; }
      if (file) { files.set(target.dataset.slot, file); draw(); }
      return;
    }
    if (target.type === "radio" || target.type === "checkbox" || target.tagName === "SELECT") { read(target); saveDraft(); draw(); scheduleCheck(); }
  });
  bodyEl.addEventListener("click", (event) => {
    if (submitting) return;
    if (event.target.closest?.("#discardDraftBtn")) {
      dropDraft();
      // A fresh element: this one keeps the old form's listeners.
      const fresh = bodyEl.cloneNode(false);
      bodyEl.replaceWith(fresh);
      renderApplicationForm({ bodyEl: fresh, item, service, initialCase, travelers });
      return;
    }
    if (event.target.closest?.("#addApplicationTraveler")) { values.travelers.push(newTraveler()); saveDraft(); draw(); scheduleCheck(); }
    const remove = event.target.closest?.("[data-remove]");
    if (remove) {
      const index = Number(remove.dataset.remove);
      values.travelers.splice(index, 1);
      files = filesWithoutTraveler(files, index);
      saveDraft();
      draw();
      scheduleCheck();
    }
  });
  bodyEl.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submitting) return;
    clearTimeout(timer);
    await runCheck();
    const slots = check?.documents || [];
    const problems = [
      ...(check?.errors || []).map((e) => e.message),
      ...(form.documentsRequired ? slots.filter((s) => s.required && !files.has(slotKeyOf(s))).map((s) => `${s.travelerIndex === null ? "" : `${travelerLabel(values.travelers, s.travelerIndex)} — `}${requirements.get(s.requirementId)?.name}: ارفع الملف.`) : []),
      ...Object.values(validateContact(values)),
      ...(check?.price && confirmedFor !== priceKey() ? ["أكّد الإجمالي قبل الإرسال."] : []),
      ...(check?.priceUnavailable ? ["تعذّر تحديث السعر الآن. أعد المحاولة بعد قليل."] : []),
      ...(!check ? ["تعذّر التحقق من البيانات. تأكد من الاتصال ثم أعد المحاولة."] : []),
    ];
    showErrors(problems);
    if (problems.length) return;
    submitting = true;
    const button = bodyEl.querySelector("#sendApplicationBtn");
    setLoading(button, true, "جارٍ الإرسال…");
    const chosen = slots.filter((s) => files.has(slotKeyOf(s)));
    const payload = new FormData();
    const fields = {
      name: values.name, phone: values.phone, ...(values.email ? { email: values.email } : {}), service: item.name, message: `طلب ${item.name}`, ...(service ? { serviceId: item.id } : { visaTypeId: item.id, ...(item.serviceId ? { serviceId: item.serviceId } : {}) }),
      travelerCount: String(values.travelers.length), travelers: JSON.stringify(people().map((p, index) => ({ ...p, isPrimary: index === 0 }))), applicationDetails: JSON.stringify(detailsOf(form, values)),
      ...(check.price ? { acceptedTotal: check.price.total, acceptedCurrency: check.price.currency } : {}),
      documentLabels: JSON.stringify(chosen.map((s) => `${requirements.get(s.requirementId).name}${s.travelerIndex === null ? "" : ` — ${values.travelers[s.travelerIndex].fullName.trim()}`}`.slice(0, 120))), documentRequirementIds: JSON.stringify(chosen.map((s) => s.requirementId)),
      documentTravelerIndexes: JSON.stringify(chosen.map((s) => (s.travelerIndex === null ? "" : String(s.travelerIndex)))),
    };
    for (const [key, value] of Object.entries(fields)) payload.set(key, value);
    for (const s of chosen) payload.append("documents", files.get(slotKeyOf(s)));
    try {
      const outcome = await submitRequestForm(payload, submissionKey);
      dropDraft();
      showSubmitted(outcome, { serviceName: item.name, phone: values.phone, travelerCount: values.travelers.length, payNow: Boolean(check.price) });
    } catch (error) {
      submitting = false;
      setLoading(button, false);
      if (error instanceof ApiError && ["PRICE_CHANGED", "PRICING_MODE_CHANGED"].includes(error.code)) { confirmedFor = ""; await runCheck(); }
      const list = error?.details?.errors?.map((e) => e.message);
      showErrors(list?.length ? list : [submitFailureMessage(error)]);
      toast(submitFailureMessage(error), { tone: "error" });
    }
  });

  draw();
  runCheck();
}
