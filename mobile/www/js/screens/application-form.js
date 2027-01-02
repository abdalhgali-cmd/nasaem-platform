import { documentProblem } from "../document-check.js";
import { api, ApiError, apiUpload } from "../api.js";
import { confirmDialog, esc, errorState, setLoading, toast } from "../ui.js";
import { icon } from "../icons.js";
import { getCustomer, isAccountUnlocked } from "../auth.js";
import { newSubmissionKey, showSubmitted, submitFailureMessage, submitRequestForm } from "../submission.js";
import { travelerLabel, validateContact, validateFile } from "../intake-core.js";
import { detailsOf, fieldHtml, fieldShown, fillFromPassport, filesWithoutTraveler, slotKeyOf, summaryHtml, withValue } from "../application-view.js";
import { applicationSteps, caseFields, emptyInStep, missingFiles, stepErrors, stepOfError } from "../application-steps.js";
import { actionsHtml, countHtml, enterStep, flowHtml, savedText } from "../flow-view.js";
import { arabicNumber } from "../step-rail.js";
import { clearDraft, draftOwner, loadDraft, saveDraft } from "../drafts.js";
import { go, goToTab, setBackInterceptor, setFlowMode } from "../router.js";
import { savedTravelerPicker } from "./trips.js";
import { sailingFieldHtml, directionSwap } from "../ferry-choice.js";

/** Puts the kept draft into the form's values. */
export function applyDraft(draft, values, { initialCase, travelers, newTraveler }) {
  if (!draft?.values?.travelers?.length) return false;
  const chosen = Object.keys(initialCase).length > 0;
  const people = draft.values.travelers.map((t) => ({ ...newTraveler(), ...t }));
  if (chosen) { people.length = Math.min(people.length, Math.max(1, travelers)); while (people.length < travelers) people.push(newTraveler()); }
  Object.assign(values, { name: draft.values.name || values.name, phone: draft.values.phone || values.phone, email: draft.values.email || values.email, case: { ...draft.values.case, ...initialCase }, travelers: people });
  return true;
}

// The app's side of a server-described application (application-view.js), one
// step at a time. No rule lives here: every change is checked by the server,
// a step is finished when the server has no problem with it, and the
// submission is checked again.
// `service`: the item is a service (ferry), not a visa type.
// `onExit`: «رجوع» from the first step (the caller's own screen), else the router's.
export async function renderApplicationForm({ bodyEl, item, service = false, initialCase = {}, travelers = 1, onExit = null }) {
  bodyEl.innerHTML = `<div class="loading-block" role="status">${icon("clock", { size: 28 })}<p>جارٍ تحميل النموذج…</p></div>`;
  const draftItem = { ...item, isVisaType: !service };
  let form;
  let draft;
  try {
    [{ data: form }, draft] = await Promise.all([api(`/application-forms/${encodeURIComponent(item.id)}`), loadDraft(draftItem).catch(() => null)]);
  } catch (error) {
    bodyEl.innerHTML = errorState(error.message, { onRetry: () => renderApplicationForm({ bodyEl, item, service, initialCase, travelers, onExit }), title: "تعذر تحميل نموذج الطلب" });
    return;
  }
  if (!bodyEl.isConnected) return;
  const customer = isAccountUnlocked() ? getCustomer() : null;
  const owner = draftOwner(); // a session that ends midway keeps writing to the same place
  const newTraveler = (fullName = "") => ({ fullName, passportNo: "", birthDate: "", nationality: "", own: false, values: {} });
  const values = { case: { ...initialCase }, travelers: Array.from({ length: Math.max(1, travelers) }, (_, i) => newTraveler(i ? "" : customer?.fullName || "")), name: customer?.fullName || "", phone: customer?.phone || "", email: customer?.email || "" };
  const countGiven = Object.keys(initialCase).length > 0;
  // A chosen flight and its number of travelers win over the draft.
  let restored = applyDraft(draft, values, { initialCase, travelers, newTraveler });
  const travelerFields = form.fields.filter((f) => f.scope === "TRAVELER");
  const requirements = new Map(form.requirements.map((r) => [r.id, r]));
  const submissionKey = newSubmissionKey();
  let files = new Map();
  const previews = new Map();
  let check = null;
  let confirmedFor = "";
  let generation = 0;
  let timer = null;
  let saveTimer = null;
  let savedAt = draft?.savedAt || 0;
  let submitting = false;
  let moving = false;
  const done = new Set();
  const steps = () => applicationSteps(form, check, values, { countGiven });
  let step = steps().some((s) => s.key === draft?.step) && restored ? draft.step : steps()[0].key;
  let person = 0;
  let sailingDay = ""; // the day open on the ferry calendar
  if (restored) for (const s of steps()) { if (s.key === step) break; done.add(s.key); }

  const priceKey = () => (check?.price ? `${check.price.total} ${check.price.currency}` : "");
  const people = () => values.travelers.map(({ fullName, passportNo, birthDate, nationality }) => ({ fullName, passportNo, birthDate, ...(form.basics.nationality ? { nationality } : {}) }));
  const typed = () => ({ ...values, travelers: values.travelers.map(({ note, reading, ...t }) => t) });
  const persist = () => {
    clearTimeout(saveTimer);
    savedAt = saveDraft(draftItem, typed(), { step, stepTitle: steps().find((s) => s.key === step)?.title || "" }, owner) || savedAt;
    const note = bodyEl.querySelector("#savedNote");
    if (note) note.textContent = savedText(savedAt);
  };
  const saveSoon = () => { clearTimeout(saveTimer); saveTimer = setTimeout(persist, 400); };
  const dropDraft = () => { clearTimeout(saveTimer); clearDraft(draftItem, owner); };
  const forgetPreview = (key) => { const url = previews.get(key); if (url) URL.revokeObjectURL(url); previews.delete(key); };
  function keepFile(key, file) {
    forgetPreview(key);
    files.set(key, file);
    if (file.type.startsWith("image/")) previews.set(key, URL.createObjectURL(file));
  }

  // ---- what each step shows
  function slotHtml(slot) {
    const requirement = requirements.get(slot.requirementId);
    if (!requirement) return "";
    const key = slotKeyOf(slot);
    const file = files.get(key);
    const accept = requirement.allowedMimeTypes?.join(",") || "image/*,.pdf";
    const camera = !requirement.allowedMimeTypes?.length || requirement.allowedMimeTypes.some((type) => type.startsWith("image/"));
    const why = slot.hint || requirement.description || "";
    return `
      <div class="slot ${file ? "slot-ok" : ""}" data-slot-row="${esc(key)}">
        <div class="slot-main"><b>${esc(requirement.name)}${slot.required ? "" : " <small>(اختياري)</small>"}</b>
          ${why ? `<span class="field-hint">${esc(why)}</span>` : ""}
          ${previews.get(key) ? `<img class="slot-preview" src="${esc(previews.get(key))}" alt="معاينة ${esc(requirement.name)}">` : ""}
          <span class="slot-file">${file ? `${icon("check", { size: 16 })} ${esc(file.name)}` : slot.required ? "لم يُرفق بعد" : "أرفقه إن وُجد"}</span></div>
        <div class="slot-actions">
          ${camera ? `<label class="chip-btn slot-pick">${icon("camera", { size: 18 })}<span>${file ? "إعادة التصوير" : "تصوير"}</span><input type="file" class="sr-only" accept="image/*" capture="environment" data-slot-camera="${esc(key)}" aria-label="تصوير ${esc(requirement.name)}"></label>` : ""}
          <label class="chip-btn slot-pick">${icon("upload", { size: 18 })}<span>${file ? "تغيير" : "اختيار ملف"}</span><input type="file" class="sr-only" accept="${esc(accept)}" data-slot="${esc(key)}" aria-label="${esc(requirement.name)}"></label>
          ${file ? `<button type="button" class="chip-btn" data-slot-remove="${esc(key)}" aria-label="إزالة ${esc(requirement.name)}">${icon("close", { size: 18 })}</button>` : ""}
        </div>
      </div>`;
  }

  function choiceBody() {
    const fields = caseFields(form, values);
    return `
      ${fields.map((f) => (f.key === "sailing" ? sailingFieldHtml(f, values.case[f.key], esc, sailingDay) : `${fieldHtml(f, `c.${f.key}`, values.case[f.key], esc)}${f.key === "direction" ? directionSwap(f, values.case[f.key], esc) : ""}`)).join("")}
      ${countGiven ? "" : `<div class="nx-stack">${fields.length ? '<b class="field">كم عدد المسافرين؟</b>' : ""}${countHtml({ label: "عدد المسافرين", value: values.travelers.length, min: 1, max: form.maxTravelers, esc, hint: `حتى ${arabicNumber(form.maxTravelers)} في الطلب الواحد.` })}</div>`}`;
  }

  function travelerBody() {
    const index = person;
    const traveler = values.travelers[index];
    const context = { ...values.case, ...traveler.values };
    const visible = travelerFields.filter((f) => fieldShown(f, context) && (index === 0 || !f.shared || traveler.own));
    const reader = form.basics.passportNo || !form.basics.arabicFourNames;
    return `
      <div class="traveler-card" data-traveler="${index}" role="group" aria-label="المسافر ${index + 1}">
        <div data-saved-picker></div>
        ${reader ? `
          <div class="nx-stack">
            <p class="field-hint">صوّر صفحة الجواز التي فيها الصورة لنملأ البيانات عنك. أبعدها عن الضوء المباشر حتى لا يظهر لمعان، وتأكد أن الأطراف كلها ظاهرة.</p>
            <div class="slot-actions">
              <label class="chip-btn passport-read slot-pick">${icon("camera", { size: 18 })}<span>تصوير الجواز</span><input type="file" class="sr-only" accept="image/*" capture="environment" data-passport-camera="${index}" aria-label="تصوير الجواز لملء البيانات"></label>
              <label class="chip-btn passport-read slot-pick">${icon("upload", { size: 18 })}<span>اختيار صورة</span><input type="file" class="sr-only" accept="image/jpeg,image/png,image/webp" data-passport="${index}" aria-label="املأ البيانات من صورة الجواز"></label>
            </div>
            <p class="field-hint" data-passport-note="${index}" role="status">${esc(traveler.note || "")}</p>
          </div>` : ""}
        <label class="field"><span>${form.basics.arabicFourNames ? "الاسم الرباعي بالعربية *" : "الاسم كما في الجواز *"}</span><input name="t${index}.fullName" value="${esc(traveler.fullName)}" autocomplete="off"></label>
        ${form.basics.passportNo ? `<label class="field"><span>رقم الجواز *</span><input name="t${index}.passportNo" dir="ltr" autocapitalize="characters" value="${esc(traveler.passportNo)}" autocomplete="off"></label>` : ""}
        ${form.basics.birthDate ? `<label class="field"><span>تاريخ الميلاد *</span><input name="t${index}.birthDate" type="date" value="${esc(traveler.birthDate)}"></label>` : ""}
        ${form.basics.nationality ? `<label class="field"><span>الجنسية *</span><input name="t${index}.nationality" value="${esc(traveler.nationality)}" autocomplete="off"></label>` : ""}
        ${index > 0 && travelerFields.some((f) => f.shared) ? `<label class="confirm-check"><input type="checkbox" name="t${index}.own" ${traveler.own ? "checked" : ""}> <span>رحلته تختلف عن المسافر الأول</span></label>` : ""}
        ${visible.map((f) => fieldHtml(f, `t${index}.v.${f.key}`, traveler.values[f.key], esc)).join("")}
      </div>
      ${values.travelers.length > 1 ? `<button type="button" class="link-btn traveler-remove" data-remove="${index}">إزالة هذا المسافر من الطلب</button>` : ""}`;
  }

  function documentsBody() {
    const slots = check?.documents || [];
    if (!check) return `<p class="field-hint" role="status">نجهّز قائمة المستندات…</p>`;
    const group = (title, rows) => (rows.length ? `<section class="nx-stack" aria-label="${esc(title)}"><h3>${esc(title)}</h3>${rows.map(slotHtml).join("")}</section>` : "");
    return `
      ${values.travelers.map((_, index) => group(travelerLabel(values.travelers, index), slots.filter((s) => s.travelerIndex === index))).join("")}
      ${group("مستندات الطلب", slots.filter((s) => s.travelerIndex === null))}
      <p class="document-privacy-note">${icon("shield-check", { size: 18 })}<span>نستخدم المستندات لتنفيذ هذا الطلب، ويقتصر الوصول عليها على الموظفين المخولين.</span></p>`;
  }

  const contactBody = () => `
    <label class="field"><span>اسمك *</span><input name="name" value="${esc(values.name)}" autocomplete="name"></label>
    <label class="field"><span>رقم هاتفك (واتساب) *</span><input name="phone" type="tel" inputmode="tel" dir="ltr" value="${esc(values.phone)}" autocomplete="tel"><span class="field-hint">بهذا الرقم تتابع طلبك، حتى دون حساب.</span></label>
    <label class="field"><span>البريد الإلكتروني <small>(اختياري)</small></span><input name="email" type="email" dir="ltr" value="${esc(values.email)}" autocomplete="email"></label>`;

  function reviewBody() {
    const block = (key, title, rows) => `<section class="nx-review" data-review="${key}"><div class="nx-review-head"><h3>${esc(title)}</h3><button type="button" class="link-btn" data-go-step="${key}">تعديل<span class="sr-only"> ${esc(title)}</span></button></div><dl>${rows.map(([term, value]) => `<div><dt>${esc(term)}</dt><dd><bdi>${esc(value || "—")}</bdi></dd></div>`).join("")}</dl></section>`;
    const shownValue = (field, value) => (field.type === "YES_NO" ? { true: "نعم", false: "لا" }[value] : field.options?.find((o) => o.value === value)?.label) || value;
    const list = steps();
    const slots = check?.documents || [];
    const attached = slots.filter((s) => files.has(slotKeyOf(s))).length;
    return `
      ${list.some((s) => s.key === "choice") && caseFields(form, values).length ? block("choice", "الاختيار", caseFields(form, values).map((f) => [f.label, shownValue(f, values.case[f.key])])) : ""}
      ${block("travelers", `المسافرون (${arabicNumber(values.travelers.length)})`, values.travelers.map((t, index) => [`المسافر ${arabicNumber(index + 1)}`, [t.fullName, t.passportNo].filter(Boolean).join(" · ")]))}
      ${list.some((s) => s.key === "documents") ? block("documents", "المستندات", [["المرفق", `${arabicNumber(attached)} من ${arabicNumber(slots.length)}`], ...missingFiles(check, files).slice(0, 3).map((s) => ["ناقص", requirements.get(s.requirementId)?.name])]) : ""}
      ${block("contact", "التواصل", [["الاسم", values.name], ["الهاتف", values.phone]])}
      <section class="nx-review nx-total review" id="applicationSummary">${summaryHtml(check, confirmedFor === priceKey(), esc)}</section>`;
  }

  const HINTS = { travelers: "اكتب البيانات كما تظهر في الجواز تمامًا.", documents: "صور واضحة أو ملفات PDF.", review: "راجع كل شيء، ثم أرسل. يمكنك تعديل أي جزء." };
  function draw({ focus = false } = {}) {
    if (submitting) return;
    const list = steps();
    if (!list.some((s) => s.key === step)) step = list[0].key;
    const at = list.findIndex((s) => s.key === step);
    const focused = document.activeElement?.getAttribute?.("name");
    const many = values.travelers.length > 1;
    const body = { choice: choiceBody, travelers: travelerBody, documents: documentsBody, contact: contactBody, review: reviewBody }[step]();
    const next = step === "travelers" && person < values.travelers.length - 1 ? `المسافر ${arabicNumber(person + 2)}` : list[at + 1]?.title;
    const errors = bodyEl.querySelector("#applicationErrors")?.innerHTML || "";
    bodyEl.innerHTML = `
      <form id="applicationForm" class="form" novalidate data-step="${step}">
        ${flowHtml({
          steps: list, current: step, done, esc, errorsId: "applicationErrors",
          head: { title: step === "travelers" && many ? `بيانات المسافر ${arabicNumber(person + 1)}` : "", sub: step === "travelers" && many ? `المسافر ${arabicNumber(person + 1)} من ${arabicNumber(values.travelers.length)}` : "", hint: HINTS[step] || "" },
          body: `${at === 0 ? `
            ${restored ? `<p class="info-note" id="draftNote">${icon("info", { size: 18 })} أعدنا ما كتبته سابقًا. الملفات تُختار من جديد لأننا لا نحفظها على الهاتف. <button type="button" class="link-btn" id="discardDraftBtn">ابدأ من جديد</button></p>` : ""}
            ${customer ? "" : `<p class="field-hint">لديك حساب؟ <button type="button" class="link-btn" id="loginForDraftBtn">سجّل الدخول</button> أو أكمل كزائر.</p>`}` : ""}
            ${body}`,
        })}
        <div class="nx-actions" id="stepActions" data-compact="${step === "review" ? 0 : 1}">
          ${step === "review"
            ? actionsHtml({ primary: check?.price ? "تأكيد الطلب والانتقال للدفع" : "إرسال الطلب", primaryId: "sendApplicationBtn", type: "submit" })
            : actionsHtml({ primary: `التالي: ${next}`, type: "submit", back: at > 0 || Boolean(onExit) })}
          <p class="nx-saved" id="savedNote" role="status">${esc(savedText(savedAt))}</p>
        </div>
      </form>`;
    if (!focus && errors) { const box = bodyEl.querySelector("#applicationErrors"); box.innerHTML = errors; box.hidden = false; }
    enterStep(bodyEl, { focus });
    if (step === "travelers") savedTravelerPicker(bodyEl.querySelector("[data-saved-picker]"), bodyEl, Object.fromEntries(["fullName", "passportNo", "birthDate", "nationality"].map((key) => [key, `t${person}.${key}`])));
    if (!focus && focused) bodyEl.querySelector(`[name="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
  }

  const showErrors = (messages) => {
    const box = bodyEl.querySelector("#applicationErrors");
    if (!box) return;
    box.hidden = !messages.length;
    box.innerHTML = messages.length ? `<ul class="field-error">${messages.map((m) => `<li>${esc(m)}</li>`).join("")}</ul>` : "";
    if (messages.length) box.scrollIntoView?.({ block: "center" });
  };

  // ---- the server's check
  const shape = () => JSON.stringify([check?.documents, priceKey(), steps().map((s) => s.key)]);
  async function runCheck() {
    clearTimeout(timer);
    const mine = ++generation;
    const before = shape();
    try {
      const { data } = await api(`/application-forms/${encodeURIComponent(item.id)}/check`, { method: "POST", body: JSON.stringify({ details: detailsOf(form, values), travelers: people() }) });
      if (mine !== generation || submitting || !bodyEl.isConnected) return false;
      check = data;
      // Redraw only when something this step shows moved, so typing is not interrupted.
      if (before !== shape() && !moving) draw();
      else { const box = bodyEl.querySelector("#applicationSummary"); if (box) box.innerHTML = summaryHtml(check, confirmedFor === priceKey(), esc); }
      return true;
    } catch {
      return false; // the submission is checked again by the server
    }
  }
  const scheduleCheck = () => { clearTimeout(timer); generation += 1; timer = setTimeout(runCheck, 400); };

  // ---- moving between the steps
  function moveTo(key, index = 0) {
    step = key;
    person = index;
    persist();
    draw({ focus: true });
  }
  async function next() {
    if (moving || submitting) return;
    moving = true;
    const button = bodyEl.querySelector("#nextStepBtn");
    setLoading(button, true, "لحظة…");
    try {
      let problems = step === "contact" ? Object.values(validateContact(values)) : emptyInStep(step, form, values, person);
      if (!problems.length && (step === "choice" || step === "travelers")) {
        const answered = await runCheck();
        if (!bodyEl.isConnected) return;
        // Offline: what is plainly filled in may go on; the server checks all of it before sending.
        if (answered) problems = stepErrors(step, check, form, { traveler: step === "travelers" ? person : null, last: person === values.travelers.length - 1 });
      }
      if (!problems.length && step === "documents" && form.documentsRequired) {
        if (!check && !(await runCheck())) problems = ["تعذّر تجهيز قائمة المستندات. تحقق من الاتصال ثم أعد المحاولة."];
        else problems = missingFiles(check, files).map((s) => `${s.travelerIndex === null ? "" : `${travelerLabel(values.travelers, s.travelerIndex)} — `}${requirements.get(s.requirementId)?.name}: أرفق الملف.`);
      }
      if (problems.length) { setLoading(button, false); showErrors(problems); return; }
      if (step === "travelers" && person < values.travelers.length - 1) { moveTo("travelers", person + 1); return; }
      done.add(step);
      const list = steps();
      moveTo(list[list.findIndex((s) => s.key === step) + 1].key);
    } finally {
      moving = false;
    }
  }
  /** One page back inside the form; false from its first page. */
  function previous() {
    if (submitting) return true;
    if (step === "travelers" && person > 0) { moveTo("travelers", person - 1); return true; }
    const list = steps();
    const at = list.findIndex((s) => s.key === step);
    if (at > 0) { moveTo(list[at - 1].key, list[at - 1].key === "travelers" ? values.travelers.length - 1 : 0); return true; }
    persist();
    if (onExit) { setFlowMode(false); onExit(); return true; }
    return false;
  }
  setBackInterceptor(previous);

  function setCount(count) {
    const now = values.travelers.length;
    if (count < 1 || count > form.maxTravelers || count === now) return;
    if (count < now) {
      const last = values.travelers[now - 1];
      const has = last.fullName.trim() || last.passportNo || [...files.keys()].some((key) => key.endsWith(`::${now - 1}`));
      if (has && !confirmDialog(`إزالة ${travelerLabel(values.travelers, now - 1)} وبياناته من الطلب؟`)) return;
      removeTraveler(now - 1);
    } else values.travelers.push(newTraveler());
    saveSoon();
    draw();
    bodyEl.querySelector(`[data-count="${count > now ? 1 : -1}"]:not([disabled])`)?.focus();
    scheduleCheck();
  }
  function removeTraveler(index) {
    values.travelers.splice(index, 1);
    files = filesWithoutTraveler(files, index);
    for (const key of [...previews.keys()]) if (!key.endsWith("::")) forgetPreview(key);
    for (const [key, file] of files) if (!previews.has(key) && file.type.startsWith("image/")) previews.set(key, URL.createObjectURL(file));
    done.delete("documents");
  }

  function read(target) {
    const { name } = target;
    const value = target.type === "checkbox" ? target.checked : target.value;
    const traveler = /^t(\d+)\.(?:(v)\.)?(.+)$/.exec(name || "");
    if (traveler) {
      const row = values.travelers[Number(traveler[1])];
      if (traveler[2]) row.values = withValue(travelerFields, row.values, traveler[3], value);
      else row[traveler[3]] = traveler[3] === "passportNo" ? String(value).toUpperCase() : value;
    } else if (name?.startsWith("c.")) values.case = withValue(form.fields, values.case, name.slice(2), value);
    else if (["name", "phone", "email"].includes(name)) values[name] = value;
  }

  // «قراءة الجواز» (backend passport-reader.js): fills only what is still
  // empty, for the customer to review; the same picture becomes their file.
  async function readPassport(index, file) {
    const traveler = values.travelers[index];
    if (!file || !traveler || traveler.reading) return;
    traveler.reading = true;
    traveler.note = "نقرأ الجواز…";
    const note = bodyEl.querySelector(`[data-passport-note="${index}"]`);
    if (note) note.textContent = traveler.note;
    try {
      const payload = new FormData();
      payload.set("image", file, file.name);
      const { data } = await apiUpload(`/application-forms/${encodeURIComponent(item.id)}/passport`, payload);
      fillFromPassport(traveler, data, form.basics);
      const slot = (check?.documents || []).find((s) => s.travelerIndex === values.travelers.indexOf(traveler) && /جواز/.test(requirements.get(s.requirementId)?.name || ""));
      if (slot && !files.has(slotKeyOf(slot)) && !validateFile(file, requirements.get(slot.requirementId))) keepFile(slotKeyOf(slot), file);
      traveler.note = data.expired ? "قرأنا الجواز، لكنه منتهي الصلاحية. راجع البيانات، وقد تحتاج إلى تجديده." : "قرأنا الجواز. راجع كل خانة وصحّح ما يلزم.";
    } catch (error) {
      traveler.note = error.offline ? "لا يوجد اتصال. اكتب البيانات يدويًا أو أعد المحاولة." : error.message;
    } finally {
      traveler.reading = false;
    }
    if (bodyEl.isConnected && !submitting) { saveSoon(); draw(); scheduleCheck(); }
  }

  const inForm = (event) => event.target.closest?.("#applicationForm") && bodyEl.contains(event.target);
  bodyEl.addEventListener("input", (event) => {
    if (submitting || !event.target.name || !inForm(event)) return;
    read(event.target);
    saveSoon();
    if (!["name", "phone", "email"].includes(event.target.name)) scheduleCheck();
  });
  bodyEl.addEventListener("change", (event) => {
    const { target } = event;
    if (submitting || !inForm(event)) return;
    if (target.id === "confirmApplicationTotal") { confirmedFor = target.checked ? priceKey() : ""; return; }
    const reader = target.dataset.passport ?? target.dataset.passportCamera;
    if (reader !== undefined) { readPassport(Number(reader), target.files?.[0]); return; }
    const slotKey = target.dataset.slot || target.dataset.slotCamera;
    if (slotKey) {
      const file = target.files?.[0];
      if (!file) return; // the camera was refused or closed: choosing a file still works
      const problem = validateFile(file, requirements.get(slotKey.split("::")[0]));
      target.value = "";
      if (problem) { showErrors([problem]); return; }
      keepFile(slotKey, file);
      showErrors([]);
      draw();
      documentProblem(slotKey.split("::")[0], file).then((reason) => {
        // Only while the same photo is still the chosen one, and never mid-send.
        if (!reason || submitting || files.get(slotKey) !== file) return;
        files.delete(slotKey);
        forgetPreview(slotKey);
        draw();
        showErrors([reason]);
      });
      return;
    }
    if (target.type === "radio" || target.type === "checkbox" || target.tagName === "SELECT") { read(target); saveSoon(); draw(); scheduleCheck(); }
  });
  bodyEl.addEventListener("click", (event) => {
    if (submitting || !inForm(event)) return;
    const hit = (selector) => event.target.closest?.(selector);
    if (hit("#discardDraftBtn")) {
      if (!confirmDialog("حذف ما كتبته والبدء من جديد؟")) return;
      dropDraft();
      // A fresh element: this one keeps the old form's listeners.
      const fresh = bodyEl.cloneNode(false);
      bodyEl.replaceWith(fresh);
      renderApplicationForm({ bodyEl: fresh, item, service, initialCase, travelers, onExit });
      return;
    }
    if (hit("#loginForDraftBtn")) { persist(); go("login", { returnTo: draftItem }, { title: "تسجيل الدخول", tab: "account" }); return; }
    if (hit("#saveLaterBtn")) { persist(); toast(files.size ? "حفظنا ما كتبته. الملفات تختارها من جديد عند العودة." : "حفظنا ما كتبته. تجده في الرئيسية وفي طلباتي."); goToTab("home", "home", { title: "" }); return; }
    if (hit("#prevStepBtn")) { previous(); return; }
    const jump = hit("[data-go-step]");
    if (jump) { moveTo(jump.dataset.goStep); return; }
    const calendarDay = hit("[data-cal]");
    if (calendarDay) {
      sailingDay = calendarDay.dataset.cal;
      const box = calendarDay.closest("fieldset");
      const field = caseFields(form, values).find((f) => f.key === "sailing");
      box.outerHTML = sailingFieldHtml(field, values.case.sailing, esc, sailingDay);
      bodyEl.querySelector(`.nx-cal-day[data-cal="${sailingDay}"]`)?.focus({ preventScroll: true });
      return;
    }
    const swap = hit("[data-swap]");
    if (swap) { values.case = withValue(form.fields, values.case, "direction", swap.dataset.swap); sailingDay = ""; saveSoon(); draw(); scheduleCheck(); return; }
    const count = hit("[data-count]");
    if (count) { setCount(values.travelers.length + Number(count.dataset.count)); return; }
    const gone = hit("[data-slot-remove]");
    if (gone) { files.delete(gone.dataset.slotRemove); forgetPreview(gone.dataset.slotRemove); done.delete("documents"); draw(); return; }
    const remove = hit("[data-remove]");
    if (remove) {
      const index = Number(remove.dataset.remove);
      if (!confirmDialog(`إزالة ${travelerLabel(values.travelers, index)} وبياناته من الطلب؟`)) return;
      removeTraveler(index);
      scheduleCheck();
      moveTo("travelers", Math.min(index, values.travelers.length - 1));
    }
  });
  bodyEl.addEventListener("submit", async (event) => {
    if (!inForm(event)) return;
    event.preventDefault();
    if (submitting) return;
    if (step !== "review") { next(); return; }
    const answered = await runCheck();
    const slots = check?.documents || [];
    const problems = [
      ...(!answered || !check ? ["تعذّر التحقق من البيانات. تأكد من الاتصال ثم أعد المحاولة."] : []),
      ...(check?.errors || []).map((e) => e.message),
      ...(form.documentsRequired ? missingFiles(check, files).map((s) => `${s.travelerIndex === null ? "" : `${travelerLabel(values.travelers, s.travelerIndex)} — `}${requirements.get(s.requirementId)?.name}: ارفع الملف.`) : []),
      ...Object.values(validateContact(values)),
      ...(check?.price && confirmedFor !== priceKey() ? ["أكّد الإجمالي قبل الإرسال."] : []),
      ...(check?.priceUnavailable ? ["تعذّر تحديث السعر الآن. أعد المحاولة بعد قليل."] : []),
    ];
    showErrors(problems);
    if (problems.length) {
      for (const error of check?.errors || []) done.delete(stepOfError(error, form));
      return;
    }
    submitting = true;
    const button = bodyEl.querySelector("#sendApplicationBtn");
    setLoading(button, true, "جارٍ الإرسال…");
    bodyEl.querySelector(".nx-flow").toggleAttribute("inert", true);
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
      setFlowMode(false);
      for (const key of [...previews.keys()]) forgetPreview(key);
      showSubmitted(outcome, { serviceName: item.name, phone: values.phone, travelerCount: values.travelers.length, payNow: Boolean(check.price) });
    } catch (error) {
      submitting = false;
      bodyEl.querySelector(".nx-flow")?.toggleAttribute("inert", false);
      setLoading(button, false);
      if (error instanceof ApiError && ["PRICE_CHANGED", "PRICING_MODE_CHANGED"].includes(error.code)) { confirmedFor = ""; await runCheck(); }
      const list = error?.details?.errors?.map((e) => e.message);
      showErrors(list?.length ? list : [submitFailureMessage(error)]);
      toast(submitFailureMessage(error), { tone: "error" });
    }
  });

  draw({ focus: true });
  runCheck();
}
