import { api, ApiError } from "../api.js";
import { esc, toast, setLoading, confirmDialog } from "../ui.js";
import { icon } from "../icons.js";
import { go, goToTab, setBackInterceptor, setFlowMode } from "../router.js";
import { savedTravelerPicker } from "./trips.js";
import { stepPhotoHtml, tipHtml, countHtml, enterStep, savedText } from "../flow-view.js";
import { arabicNumber, railHtml, stepHeadHtml } from "../step-rail.js";
import { clearDraft, draftOwner, loadDraft, saveDraft as storeDraft } from "../drafts.js";
import { getCustomer, isAccountUnlocked } from "../auth.js";
import { newSubmissionKey, submitRequestForm, submitFailureMessage, showSubmitted } from "../submission.js";
import { confirmationNotice, parseRequirementsResponse } from "../experience-core.js";
import {
  MAX_TRAVELERS, requirementApplies, buildDocumentSlots, validateFile, validateContact, removeTravelerFiles,
  validateTravelers, validateEgyptTravelers, validateSlots, buildUploadParts, collectAnswers, missingAnswers,
} from "../intake-core.js";
import { setTrackingPrefill } from "../tracking.js";
import { fixedPricing, fixedTotalSummary, withServerPrice } from "../pricing-view.js";
import { loadCatalog, loadPackages } from "../catalog.js";
import { findFreshPricedItem, assessLiveFixedPrice } from "../live-price-check.js";
import { MAX_PILGRIMS_PER_GUARANTOR, emptyGuarantor, guarantorOf, guarantorsPayload, pilgrimCounts, removeGuarantorFiles, travelersAfterGuarantorRemoval, validateGuarantors } from "../umrah-guarantors.js";
import { isUmrahPackage, umrahNeedsGuarantor, umrahTravelDateRequired, validateUmrahContacts, validateUmrahTravelDate, UMRAH_TRAVEL_DATE_NOTE } from "../umrah-view.js";
import { EGYPT_AIR_ROUTE_DEFAULTS, egyptTicketWanted, egyptVariantEntryMode, validateEgyptRoute, validateEgyptTicket } from "../egypt-view.js";
import { selectOptions } from "../egypt-view.js";
import { QUALITY_MESSAGES, analyzePassportFile } from "../passport-quality.js";

// Egypt: a passport slot offers the camera and the gallery, with a preview
// and on-device quality hints (passport-quality.js).
function isPassportSlot(slot) {
  const requirement = slot.requirement || {};
  return requirement.attachmentType === "passport_copy" || /جواز/.test(requirement.name || "");
}
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const ALLOWED_DOC_ACCEPT = "image/*,.pdf";

function formatBytes(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} ميغابايت`;
  return `${Math.max(1, Math.round(bytes / 1024))} كيلوبايت`;
}

function answerInput(requirement, value) {
  const name = `req_${requirement.id}`;
  const label = esc(requirement.name) + (requirement.required ? " *" : "");
  const hint = requirement.description ? `<span class="field-hint">${esc(requirement.description)}</span>` : "";
  if (requirement.type === "SELECT") {
    // Each option's Arabic label is shown and its stable value is submitted.
    const options = selectOptions(requirement.options);
    return `
      <label class="field" data-req="${esc(requirement.id)}">
        <span>${label}</span>
        <select name="${name}"><option value="">اختر</option>${options.map((option) => `<option value="${esc(option.value)}" ${String(value) === option.value ? "selected" : ""}>${esc(option.label)}</option>`).join("")}</select>
        ${hint}
      </label>`;
  }
  if (requirement.type === "YES_NO") {
    return `
      <label class="field" data-req="${esc(requirement.id)}">
        <span>${label}</span>
        <select name="${name}"><option value="">اختر</option><option value="true" ${String(value) === "true" ? "selected" : ""}>نعم</option><option value="false" ${String(value) === "false" ? "selected" : ""}>لا</option></select>
        ${hint}
      </label>`;
  }
  const type = requirement.type === "NUMBER" ? "number" : requirement.type === "DATE" ? "date" : "text";
  return `
    <label class="field" data-req="${esc(requirement.id)}">
      <span>${label}</span>
      <input name="${name}" type="${type}"${requirement.attachmentType === "tasheel_preferred_date" ? ` min="${new Date().toISOString().slice(0, 10)}"` : ""} value="${esc(value ?? "")}">
      ${hint}
    </label>`;
}

// Resolves to the service's checklist ([] only when the server confirmed it
// is empty, or the item has no checklist at all). Throws when it couldn't be
// loaded: the form is then not shown, so nothing is submitted unchecked.
async function fetchRequirements(item) {
  if (!item.id) return [];
  const scope = item.isVisaType ? "visa-types" : "services";
  const requirements = parseRequirementsResponse(await api(`/${scope}/${item.id}/requirements/public`));
  if (!requirements) throw new ApiError("وصلت استجابة غير متوقعة من الخادم.", { status: 0, code: "BAD_RESPONSE" });
  return requirements;
}

// The one requirement-driven request screen behind every service: everything
// the request needs on ONE screen, in the order the customer has it to hand —
// the travelers (each with their own documents), the trip details, the
// request-wide documents (for Umrah: the guarantor), how to reach the
// customer, the agency's own questions, and for a fixed price the total with
// an explicit confirmation beside the send button. The fields are never
// generic: they come from that service's checklist, managed in the
// back-office.
// `selection` (optional): what the customer already picked before the form,
// e.g. a flight — { summary, details }. It is shown and sent with the request.
// `initialTravelers`: how many travelers the customer already said (flights).
// `showSelection`: false when the choice is already visible on the same screen (Umrah).
// `requireChecklist`: the service cannot be requested without documents
// (Umrah): an empty checklist is a configuration gap, not "nothing needed".
export async function renderIntakeScreen({ bodyEl, setTitle, item, allowMultipleTravelers = true, selection = null, fallbackRequirementsItem = null, initialTravelers = 1, showSelection = true, requireChecklist = false, umrahSteps = false, onEditPackage = null, onController = null, onBusyChange = null }) {
  setTitle(`طلب ${item.name}`);
  bodyEl.innerHTML = `<div class="loading-block">${icon("clock", { size: 28 })}<p>جارٍ تحميل متطلبات الخدمة…</p></div>`;

  let requirements;
  try {
    requirements = await fetchRequirements(item);
    // A package the agency has not given its own checklist falls back to the
    // checklist of the parent service (e.g. the Umrah service's passport/sponsor).
    if (!requirements.length && fallbackRequirementsItem) requirements = await fetchRequirements(fallbackRequirementsItem);
    if (!requirements.length && requireChecklist) throw new ApiError("لم تُحدِّد الوكالة مستندات هذه الخدمة بعد.", { status: 0, code: "NO_CHECKLIST" });
  } catch (error) {
    // Without the checklist we can't tell the customer what to send, so the
    // form is not offered at all — only a retry.
    bodyEl.innerHTML = `
      <div class="empty-state" id="requirementsError" role="alert">
        ${icon("alert", { size: 28 })}
        <h3>تعذّر تحميل متطلبات الخدمة</h3>
        <p>${esc(error?.code === "NO_CHECKLIST" ? "لم تُحدِّد الوكالة مستندات هذه الخدمة بعد؛ تواصل معنا أو أعد المحاولة لاحقًا." : error?.status === 0 ? "تحقق من اتصالك بالإنترنت ثم أعد المحاولة." : "حدث خطأ في الخادم. أعد المحاولة بعد قليل.")} لن نعرض النموذج قبل التأكد من المستندات المطلوبة لهذه الخدمة.</p>
        <button type="button" class="primary" id="retryRequirementsBtn">إعادة المحاولة</button>
      </div>`;
    // Every option is carried over, so a retried Umrah form keeps its steps.
    bodyEl.querySelector("#retryRequirementsBtn").addEventListener("click", () =>
      renderIntakeScreen({ bodyEl, setTitle, item, allowMultipleTravelers, selection, fallbackRequirementsItem, initialTravelers, showSelection, requireChecklist, umrahSteps, onEditPackage, onController, onBusyChange })
    );
    return;
  }

  const maxTravelers = allowMultipleTravelers ? MAX_TRAVELERS : 1;
  const customer = isAccountUnlocked() ? getCustomer() : null;
  // One key for this form, reused on every retry (no duplicate requests).
  const submissionKey = newSubmissionKey();
  const owner = draftOwner(); // a session that ends midway keeps writing to the same place
  const draft = await loadDraft(item).catch(() => null);
  if (!bodyEl.isConnected) return;
  const needsGuarantor = umrahNeedsGuarantor(item);
  const travelDateRequired = umrahTravelDateRequired(item);
  // Egypt clearance variant: its entry method decides the route fields.
  const egyptMode = egyptVariantEntryMode(item);
  const travelerWord = needsGuarantor ? "المعتمر" : "المسافر";
  const fixedOnly = Boolean(egyptMode) || isUmrahPackage(item);
  const startCount = Math.max(1, Math.min(maxTravelers, Math.floor(Number(initialTravelers) || 1)));

  const state = {
    files: new Map(),
    // Egypt passport slots: quality hints and preview per slot key.
    quality: new Map(),
    previews: new Map(),
    // Per slot: the selection whose analysis may still apply (a newer pick
    // or a removal makes an older result void), and the slots being checked.
    analysisGen: new Map(),
    analyzing: new Set(),
    values: {
      name: customer?.fullName || "",
      phone: customer?.phone || "",
      // Not asked on the form; a signed-in customer's own address still goes with the request.
      email: customer?.email || "",
      notes: "",
      travelers: Array.from({ length: startCount }, (_, index) => ({ fullName: index === 0 ? customer?.fullName || "" : "", passportNo: "", nationality: "" })),
      answers: {},
      guarantorPhone: "",
      // Umrah: name, iqama number and expiry per guarantor (the first one's
      // phone is guarantorPhone); each pilgrim picks one (≤ 7 per guarantor).
      guarantors: [emptyGuarantor()],
      preferredTravelDate: "",
      departureCity: EGYPT_AIR_ROUTE_DEFAULTS.departureCity,
      arrivalAirport: EGYPT_AIR_ROUTE_DEFAULTS.arrivalAirport,
      entryPort: "",
      flightChoice: "",
      // Egypt «موافقة + تذكرة»: the trip (backend egypt-ticket-option.js).
      ticketDate: "",
      busTicket: false,
      busCity: "",
    },
  };
  const restored = Boolean(draft);
  if (draft) Object.assign(state.values, draft.values, { travelers: draft.values.travelers?.length ? draft.values.travelers : state.values.travelers });
  state.values.travelers = state.values.travelers.slice(0, maxTravelers);
  if (!Array.isArray(state.values.guarantors) || !state.values.guarantors.length) state.values.guarantors = [emptyGuarantor()];

  // Fixed catalog price (explicit agency setting): the total is shown beside
  // the send button and the order is confirmed at that total. Updated if the
  // server answers that the price changed meanwhile.
  let pricingItem = item;
  const pricing = () => fixedPricing(pricingItem);

  const answerRequirements = () => requirements.filter((requirement) => requirement.type !== "DOCUMENT" && requirementApplies(requirement, state.values.answers));
  const slots = () => buildDocumentSlots(requirements, state.values.answers, state.values.travelers, needsGuarantor ? state.values.guarantors.length : 0);

  const revokePreview = (key) => {
    const url = state.previews.get(key);
    if (url) URL.revokeObjectURL(url);
    state.previews.delete(key);
  };
  const revokeAllPreviews = () => [...state.previews.keys()].forEach(revokePreview);
  // A new pick or a removal voids any analysis still running for the slot.
  const bumpAnalysis = (key) => {
    state.analysisGen.set(key, (state.analysisGen.get(key) || 0) + 1);
    state.analyzing.delete(key);
    return state.analysisGen.get(key);
  };

  let saveTimer = 0;
  const saveDraft = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persist, 400);
  };
  let savedAt = draft?.savedAt || 0;
  const persist = () => {
    clearTimeout(saveTimer);
    savedAt = storeDraft(item, state.values, { step, stepTitle: steps().find((s) => s.key === step)?.title || "" }, owner) || savedAt;
    const note = bodyEl.querySelector("#savedNote");
    if (note) note.textContent = savedText(savedAt);
  };
  // A pending write must never bring back a draft that was just removed.
  const dropDraft = () => {
    clearTimeout(saveTimer);
    clearDraft(item, owner);
  };
  // While sending, the form is frozen (one payload per submission key). After
  // a «fixed price no longer available» refusal it stays closed.
  let submitting = false;
  let checkingBeforeSubmit = false;
  let pricingBlocked = false;
  let priceCheckState = pricing() || fixedOnly ? "checking" : "not_required";
  let priceCheckGeneration = 0;
  const isBusy = () => submitting || checkingBeforeSubmit;
  // What is on screen depends on the answers: the questions AND the upload slots.
  const visibleSignature = () => [...answerRequirements().map((requirement) => requirement.id), "|", ...slots().map((slot) => slot.key)].join(",");

  // ---- the steps of this request, in the order the customer has things to hand
  const questionsFirst = !needsGuarantor && !egyptMode;
  const steps = () => {
    const shared = slots().some((slot) => slot.travelerIndex === null);
    return [
      ...(onEditPackage ? [{ key: "package", title: egyptMode ? "طريقة الدخول" : "نوع العمرة" }] : []),
      ...(questionsFirst && answerRequirements().length ? [{ key: "answers", title: "تفاصيل الطلب" }] : []),
      ...(maxTravelers > 1 ? [{ key: "count", title: needsGuarantor ? "كم عدد المعتمرين؟" : "كم عدد المسافرين؟" }] : []),
      { key: "travelers", title: needsGuarantor ? "جوازات المعتمرين" : "بيانات المسافرين" },
      ...(egyptMode ? [{ key: "route", title: egyptMode === "AIR" ? "الرحلة والتذكرة" : "المعبر والتذكرة" }] : []),
      ...(needsGuarantor || shared ? [{ key: "documents", title: needsGuarantor ? "الضامن" : "مستندات الطلب" }] : []),
      { key: "contact", title: needsGuarantor ? "السفر والتواصل" : "كيف نتواصل معك؟" },
      { key: "review", title: "المراجعة والإرسال" },
    ];
  };
  const firstStep = () => steps().find((s) => s.key !== "package").key;
  let step = restored && steps().some((s) => s.key === draft.step && s.key !== "package") ? draft.step : firstStep();
  let person = 0;
  const done = new Set(["package"]);
  if (restored) for (const s of steps()) { if (s.key === step) break; done.add(s.key); }

  bodyEl.innerHTML = `
    <div class="intake intake-single">
      <div id="stepPhoto" hidden></div>
      <div class="nx-flow">
        <div id="railMount" class="nx-rail-mount"></div>
        <div class="nx-flow-main">
          <div id="stepHead"></div>
          ${selection && showSelection ? `<section class="selection-card"><h3>${icon("check-circle", { size: 18 })} اختيارك</h3><p>${esc(selection.summary)}</p></section>` : ""}
          <div id="stepIntro">
            ${restored ? `<p class="info-note" id="draftNote">${icon("info", { size: 18 })} أعدنا ما كتبته سابقًا. الملفات تُختار من جديد لأننا لا نحفظها على الهاتف. <button type="button" class="link-btn" id="discardDraftBtn">ابدأ من جديد</button></p>` : ""}
            ${customer ? "" : `<p class="field-hint">لديك حساب؟ <button type="button" class="link-btn" id="loginForDraftBtn">سجّل الدخول</button> أو أكمل كزائر.</p>`}
          </div>
          <div id="stepBody" class="nx-step-body"></div>
          <p class="step-errors" id="stepErrors" role="alert" hidden></p>
        </div>
      </div>
      <div class="nx-actions" id="stepActions"></div>
    </div>`;

  const stepBody = bodyEl.querySelector("#stepBody");
  const stepErrors = bodyEl.querySelector("#stepErrors");
  const stepActions = bodyEl.querySelector("#stepActions");

  bodyEl.querySelector("#discardDraftBtn")?.addEventListener("click", () => {
    if (isBusy() || !confirmDialog("حذف ما كتبته والبدء من جديد؟")) return;
    dropDraft();
    revokeAllPreviews();
    renderIntakeScreen({ bodyEl, setTitle, item, allowMultipleTravelers, selection, fallbackRequirementsItem, initialTravelers, showSelection, requireChecklist, umrahSteps, onEditPackage, onController, onBusyChange });
  });

  bodyEl.querySelector("#loginForDraftBtn")?.addEventListener("click", () => { syncData(); persist(); go("login", { returnTo: item }, { title: "تسجيل الدخول", tab: "account" }); });

  function showErrors(messages) {
    stepErrors.hidden = !messages.length;
    stepErrors.innerHTML = messages.map((message) => `<span>${esc(message)}</span>`).join("");
    if (messages.length) stepErrors.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  // ---- reading the visible fields back into state
  function syncData() {
    const read = (name) => stepBody.querySelector(`[name="${name}"]`)?.value ?? "";
    if (!stepBody.querySelector('[name="name"]')) return;
    state.values.name = read("name").trim();
    state.values.phone = read("phone").trim();
    if (needsGuarantor) {
      state.values.guarantorPhone = read("guarantorPhone").trim();
      state.values.preferredTravelDate = read("preferredTravelDate").trim();
      state.values.guarantors = state.values.guarantors.map((guarantor, index) => (stepBody.querySelector(`[name="g_name_${index}"]`) ? {
        fullName: read(`g_name_${index}`).trim(),
        phone: index === 0 ? state.values.guarantorPhone : read(`g_phone_${index}`).trim(),
        iqamaNumber: read(`g_iqama_${index}`).trim(),
        iqamaExpiry: read(`g_expiry_${index}`),
      } : guarantor));
    }
    if (egyptMode === "AIR") {
      state.values.departureCity = read("departureCity").trim();
      state.values.arrivalAirport = read("arrivalAirport").trim();
      state.values.flightChoice = stepBody.querySelector('[name="flightChoice"]:checked')?.value || "";
      state.values.ticketDate = read("ticketDate").trim();
    } else if (egyptMode === "BORDER") {
      state.values.entryPort = read("entryPort").trim();
      state.values.busTicket = Boolean(stepBody.querySelector('[name="busTicket"]')?.checked);
      state.values.busCity = read("busCity").trim();
      state.values.ticketDate = read("ticketDate").trim();
    }
    if (egyptMode && stepBody.querySelector('[name="email"]')) state.values.email = read("email").trim();
    state.values.travelers = state.values.travelers.map((traveler, index) => ({
      ...traveler,
      ...(egyptMode ? { passportNo: read(`t_passport_${index}`).trim().toUpperCase(), birthDate: read(`t_birth_${index}`) } : {}),
      fullName: stepBody.querySelector(`[name="t_name_${index}"]`) ? read(`t_name_${index}`).trim() : traveler.fullName || "",
      ...(stepBody.querySelector(`[name="t_guarantor_${index}"]`)
        ? { guarantorIndex: read(`t_guarantor_${index}`) === "" ? undefined : Number(read(`t_guarantor_${index}`)) }
        : {}),
    }));
    if (stepBody.querySelector('[name="notes"]')) state.values.notes = read("notes");
    const raw = {};
    for (const requirement of requirements) {
      if (requirement.type === "DOCUMENT") continue;
      const el = stepBody.querySelector(`[name="req_${requirement.id}"]`);
      if (el) raw[requirement.id] = el.value;
      else if (state.values.answers[requirement.id] !== undefined) raw[requirement.id] = state.values.answers[requirement.id];
    }
    state.values.answers = collectAnswers(requirements, raw);
    saveDraft();
  }

  function passportSlotRow(slot, label) {
    const file = state.files.get(slot.key);
    const quality = state.quality.get(slot.key);
    const preview = state.previews.get(slot.key);
    const requirement = slot.requirement;
    return `
      <div class="slot passport-slot ${file ? "slot-ok" : ""}" data-slot="${esc(slot.key)}">
        <div class="slot-main">
          <b>${esc(label)}${requirement.required ? ' <i class="req-star">*</i>' : ' <small>(اختياري)</small>'}</b>
          <span class="field-hint">صفحة البيانات كاملة (التي فيها صورتك)، واضحة ودون انعكاس ضوء.</span>
          ${preview ? `<img class="passport-preview" src="${esc(preview)}" alt="معاينة صورة الجواز">` : file ? `<span class="slot-file">${icon("document", { size: 14 })} ${esc(file.name)} · ${formatBytes(file.size)}</span>` : ""}
          ${quality?.warnings?.length ? `<div class="quality-warnings" role="status"><b>ملاحظات على الصورة</b><ul>${quality.warnings.map((code) => `<li>${esc(QUALITY_MESSAGES[code] || "")}</li>`).join("")}</ul><small>يمكنك إعادة التصوير، أو إرسالها كما هي وسيراجعها الموظف.</small></div>` : file ? `<span class="slot-file slot-file-ok">${icon("check", { size: 14 })} الصورة جاهزة للإرسال</span>` : ""}
          <span class="field-error slot-error" hidden></span>
          <span class="field-hint slot-checking" hidden>جارٍ فحص الصورة…</span>
        </div>
        <div class="slot-actions passport-actions">
          <label class="chip-btn slot-pick">${icon("camera", { size: 16 })}<span>${file ? "إعادة التصوير" : "تصوير الجواز"}</span>
            <input type="file" class="sr-only" accept="image/*" capture="environment" data-slot-input="${esc(slot.key)}" data-capture="CAMERA" aria-label="تصوير ${esc(slot.label)}">
          </label>
          <label class="chip-btn slot-pick">${icon("upload", { size: 16 })}<span>${file ? "استبدال" : "رفع صورة الجواز"}</span>
            <input type="file" class="sr-only" accept="image/jpeg,image/png,image/webp,.pdf" data-slot-input="${esc(slot.key)}" data-capture="UPLOAD" aria-label="رفع ${esc(slot.label)}">
          </label>
          ${file ? `<button type="button" class="chip-btn slot-remove" data-slot-remove="${esc(slot.key)}">${icon("close", { size: 14 })}<span>إزالة</span></button>` : ""}
        </div>
      </div>`;
  }

  function slotRow(slot, label = slot.requirement.name) {
    if (egyptMode && isPassportSlot(slot)) return passportSlotRow(slot, label);
    const file = state.files.get(slot.key);
    const requirement = slot.requirement;
    return `
      <div class="slot ${file ? "slot-ok" : ""}" data-slot="${esc(slot.key)}">
        <div class="slot-main">
          <b>${esc(label)}${requirement.required ? ' <i class="req-star">*</i>' : ' <small>(اختياري)</small>'}</b>
          ${requirement.description ? `<span class="field-hint">${esc(requirement.description)}</span>` : ""}
          ${state.previews.get(slot.key) ? `<img class="slot-preview" src="${esc(state.previews.get(slot.key))}" alt="معاينة ${esc(label)}">` : ""}
          <span class="slot-file">${file ? `${icon("check", { size: 14 })} ${esc(file.name)} · ${formatBytes(file.size)}` : "صورة واضحة أو PDF"}</span>
          <span class="field-error slot-error" hidden></span>
        </div>
        <div class="slot-actions">
          <label class="chip-btn slot-pick">${icon("camera", { size: 18 })}<span>${file ? "إعادة التصوير" : "تصوير"}</span>
            <input type="file" class="sr-only" accept="image/*" capture="environment" data-slot-input="${esc(slot.key)}" data-capture="CAMERA" aria-label="تصوير ${esc(slot.label)}">
          </label>
          <label class="chip-btn slot-pick">${icon("upload", { size: 18 })}<span>${file ? "تغيير" : "اختيار صورة أو ملف"}</span>
            <input type="file" class="sr-only" accept="${requirement.allowedMimeTypes?.length ? esc(requirement.allowedMimeTypes.join(",")) : ALLOWED_DOC_ACCEPT}" data-slot-input="${esc(slot.key)}" aria-label="${esc(slot.label)}">
          </label>
          ${file ? `<button type="button" class="chip-btn slot-remove" data-slot-remove="${esc(slot.key)}">${icon("close", { size: 14 })}<span>إزالة</span></button>` : ""}
        </div>
      </div>`;
  }

  function travelerCard(traveler, index, list) {
    const own = list.filter((slot) => slot.travelerIndex === index);
    const canRemove = index > 0 && state.values.travelers.length > 1;
    return `
      <fieldset class="traveler-card" data-traveler="${index}" ${index === person ? "" : "hidden"}>
        <legend>${travelerWord} ${index + 1}</legend>
        <p class="field-hint">${needsGuarantor ? "صوّر صفحة الجواز التي فيها الصورة. أبعدها عن الضوء المباشر حتى لا يظهر لمعان." : "اكتب البيانات كما في الجواز تمامًا."}</p>
        ${canRemove ? `<button type="button" class="link-btn traveler-remove" data-remove-traveler="${index}">${icon("close", { size: 14 })} إزالة</button>` : ""}
        <div data-saved-picker></div>
        <label class="field">
          <span>الاسم كما في جواز السفر *</span>
          <input name="t_name_${index}" value="${esc(traveler.fullName || "")}" autocomplete="off">
        </label>
        ${egyptMode ? `<label class="field"><span>رقم الجواز *</span><input name="t_passport_${index}" value="${esc(traveler.passportNo || "")}" dir="ltr" autocapitalize="characters" autocomplete="off" maxlength="40" required></label><label class="field"><span>تاريخ الميلاد *</span><input name="t_birth_${index}" type="date" max="${new Date().toISOString().slice(0,10)}" value="${esc(traveler.birthDate || "")}" required></label><p class="field-hint">راجع البيانات كما تظهر في جواز السفر.</p>` : ""}
        ${own.map((slot) => slotRow(slot)).join("")}
      </fieldset>`;
  }

  // Umrah: one card per guarantor (name, iqama number and expiry, the
  // residence permit) with how many pilgrims it covers (≤ 7).
  function guarantorCard(guarantor, index, list) {
    const counts = pilgrimCounts(state.values.guarantors.length, state.values.travelers);
    const over = counts[index] > MAX_PILGRIMS_PER_GUARANTOR;
    return `
      <fieldset class="traveler-card guarantor-card" data-guarantor="${index}">
        <legend>الضامن ${index + 1}</legend>
        ${index > 0 ? `<button type="button" class="link-btn traveler-remove" data-remove-guarantor="${index}">${icon("close", { size: 14 })} إزالة</button>` : ""}
        <p class="field-hint${over ? " field-error" : ""}" data-guarantor-count="${index}" role="status">يكفل ${arabicNumber(counts[index])} من ${arabicNumber(MAX_PILGRIMS_PER_GUARANTOR)} معتمرين</p>
        <label class="field"><span>اسم الضامن كما في الإقامة *</span><input name="g_name_${index}" value="${esc(guarantor.fullName || "")}" autocomplete="off"></label>
        ${index === 0
          ? `<label class="field"><span>رقم هاتف الضامن (إلزامي)</span><input name="guarantorPhone" type="tel" required inputmode="tel" dir="ltr" value="${esc(state.values.guarantorPhone || "")}" autocomplete="off"></label>`
          : `<label class="field"><span>رقم هاتف الضامن (اختياري)</span><input name="g_phone_${index}" type="tel" inputmode="tel" dir="ltr" value="${esc(guarantor.phone || "")}" autocomplete="off"></label>`}
        <div class="field-row">
          <label class="field"><span>رقم الإقامة *</span><input name="g_iqama_${index}" inputmode="numeric" dir="ltr" maxlength="14" value="${esc(guarantor.iqamaNumber || "")}" autocomplete="off" placeholder="2xxxxxxxxx"></label>
          <label class="field"><span>تاريخ انتهاء الإقامة *</span><input name="g_expiry_${index}" type="date" min="${new Date().toISOString().slice(0, 10)}" value="${esc(guarantor.iqamaExpiry || "")}"></label>
        </div>
        ${list.filter((slot) => slot.guarantorIndex === index).map((slot) => slotRow(slot)).join("")}
      </fieldset>`;
  }

  // Fixed price: the final total, how it is made up and when it is paid,
  // and an explicit confirmation. Accepting it here is the price approval;
  // no second approval follows.
  function totalReviewHtml() {
    const current = pricing();
    if (!current) return "";
    const summary = fixedTotalSummary(current, state.values.travelers.length);
    return `
      <section class="form-section nx-review nx-total review total-review" id="fixedTotalReview" data-step="review" aria-labelledby="fixedTotalTitle">
        <h3 id="fixedTotalTitle">الإجمالي النهائي</h3>
        <div class="review-row"><span>${current.priceUnit === "PER_TRAVELER"
          ? `<bdi>${esc(summary.unitPriceText)}</bdi> × ${summary.units} ${needsGuarantor ? (summary.units === 1 ? "معتمر" : "معتمرين") : summary.units === 1 ? "مسافر" : "مسافرين"}`
          : "سعر ثابت للطلب"}</span><b id="fixedTotalAmount"><bdi>${esc(summary.totalText)}</bdi></b></div>
        ${summary.sdgAmountText ? `<p class="field-hint" id="fixedTotalSdg">ما يعادل <bdi>${esc(summary.sdgAmountText)}</bdi> بسعر الصرف المعتمد من الوكالة</p>`
          : summary.sdgText ? `<p class="field-hint" id="fixedTotalSdg">${esc(summary.sdgText)}</p>` : ""}
        <p class="field-hint">${esc(summary.payment)}</p>
        <label class="confirm-check"><input type="checkbox" id="confirmTotal"> <span>أؤكد طلبي بإجمالي <bdi>${esc(summary.totalText)}</bdi>.</span></label>
      </section>`;
  }

  function renderForm() {
    const v = state.values;
    const list = slots();
    const shared = list.filter((slot) => slot.travelerIndex === null);
    const fixed = Boolean(pricing());
    const questionsHtml = answerRequirements().length ? `
        <section class="form-section" id="answersSection" data-step="${questionsFirst ? "answers" : "contact"}">
          <h3>معلومات يطلبها فريق الوكالة</h3>
          ${answerRequirements().map((requirement) => answerInput(requirement, v.answers[requirement.id])).join("")}
        </section>` : "";
    stepBody.innerHTML = `
      ${questionsFirst ? questionsHtml : ""}
      ${maxTravelers > 1 ? `<section class="form-section" id="countSection" data-step="count">${countHtml({ label: needsGuarantor ? "عدد المعتمرين" : "عدد المسافرين", value: v.travelers.length, min: 1, max: maxTravelers, esc, hint: needsGuarantor ? `كل ضامن يكفل حتى ${arabicNumber(MAX_PILGRIMS_PER_GUARANTOR)} معتمرين.` : "" })}${tipHtml(needsGuarantor ? "جهّز جواز سفر لكل معتمر." : "جهّز جواز سفر لكل مسافر.")}</section>` : ""}
      <section class="form-section" id="travelersSection" data-step="travelers">
        <div id="travelersBox">${v.travelers.map((traveler, index) => travelerCard(traveler, index, list)).join("")}</div>
        <p class="document-privacy-note">${icon("shield-check", { size: 18 })}<span>نستخدم المستندات لتنفيذ هذا الطلب، ويقتصر الوصول عليها على الموظفين المخولين.</span></p>
        ${v.travelers.length < maxTravelers && person === v.travelers.length - 1 ? `<button type="button" class="secondary add-traveler" id="addTravelerBtn">${icon("plus", { size: 18 })} أضف ${travelerWord === "المعتمر" ? "معتمرًا" : "مسافرًا"}</button>` : ""}
      </section>
      ${egyptMode === "AIR" ? `
        <section class="form-section" id="egyptRouteSection" data-step="route">
          <div class="field-row">
            <label class="field"><span>جهة القدوم *</span><input name="departureCity" maxlength="80" value="${esc(v.departureCity || "")}"></label>
            <label class="field"><span>مطار الوصول *</span><input name="arrivalAirport" maxlength="80" value="${esc(v.arrivalAirport || "")}"></label>
          </div>
          <p class="field-hint">عدّلهما إن كانت رحلتك من مكان آخر.</p>
        </section>
        <section class="form-section" id="egyptFlightSection" data-step="route">
          <fieldset class="choice-group">
            <legend>هل ترغب في حجز تذكرة الطيران عبر نسائم الحرمين؟</legend>
            <label class="choice-row"><input type="radio" name="flightChoice" value="REQUEST" ${v.flightChoice === "REQUEST" ? "checked" : ""}> <span>نعم، أريد الحجز عبر نسائم <small>(يُرسل طلب منفصل وتتواصل معك الوكالة بالسعر)</small></span></label>
            <label class="choice-row"><input type="radio" name="flightChoice" value="BOOKED" ${v.flightChoice === "BOOKED" ? "checked" : ""}> <span>حجزت تذكرتي بالفعل</span></label>
            <label class="choice-row"><input type="radio" name="flightChoice" value="LATER" ${v.flightChoice === "LATER" ? "checked" : ""}> <span>لاحقًا</span></label>
          </fieldset>
          <label class="field" data-ticket-date ${v.flightChoice === "REQUEST" ? "" : "hidden"}><span>تاريخ السفر *</span><input name="ticketDate" type="date" min="${new Date().toISOString().slice(0, 10)}" value="${esc(v.ticketDate || "")}"></label>
          <p class="field-hint">الموافقة الأمنية لا تتطلب شراء التذكرة من نسائم.</p>
        </section>` : egyptMode === "BORDER" ? `
        <section class="form-section" id="egyptRouteSection" data-step="route">
          <label class="field"><span>منفذ الدخول *</span><input name="entryPort" maxlength="80" value="${esc(v.entryPort || "")}" placeholder="اسم المنفذ البري"></label>
          <label class="confirm-check"><input type="checkbox" name="busTicket" ${v.busTicket ? "checked" : ""}> <span>أريد أيضًا تذكرة باص عبر نسائم <small>(تتواصل معك الوكالة بالسعر)</small></span></label>
          <div data-ticket-date ${v.busTicket ? "" : "hidden"}>
            <label class="field"><span>مدينة المغادرة *</span><input name="busCity" maxlength="80" value="${esc(v.busCity || "")}"></label>
            <label class="field"><span>تاريخ السفر *</span><input name="ticketDate" type="date" min="${new Date().toISOString().slice(0, 10)}" value="${esc(v.ticketDate || "")}"></label>
          </div>
        </section>` : ""}
      ${needsGuarantor || shared.length ? `
        <section class="form-section" id="${needsGuarantor ? "umrahContactsSection" : "sharedDocsSection"}" data-step="documents">
          ${needsGuarantor ? guarantorHint() : ""}
          ${shared.filter((slot) => !Number.isInteger(slot.guarantorIndex)).map((slot) => slotRow(slot)).join("")}
          ${needsGuarantor ? `${v.guarantors.map((guarantor, index) => guarantorCard(guarantor, index, list)).join("")}
          <button type="button" class="secondary add-traveler" id="addGuarantorBtn">${icon("plus", { size: 18 })} أضف ضامنًا</button>
          ${v.guarantors.length > 1 ? `<div class="nx-stack" id="guarantorAssign"><h3>من يكفل كل معتمر؟</h3>${v.travelers.map((traveler, index) => `<label class="field"><span>${esc(traveler.fullName || `المعتمر ${index + 1}`)} *</span><select name="t_guarantor_${index}" data-guarantor-select><option value="">اختر الضامن</option>${v.guarantors.map((guarantor, at) => `<option value="${at}" ${traveler.guarantorIndex === at ? "selected" : ""}>${esc(guarantor.fullName || `الضامن ${at + 1}`)}</option>`).join("")}</select></label>`).join("")}</div>` : ""}` : ""}
        </section>` : ""}
      ${needsGuarantor ? `
        <section class="form-section" id="umrahTravelSection" data-step="contact">
          <label class="field"><span>تاريخ السفر المفضل${travelDateRequired ? " *" : " (اختياري)"}</span><input name="preferredTravelDate" type="date" min="${new Date().toISOString().slice(0, 10)}" value="${esc(v.preferredTravelDate || "")}"${travelDateRequired ? " required" : ""}></label>
          <p class="field-hint" id="umrahTravelDateNote">${UMRAH_TRAVEL_DATE_NOTE}</p>
        </section>` : ""}
      <section class="form-section" id="contactSection" data-step="contact">
        <label class="field"><span>${needsGuarantor ? "اسم مقدم الطلب *" : "اسمك *"}</span><input name="name" value="${esc(v.name)}" autocomplete="name"></label>
        <label class="field"><span>رقم هاتفك (واتساب) *</span><input name="phone" inputmode="tel" dir="ltr" value="${esc(v.phone)}" autocomplete="tel"></label>
        <p class="field-hint">بهذا الرقم تتابع طلبك برمز تحقق عبر واتساب، دون حساب.</p>
        ${egyptMode ? `<label class="field"><span>البريد الإلكتروني (لإرسال إيصال السداد)</span><input name="email" type="email" inputmode="email" dir="ltr" autocomplete="email" maxlength="200" value="${esc(v.email || "")}"></label>
        <p class="field-hint">اختياري. يصلك إيصال السداد عليه بعد تأكيد الدفع، ويبقى متاحًا في صفحة الطلب.</p>` : ""}
      </section>
      ${questionsFirst ? "" : questionsHtml}
      ${fixed ? "" : `
        <section class="form-section" data-step="contact">
          <label class="field"><span>ملاحظات (اختياري)</span><textarea name="notes" rows="3">${esc(v.notes)}</textarea></label>
          <p class="field-hint">السعر النهائي وتعليمات الدفع تصلك بعد مراجعة الوكالة.</p>
        </section>`}
      <section class="form-section" id="umrahReview" data-step="review" aria-label="مراجعة الطلب"></section>
      ${totalReviewHtml()}
      <div id="uploadProgressWrap" class="upload-progress-wrap" role="progressbar" aria-label="رفع المستندات" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" hidden>
        <div class="upload-progress-bar"><div id="uploadProgressFill" class="upload-progress-fill"></div></div>
        <span id="uploadProgressLabel">0%</span>
      </div>`;
    stepBody.dataset.visible = visibleSignature();
    applyStep();
    renderActions();
  }

  // Price verification never uses cached values. A failed check keeps the
  // confirmation button disabled and offers a manual retry without erasing
  // travelers, uploaded document selections or draft answers.
  async function refreshPrice() {
    if (submitting || pricingBlocked) return false;
    const generation = ++priceCheckGeneration;
    priceCheckState = "checking";
    renderActions();
    try {
      const source = isUmrahPackage(item)
        ? { packages: await loadPackages() }
        : { catalog: await loadCatalog({ fresh: true }) };
      const latest = findFreshPricedItem(item, source);
      const verdict = assessLiveFixedPrice(pricingItem, latest);
      if (generation !== priceCheckGeneration || !bodyEl.isConnected) return false;
      if (verdict.status === "UNAVAILABLE") {
        pricingBlocked = true;
        priceCheckState = "unavailable";
        showErrors(["لم يعد السعر الثابت لهذا الخيار متاحًا. لم يتم إرسال أي طلب. ارجع لاختيار خدمة أخرى."]);
        renderActions();
        return false;
      }
      if (verdict.status === "CHANGED") {
        pricingItem = latest;
        priceCheckState = "changed";
        renderForm(); // resets the old total-confirmation checkbox
        showErrors(["تغيّر السعر أو شروط الدفع. راجع الإجمالي الجديد وأكّده مرة أخرى قبل الإرسال."]);
        return false;
      }
      priceCheckState = "verified";
      showErrors([]);
      renderActions();
      return true;
    } catch {
      if (generation !== priceCheckGeneration || !bodyEl.isConnected) return false;
      priceCheckState = "failed";
      renderActions();
      showErrors(["تعذر تحديث السعر من الخادم. لم يتم إرسال الطلب؛ تحقق من الاتصال ثم اضغط إعادة المحاولة."]);
      return false;
    }
  }

  // ---- moving between the steps. Every field stays in the form; a step only
  // shows its own part, so nothing typed and no file picked is lost.
  function guarantorHint() {
    const { travelers, guarantors } = state.values;
    const capacity = guarantors.length * MAX_PILGRIMS_PER_GUARANTOR;
    if (travelers.length > capacity) return `<p class="info-note" id="guarantorShort">معك ${arabicNumber(travelers.length)} معتمرين، والضامن الواحد يكفل ${arabicNumber(MAX_PILGRIMS_PER_GUARANTOR)}. أضف ضامنًا آخر للباقين. بيانات من سبق إدخالهم محفوظة كما هي.</p>`;
    return `<p class="field-hint">الضامن مقيم في السعودية. نحتاج هاتفه وصورة إقامته سارية. يكفل حتى ${arabicNumber(MAX_PILGRIMS_PER_GUARANTOR)} معتمرين.</p>`;
  }
  function reviewHtml() {
    const v = state.values;
    const list = slots();
    const block = (key, title, rows) => `<section class="nx-review" data-review="${key}"><div class="nx-review-head"><h3>${esc(title)}</h3><button type="button" class="link-btn" data-go-step="${key}">تعديل<span class="sr-only"> ${esc(title)}</span></button></div><dl>${rows.map(([term, value]) => `<div><dt>${esc(term)}</dt><dd><bdi>${esc(value || "—")}</bdi></dd></div>`).join("")}</dl></section>`;
    const files = (own) => (own.length ? own.map((slot) => [slot.requirement.name, state.files.get(slot.key)?.name || (slot.requirement.required ? "لم يُرفق" : "بلا")]) : []);
    const has = (key) => steps().some((s) => s.key === key);
    const flight = { REQUEST: "احجزوها لي", BOOKED: "حجزتها بالفعل", LATER: "لاحقًا" };
    return `
      ${has("package") ? block("package", egyptMode ? "طريقة الدخول" : "النوع", [["الاختيار", selection?.summary ? selection.summary.replace(/^الباقة المختارة: /, "") : item.name]]) : ""}
      ${has("answers") ? block("answers", "تفاصيل الطلب", answerRequirements().map((r) => [r.name, selectOptions(r.options).find((o) => o.value === String(v.answers[r.id]))?.label ?? { true: "نعم", false: "لا" }[String(v.answers[r.id])] ?? v.answers[r.id]])) : ""}
      ${block("travelers", `${needsGuarantor ? "المعتمرون" : "المسافرون"} (${arabicNumber(v.travelers.length)})`, v.travelers.flatMap((traveler, index) => [[`${travelerWord} ${arabicNumber(index + 1)}`, [traveler.fullName, egyptMode ? traveler.passportNo : ""].filter(Boolean).join(" · ")], ...files(list.filter((slot) => slot.travelerIndex === index))]))}
      ${has("route") ? block("route", "الرحلة", egyptMode === "AIR" ? [["من", v.departureCity], ["إلى", v.arrivalAirport], ["التذكرة", flight[v.flightChoice]], ...(v.flightChoice === "REQUEST" ? [["تاريخ السفر", v.ticketDate]] : [])] : [["المعبر", v.entryPort], ["تذكرة باص", v.busTicket ? `${v.busCity} · ${v.ticketDate}` : "لا"]]) : ""}
      ${has("documents") ? block("documents", needsGuarantor ? `الضامن (${arabicNumber(v.guarantors.length)})` : "المستندات", [
        ...(needsGuarantor ? v.guarantors.flatMap((guarantor, index) => [[guarantor.fullName || `الضامن ${index + 1}`, `${arabicNumber(pilgrimCounts(v.guarantors.length, v.travelers)[index])} معتمرين`], ...files(list.filter((slot) => slot.guarantorIndex === index))]) : []),
        ...(needsGuarantor ? [["هاتف الضامن", v.guarantorPhone]] : []),
        ...files(list.filter((slot) => slot.travelerIndex === null && !Number.isInteger(slot.guarantorIndex)))]) : ""}
      ${block("contact", "التواصل", [["الاسم", v.name], ["الهاتف", v.phone], ...(needsGuarantor ? [["تاريخ السفر", v.preferredTravelDate || "غير محدد"]] : [])])}`;
  }
  function applyStep({ focus = false } = {}) {
    const list = steps();
    if (!list.some((s) => s.key === step)) step = firstStep();
    person = Math.min(person, state.values.travelers.length - 1);
    const many = state.values.travelers.length > 1;
    const ordinal = `${travelerWord} ${arabicNumber(person + 1)}`;
    bodyEl.querySelector("#railMount").innerHTML = railHtml(list, step, done, esc);
    bodyEl.querySelector("#stepHead").innerHTML = stepHeadHtml(list, step, esc, {
      title: step === "travelers" ? (needsGuarantor ? (many ? `جواز ${ordinal}` : "جواز المعتمر") : many ? `بيانات ${ordinal}` : "بيانات المسافر") : "",
      sub: step === "travelers" && many ? `${ordinal} من ${arabicNumber(state.values.travelers.length)}` : "",
      hint: step === "review" ? "راجع كل شيء، ثم أرسل. يمكنك تعديل أي جزء." : "",
    });
    bodyEl.querySelector("#stepIntro").hidden = step !== firstStep();
    // The photograph belongs to the light pages; a page of fields needs the room.
    const photo = bodyEl.querySelector("#stepPhoto");
    if (step === "count" && !photo.innerHTML) photo.innerHTML = stepPhotoHtml(needsGuarantor ? "step-umrah" : egyptMode ? "place-egypt" : "card-visas");
    photo.hidden = step !== "count" || !photo.innerHTML;
    stepBody.dataset.step = step;
    stepBody.querySelectorAll(":scope > [data-step]").forEach((section) => { section.hidden = section.dataset.step !== step; });
    stepBody.querySelectorAll("[data-traveler]").forEach((card) => { card.hidden = Number(card.dataset.traveler) !== person; });
    const add = stepBody.querySelector("#addTravelerBtn");
    if (add) add.hidden = person !== state.values.travelers.length - 1;
    if (step === "review") stepBody.querySelector("#umrahReview").innerHTML = reviewHtml();
    enterStep(bodyEl, { focus });
    if (step === "travelers") savedTravelerPicker(stepBody.querySelector(`[data-traveler="${person}"] [data-saved-picker]`), stepBody, { fullName: `t_name_${person}`, passportNo: `t_passport_${person}`, birthDate: `t_birth_${person}` });
  }
  function moveTo(key, index = 0) {
    if (isBusy()) return;
    if (key === "package") { persist(); onEditPackage?.(); return; }
    step = key;
    person = index;
    showErrors([]);
    persist();
    renderForm();
    applyStep({ focus: true });
    stepBody.classList.remove("nx-step-in");
    void stepBody.offsetWidth;
    stepBody.classList.add("nx-step-in");
  }
  function stepProblems() {
    const v = state.values;
    const own = (keep) => validateSlots(slots().filter(keep), state.files).map((problem) => problem.message);
    if (step === "answers") return missingAnswers(requirements, v.answers).filter((m) => answerRequirements().some((r) => r.id === m.key)).map((m) => m.message);
    if (step === "travelers") {
      return [
        ...Object.entries(validateTravelers(v.travelers)).filter(([index]) => Number(index) === person).map(([, message]) => message),
        ...(egyptMode ? validateEgyptTravelers(v.travelers).filter((p) => p.index === person).map((p) => p.message) : []),
        ...(state.analyzing.size ? ["انتظر انتهاء فحص صورة الجواز ثم تابع."] : own((slot) => slot.travelerIndex === person)),
      ];
    }
    if (step === "route") return [...validateEgyptRoute(egyptMode, v), ...validateEgyptTicket(egyptMode, v)];
    if (step === "documents") return [...(needsGuarantor ? [...validateUmrahContacts(v), ...validateGuarantors(v.guarantors, v.travelers)] : []), ...own((slot) => slot.travelerIndex === null)];
    if (step === "contact") {
      return [
        ...(needsGuarantor ? validateUmrahTravelDate(v.preferredTravelDate, travelDateRequired) : []),
        ...Object.values(validateContact({ name: v.name, phone: v.phone })),
        ...(egyptMode && v.email && !EMAIL_PATTERN.test(v.email) ? ["البريد الإلكتروني غير صالح؛ صحّحه أو اتركه فارغًا."] : []),
        ...(questionsFirst ? [] : missingAnswers(requirements, v.answers).filter((m) => answerRequirements().some((r) => r.id === m.key)).map((m) => m.message)),
      ];
    }
    return [];
  }
  function next() {
    if (isBusy()) return;
    syncData();
    const problems = stepProblems();
    showErrors(problems);
    if (problems.length) return;
    if (step === "travelers" && person < state.values.travelers.length - 1) { moveTo("travelers", person + 1); return; }
    done.add(step);
    const list = steps();
    moveTo(list[list.findIndex((s) => s.key === step) + 1].key);
  }
  /** One page back inside the form; the package choice or false from its first page. */
  function previous() {
    if (isBusy()) return true;
    syncData();
    if (step === "travelers" && person > 0) { moveTo("travelers", person - 1); return true; }
    const list = steps();
    const before = list[list.findIndex((s) => s.key === step) - 1];
    if (!before) { persist(); return false; }
    moveTo(before.key, before.key === "travelers" ? state.values.travelers.length - 1 : 0);
    return true;
  }
  if (!onController) setBackInterceptor(previous);
  onController?.({ back: previous, showDetails: () => { if (!isBusy()) applyStep({ focus: true }); }, step: () => step, isBusy });

  function renderActions() {
    const busy = isBusy();
    stepBody.toggleAttribute("inert", busy);
    const discard = bodyEl.querySelector("#discardDraftBtn");
    if (discard) discard.disabled = busy;
    onBusyChange?.(busy);
    const list = steps();
    const at = list.findIndex((s) => s.key === step);
    // Pages with fields keep the room: the two quieter actions share one line.
    stepActions.dataset.compact = ["count", "review"].includes(step) ? "0" : "1";
    const back = at > 0 ? `<button type="button" class="link-btn nx-prev" id="prevStepBtn" ${busy ? "disabled" : ""}>الخطوة السابقة</button>` : "";
    const extra = `<button type="button" class="secondary nx-later" id="saveLaterBtn" ${busy ? "disabled" : ""}>حفظ ومتابعة لاحقًا</button>${back}<p class="nx-saved" id="savedNote" role="status">${esc(savedText(savedAt))}</p>`;
    if (step !== "review") {
      const title = step === "travelers" && person < state.values.travelers.length - 1 ? `${travelerWord} ${arabicNumber(person + 2)}` : list[at + 1]?.title;
      stepActions.innerHTML = `<button type="button" class="primary" id="nextStepBtn" ${busy ? "disabled" : ""}>${icon("arrow-right", { size: 26 })}<span>التالي: ${esc(title)}</span></button>${extra}`;
      stepActions.querySelector("#nextStepBtn").addEventListener("click", next);
    } else {
      const current = pricing();
      const total = current ? fixedTotalSummary(current, state.values.travelers.length).totalText : "";
      const needsPriceCheck = Boolean(current) || fixedOnly;
      const canConfirm = !busy && !pricingBlocked && (!needsPriceCheck || priceCheckState === "verified" || priceCheckState === "changed");
      const label = current ? `تأكيد الطلب بإجمالي <bdi>${esc(total)}</bdi>` : "إرسال الطلب للوكالة";
      const messages = {
        checking: "جارٍ تحديث السعر…",
        failed: "تعذر تحديث السعر؛ التأكيد متوقف حتى ينجح التحديث.",
        changed: "تغيّر السعر؛ راجع الإجمالي الجديد وأكّده قبل المتابعة.",
        unavailable: "السعر الثابت لم يعد متاحًا لهذا الخيار.",
      };
      stepActions.innerHTML = `
        <button type="button" class="primary" id="nextStepBtn" ${canConfirm ? "" : 'disabled aria-disabled="true"'}>${label}</button>
        ${needsPriceCheck && priceCheckState !== "verified" ? `<p class="nx-saved" role="status" aria-live="polite">${esc(messages[priceCheckState] || "")}</p>` : ""}
        ${needsPriceCheck && (priceCheckState === "failed" || priceCheckState === "changed") && !pricingBlocked ? `<button type="button" class="nx-later" id="retryPriceBtn" ${busy ? "disabled" : ""}>إعادة المحاولة لتحديث السعر</button>` : ""}
        ${extra}`;
      stepActions.querySelector("#nextStepBtn").addEventListener("click", submit);
      stepActions.querySelector("#retryPriceBtn")?.addEventListener("click", refreshPrice);
    }
    stepActions.querySelector("#prevStepBtn")?.addEventListener("click", previous);
    stepActions.querySelector("#saveLaterBtn").addEventListener("click", () => {
      if (isBusy()) return;
      syncData();
      persist();
      toast(state.files.size ? "حفظنا ما كتبته. الملفات تختارها من جديد عند العودة." : "حفظنا ما كتبته. تجده في الرئيسية وفي طلباتي.");
      goToTab("home", "home", { title: "" });
    });
  }
  bodyEl.addEventListener("click", (event) => {
    const jump = event.target.closest?.("[data-go-step]");
    if (!jump || isBusy() || !bodyEl.contains(jump)) return;
    syncData();
    moveTo(jump.dataset.goStep);
  });

  // One set of listeners for the whole form (it is re-drawn in place).
  stepBody.addEventListener("input", (event) => {
    if (isBusy() || event.target.matches?.("[data-slot-input]")) return;
    syncData();
  });
  stepBody.addEventListener("change", (event) => {
    if (isBusy()) return;
    const input = event.target;
    if (input.matches?.("[data-slot-input]")) {
      const slot = slots().find((candidate) => candidate.key === input.dataset.slotInput);
      const file = input.files?.[0];
      if (!slot || !file) return;
      const error = validateFile(file, slot.requirement);
      if (error) {
        const errorEl = input.closest(".slot")?.querySelector(".slot-error");
        if (errorEl) { errorEl.textContent = error; errorEl.hidden = false; }
        input.value = "";
        return;
      }
      syncData();
      if (egyptMode && isPassportSlot(slot)) {
        const row = input.closest(".slot");
        const checking = row?.querySelector(".slot-checking");
        if (checking) checking.hidden = false;
        const capture = input.dataset.capture === "CAMERA" ? "CAMERA" : "UPLOAD";
        const generation = bumpAnalysis(slot.key);
        state.analyzing.add(slot.key);
        analyzePassportFile(file).then((result) => {
          // Only the latest pick for this slot counts, and never mid-send.
          if (state.analysisGen.get(slot.key) !== generation) return;
          state.analyzing.delete(slot.key);
          if (submitting) return;
          if (!result.ok) {
            const errorEl = stepBody.querySelector(`[data-slot="${CSS.escape(slot.key)}"] .slot-error`);
            if (errorEl) { errorEl.textContent = result.error; errorEl.hidden = false; }
            const checkingNow = stepBody.querySelector(`[data-slot="${CSS.escape(slot.key)}"] .slot-checking`);
            if (checkingNow) checkingNow.hidden = true;
            return;
          }
          revokePreview(slot.key);
          state.files.set(slot.key, file);
          state.quality.set(slot.key, { warnings: result.warnings, checks: result.checks, capture, acceptedWithWarnings: result.warnings.length > 0 });
          if (!result.pdf && typeof URL.createObjectURL === "function") state.previews.set(slot.key, URL.createObjectURL(file));
          else state.previews.delete(slot.key);
          renderForm();
        });
        input.value = "";
        return;
      }
      state.files.set(slot.key, file);
      revokePreview(slot.key);
      if (file.type.startsWith("image/") && typeof URL.createObjectURL === "function") state.previews.set(slot.key, URL.createObjectURL(file));
      renderForm();
      return;
    }
    if (input.id === "confirmTotal") return;
    if (input.matches?.("[data-guarantor-select]")) { syncData(); renderForm(); return; }
    if (input.name === "flightChoice" || input.name === "busTicket") {
      syncData();
      const trip = stepBody.querySelector("[data-ticket-date]");
      if (trip) trip.hidden = !egyptTicketWanted(egyptMode, state.values);
      return;
    }
    syncData();
    // An answer can reveal or hide another question (conditional requirements).
    if (visibleSignature() !== stepBody.dataset.visible) {
      const focused = document.activeElement?.getAttribute?.("name");
      renderForm();
      if (focused) stepBody.querySelector(`[name="${CSS.escape(focused)}"]`)?.focus();
    }
  });
  stepBody.addEventListener("click", (event) => {
    if (isBusy()) return;
    const removeFile = event.target.closest?.("[data-slot-remove]");
    if (removeFile) {
      syncData();
      bumpAnalysis(removeFile.dataset.slotRemove);
      state.files.delete(removeFile.dataset.slotRemove);
      state.quality.delete(removeFile.dataset.slotRemove);
      revokePreview(removeFile.dataset.slotRemove);
      renderForm();
      return;
    }
    if (needsGuarantor && event.target.closest?.("#addGuarantorBtn")) {
      syncData();
      // The ones already entered stay with the first guarantor, up to seven;
      // the rest are offered to the new one. The customer can change any.
      const added = state.values.guarantors.length;
      if (added === 1) state.values.travelers = state.values.travelers.map((traveler, index) => ({ ...traveler, guarantorIndex: index < MAX_PILGRIMS_PER_GUARANTOR ? 0 : 1 }));
      state.values.guarantors = [...state.values.guarantors, emptyGuarantor()];
      saveDraft();
      renderForm();
      stepBody.querySelector(`[name="g_name_${state.values.guarantors.length - 1}"]`)?.focus();
      return;
    }
    const removeGuarantor = needsGuarantor ? event.target.closest?.("[data-remove-guarantor]") : null;
    if (removeGuarantor) {
      const index = Number(removeGuarantor.dataset.removeGuarantor);
      syncData();
      const hasFiles = [...state.files.keys()].some((key) => key.endsWith(`::g${index}`));
      if (hasFiles && !confirmDialog(`إزالة الضامن ${index + 1} ومستنداته؟`)) return;
      for (const key of [...state.previews.keys()]) if (key.endsWith(`::g${index}`)) revokePreview(key);
      state.files = removeGuarantorFiles(state.files, index);
      state.values.guarantors = state.values.guarantors.filter((_, position) => position !== index);
      state.values.travelers = travelersAfterGuarantorRemoval(state.values.travelers, index);
      saveDraft();
      renderForm();
      return;
    }
    const count = event.target.closest?.("[data-count]");
    if (count) { syncData(); setCount(state.values.travelers.length + Number(count.dataset.count)); return; }
    if (event.target.closest?.("#addTravelerBtn")) {
      syncData();
      if (state.values.travelers.length >= maxTravelers) return;
      state.values.travelers = [...state.values.travelers, { fullName: "", passportNo: "", nationality: "" }];
      const problems = stepProblems();
      if (problems.length) { state.values.travelers.pop(); showErrors(problems); return; }
      moveTo("travelers", state.values.travelers.length - 1);
      return;
    }
    const remove = event.target.closest?.("[data-remove-traveler]");
    if (remove) {
      const index = Number(remove.dataset.removeTraveler);
      syncData();
      if (dropTraveler(index)) moveTo("travelers", Math.min(index, state.values.travelers.length - 1));
    }
  });

  // Asks first when the person already has something typed or attached.
  function dropTraveler(index) {
    const traveler = state.values.travelers[index];
    const has = traveler.fullName || traveler.passportNo || [...state.files.keys()].some((key) => key.endsWith(`::${index}`));
    if (has && !confirmDialog(`إزالة ${travelerWord} ${index + 1}${traveler.fullName ? ` (${traveler.fullName})` : ""} ومستنداته؟`)) return false;
    state.files = removeTravelerFiles(state.files, index);
    // The quality hints and previews move with their passports.
    for (const key of [...state.previews.keys()]) if (key.endsWith(`::${index}`)) revokePreview(key);
    // Checks still running for this traveler or a later one (whose slots move) are void.
    for (const key of [...state.analysisGen.keys()]) if (Number(String(key).split("::")[1]) >= index) bumpAnalysis(key);
    state.quality = removeTravelerFiles(state.quality, index);
    state.previews = removeTravelerFiles(state.previews, index);
    state.values.travelers = state.values.travelers.filter((_, position) => position !== index);
    saveDraft();
    return true;
  }
  function setCount(count) {
    const now = state.values.travelers.length;
    if (count < 1 || count > maxTravelers || count === now) return;
    if (count < now) { if (!dropTraveler(now - 1)) return; }
    else state.values.travelers = [...state.values.travelers, { fullName: "", passportNo: "", nationality: "" }];
    // With several guarantors a new pilgrim has none yet: it is chosen there.
    done.delete("documents");
    saveDraft();
    renderForm();
    stepBody.querySelector(`[data-count="${count > now ? 1 : -1}"]:not([disabled])`)?.focus();
  }

  function validateAll() {
    syncData();
    return [
      ...Object.values(validateTravelers(state.values.travelers)),
      ...(egyptMode ? validateEgyptTravelers(state.values.travelers).map(p => p.message) : []),
      ...validateEgyptRoute(egyptMode, state.values),
      ...validateEgyptTicket(egyptMode, state.values),
      ...(egyptMode && state.values.email && !EMAIL_PATTERN.test(state.values.email) ? ["البريد الإلكتروني غير صالح؛ صحّحه أو اتركه فارغًا."] : []),
      ...validateSlots(slots(), state.files).map((problem) => problem.message),
      ...(needsGuarantor ? validateUmrahContacts(state.values) : []),
      ...(needsGuarantor ? validateGuarantors(state.values.guarantors, state.values.travelers) : []),
      ...(needsGuarantor ? validateUmrahTravelDate(state.values.preferredTravelDate, travelDateRequired) : []),
      ...Object.values(validateContact({ name: state.values.name, phone: state.values.phone })),
      ...missingAnswers(requirements, state.values.answers).filter((m) => answerRequirements().some((r) => r.id === m.key)).map((m) => m.message),
    ];
  }

  async function submit() {
    if (submitting || checkingBeforeSubmit || pricingBlocked ||
        ((pricing() || fixedOnly) && priceCheckState !== "verified" && priceCheckState !== "changed")) return;
    const messages = validateAll();
    let fixed = pricing() ? fixedTotalSummary(pricing(), state.values.travelers.length) : null;
    if (fixed && !stepBody.querySelector("#confirmTotal")?.checked) messages.push("أكّد الإجمالي النهائي قبل إرسال الطلب.");
    if (state.analyzing.size) messages.push("انتظر انتهاء فحص صورة الجواز ثم أرسل.");
    showErrors(messages);
    if (messages.length) return;
    // Freeze all traveler/total edits while doing the final network check;
    // avoid two simultaneous submissions and stale totals after async work.
    if (fixed || fixedOnly) {
      checkingBeforeSubmit = true;
      stepBody.setAttribute("inert", "");
      renderActions();
      try {
        if (!(await refreshPrice())) return;
      } finally {
        checkingBeforeSubmit = false;
        stepBody.removeAttribute("inert");
        renderActions();
      }
      if (pricingBlocked || !pricing()) return;
      fixed = fixedTotalSummary(pricing(), state.values.travelers.length);
    }

    // An immutable snapshot of what is sent; the form is frozen meanwhile.
    const v = JSON.parse(JSON.stringify(state.values));
    const notes = String(v.notes || "").trim();
    submitting = true;
    clearTimeout(saveTimer);
    renderActions();
    const parts = buildUploadParts(slots(), state.files);
    const submitBtn = stepActions.querySelector("#nextStepBtn");
    setLoading(submitBtn, true, "جارٍ الإرسال…");

    const travelers = v.travelers.map((traveler, index) => ({
      fullName: traveler.fullName, passportNo: traveler.passportNo || "", ...(egyptMode ? { birthDate: traveler.birthDate } : {}), nationality: traveler.nationality || "", isPrimary: index === 0,
      ...(needsGuarantor ? { guarantorIndex: guarantorOf(traveler, v.guarantors.length) } : {}),
    }));
    const payload = new FormData();
    payload.set("name", v.name);
    payload.set("phone", v.phone);
    if (v.email) payload.set("email", v.email);
    if (needsGuarantor) {
      payload.set("guarantorPhone", v.guarantorPhone);
      payload.set("guarantors", JSON.stringify(guarantorsPayload(v.guarantors, v.guarantorPhone)));
      // Always sent for Umrah (empty when not given): the server requires it
      // for flight/sea packages from this version on.
      payload.set("preferredTravelDate", v.preferredTravelDate || "");
    }
    if (egyptMode === "AIR") {
      payload.set("departureCity", v.departureCity);
      payload.set("arrivalAirport", v.arrivalAirport);
      if (v.flightChoice) payload.set("egyptFlightChoice", v.flightChoice);
    } else if (egyptMode === "BORDER") {
      payload.set("entryPort", v.entryPort);
    }
    if (egyptMode) {
      const wanted = egyptTicketWanted(egyptMode, v);
      payload.set("egyptTicketOption", wanted ? "WITH_TICKET" : "APPROVAL_ONLY");
      if (wanted) payload.set("egyptTravelDate", v.ticketDate);
      if (wanted && egyptMode === "BORDER") payload.set("departureCity", v.busCity);
    }
    payload.set("service", item.name);
    if (item.id) payload.set(item.isVisaType ? "visaTypeId" : "serviceId", item.id);
    if (item.serviceId) payload.set("serviceId", item.serviceId);
    const message = notes || `طلب ${item.name}`;
    payload.set("message", selection ? `${message}\n${selection.summary}` : message);
    payload.set("travelerCount", String(travelers.length));
    if (fixed) {
      payload.set("acceptedTotal", String(fixed.total));
      payload.set("acceptedCurrency", fixed.currency);
    }
    payload.set("travelers", JSON.stringify(travelers));
    payload.set("answers", JSON.stringify(v.answers));
    payload.set("intakeData", JSON.stringify({ travelers, answers: v.answers, notes, ...(selection ? { selection: selection.details || { summary: selection.summary } } : {}) }));
    payload.set("documentLabels", JSON.stringify(parts.labels));
    payload.set("documentTravelerIndexes", JSON.stringify(parts.travelerIndexes));
    if (needsGuarantor) payload.set("documentGuarantorIndexes", JSON.stringify(parts.guarantorIndexes));
    payload.set("documentRequirementIds", JSON.stringify(parts.requirementIds));
    // Device quality hints, in the same order as the files (Egypt passports).
    if (state.quality.size) payload.set("documentQuality", JSON.stringify(parts.keys.map((key) => state.quality.get(key) || null)));
    parts.files.forEach((file) => payload.append("documents", file));

    const progressWrap = stepBody.querySelector("#uploadProgressWrap");
    const progressFill = stepBody.querySelector("#uploadProgressFill");
    const progressLabel = stepBody.querySelector("#uploadProgressLabel");
    if (parts.files.length && progressWrap) progressWrap.hidden = false;

    try {
      const outcome = await submitRequestForm(payload, submissionKey, (percent) => {
        if (progressFill) progressFill.style.width = `${percent}%`;
        if (progressLabel) progressLabel.textContent = `${percent}%`;
        if (progressWrap) progressWrap.setAttribute("aria-valuenow", String(Math.round(percent)));
      });
      // Only now - with the server's confirmation in hand - is the draft dropped.
      dropDraft();
      revokeAllPreviews();
      setFlowMode(false);
      showSubmitted(outcome, { serviceName: item.name, phone: v.phone, travelerCount: travelers.length, payNow: Boolean(fixed && !pricing()?.paymentAfterDocumentReview), steps: egyptMode ? "EGYPT" : null });
    } catch (error) {
      submitting = false;
      renderActions();
      if (progressWrap) progressWrap.hidden = true;
      saveDraft();
      // The agency changed the price (or moved the service to quotation)
      // after this screen loaded: nothing was created. Show the current
      // terms and ask for a fresh confirmation.
      // Umrah packages and Egypt variants are booked only at a fixed price:
      // never fall back to a quoted request for them.
      if (error instanceof ApiError && error.code === "PRICING_MODE_CHANGED" && fixedOnly) {
        pricingBlocked = true;
        priceCheckState = "unavailable";
        renderActions();
        showErrors(["لم يعد السعر الثابت لهذا الخيار متاحًا، ولم يُرسل طلبك. ارجع واختر من جديد أو تواصل مع الوكالة."]);
        return;
      }
      if (error instanceof ApiError && (error.code === "PRICE_CHANGED" || error.code === "PRICING_MODE_CHANGED")) {
        pricingItem = error.code === "PRICE_CHANGED" ? withServerPrice(pricingItem, error.details) : { ...pricingItem, pricingMode: "QUOTE" };
        priceCheckState = "changed";
        renderForm();
        showErrors([error.message]);
        return;
      }
      showErrors([submitFailureMessage(error)]);
      toast(submitFailureMessage(error), { tone: "error" });
    }
  }

  renderForm();
  applyStep({ focus: true });
  if (pricing() || fixedOnly) refreshPrice();
}

// Shown only after the server returned the stored request's id (see
// submission.js). The reference alone never opens the request's details:
// tracking needs the phone + WhatsApp code (or the signed-in account).
export function renderRequestSubmittedScreen({ bodyEl, params }) {
  const reference = params.id || "";
  const payment = params.paymentSummary;
  bodyEl.innerHTML = `
    <div class="success-card">
      <div class="success-icon">${icon("check-circle", { size: 40 })}</div>
      <h2>تم استلام طلبك</h2>
      <p>وصل طلب «${esc(params.serviceName || "")}» إلى فريق نسائم الحرمين وتم حفظه. سنتواصل معك بعد المراجعة.</p>
      <div class="reference-box">
        <span>الرقم المرجعي</span>
        <code id="requestReference" dir="ltr">${esc(reference)}</code>
        <button type="button" class="chip-btn" id="copyReferenceBtn">${icon("document", { size: 16 })}<span>نسخ الرقم</span></button>
      </div>
      ${payment ? `
        <div class="review-row"><span>حالة الطلب</span><b id="submittedRequestStatus">${esc(payment.statusLabel || "")}</b></div>
        <div class="review-row"><span>حالة الدفع</span><b id="submittedPaymentStatus">${esc(payment.paymentStatusLabel || "")}</b></div>
        ${payment.paymentStatus === "UNDER_REVIEW" ? `<p class="field-hint">يراجع موظف مختص التحويل ويؤكد السداد، ويصلك إشعار عند تغيّر الحالة.</p>` : ""}` : ""}
      <p class="field-hint confirmation-notice" id="confirmationNotice">${esc(confirmationNotice(params.customerConfirmation))}</p>
      <button class="primary" id="trackRequestBtn">${icon("requests", { size: 18 })}<span>تتبع الطلب</span></button>
      <button class="secondary" id="goToHomeBtn">العودة للرئيسية</button>
    </div>
  `;
  bodyEl.querySelector("#copyReferenceBtn").addEventListener("click", async () => {
    const button = bodyEl.querySelector("#copyReferenceBtn");
    const copied = await copyText(reference);
    if (copied) {
      const label = button.querySelector("span");
      if (label) label.textContent = "تم النسخ ✓";
      button.classList.add("copy-success");
      button.disabled = true;
      setTimeout(() => {
        if (!button.isConnected) return;
        if (label) label.textContent = "نسخ الرقم";
        button.classList.remove("copy-success");
        button.disabled = false;
      }, 1600);
    }
    toast(copied ? "تم نسخ الرقم المرجعي" : "تعذر النسخ، يمكنك تحديد الرقم ونسخه يدويًا", { tone: copied ? "default" : "error" });
  });
  bodyEl.querySelector("#trackRequestBtn").addEventListener("click", () => {
    if (params.phone) setTrackingPrefill(params.phone);
    goToTab("requests", "requests", { title: "طلباتي" });
  });
  bodyEl.querySelector("#goToHomeBtn").addEventListener("click", () => goToTab("home", "home", { title: "" }));
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}
