import { api, apiUpload, ApiError, getToken } from "../api.js";
import { CONFIG } from "../config.js";
import { esc, money, toast, skeletonList, emptyState, errorState, setLoading, confirmDialog } from "../ui.js";
import { icon } from "../icons.js";
import { go, goToTab } from "../router.js";
import { openFile } from "../open-file.js";
import * as tracking from "../tracking.js";
import { showOtpSupport } from "../otp-support.js";
import { getCustomer, isAccountUnlocked, getSessionState, SessionState } from "../auth.js";
import { pricingOf, paymentActions, formatAmount, sdgEquivalent, sdgUnavailable, SDG_UNAVAILABLE_NOTICE } from "../payment-view.js";
import { bindProgressTrack, journeyBlockHtml, progressBlockHtml, runProgressAction } from "../progress-view.js";
import { bindUmrahJourney, umrahJourneyHtml } from "../umrah-journey-view.js";
import { canUpload, actionCount, checklistRowKey, groupChecklist, stateLabel, uploadLabel } from "../checklist-view.js";
import { validateFile } from "../intake-core.js";
import { bindCopyButtons, bindRateNotice, rateBlocksPayment, rateNoticeHtml, bindReceiptPicker, isAlreadySubmitted, needsRefresh, noSettlementAccountHtml, normalizeSettlementOptions, paymentSafetyHtml, receiptPickerHtml, selectedSettlementAccount, settlementOptionsHtml } from "../payment-receipt.js";
import { applicationHtml, biometricFormHtml, flightAlternativesHtml, flightReservationHtml, timeLeft, ticketCaseFormHtml, ticketCasesHtml } from "../application-view.js";
import { expediteHtml } from "../support-view.js";
import { egyptVariantEntryMode, isEgyptClearanceItem } from "../egypt-view.js";
import { egyptFilesHtml, egyptPrepHtml, isEgyptOverview } from "../egypt-journey.js";
import { REQUEST_GROUPS, formatRequestUpdatedAt, groupRequests, requestTurn } from "../request-list-view.js";
import { listDrafts } from "../drafts.js";
import { arabicNumber } from "../step-rail.js";
import { serviceArt } from "../service-art.js";
import { EIGHT_SERVICES } from "../service-finder.js";
import { resumeDraft } from "./home.js";

// ContactRequest.status (the case lifecycle a staff member works) only has
// these three values — everything a customer actually cares about day to
// day (reviewed? waiting on documents? priced? paid?) lives in nextAction/
// outcome/paymentStatus instead, which is why the list/detail views below
// lead with nextAction rather than this label. Order.status is a separate,
// richer enum (used only by orderDetail further down this file).
const REQUEST_STATUS_AR = { NEW: "جديد", CONTACTED: "تم التواصل", CLOSED: "مغلق" };
const REQUEST_OUTCOME_AR = { COMPLETED: "مكتمل", REJECTED: "مرفوض", CANCELLED: "ملغي" };
const ORDER_STATUS_AR = {
  NEW: "جديد",
  UNDER_REVIEW: "قيد المراجعة",
  WAITING_DOCUMENTS: "بانتظار المستندات",
  PAYMENT_PENDING: "بانتظار الدفع",
  PROCESSING: "قيد التنفيذ",
  APPROVED: "معتمد",
  COMPLETED: "مكتمل",
  REJECTED: "مرفوض",
  CANCELLED: "ملغي",
};
const DOCUMENT_STATUS_AR = { PENDING: "قيد المراجعة", ACCEPTED: "مقبول", APPROVED: "مقبول", REJECTED: "مرفوض" };
const PAYMENT_STATUS_AR = { UNPAID: "غير مدفوع", PARTIAL: "مدفوع جزئياً", PAID: "مدفوع", REFUNDED: "مسترد" };
// Every logActivity({action: "..."}) the backend can write for a
// ContactRequest (see contact-requests/contact-request-tracking modules) —
// shown to the customer as their own request's timeline, so a raw
// SCREAMING_SNAKE_CASE code must never leak through untranslated.
const TIMELINE_ACTION_AR = {
  CONTACT_REQUEST_RECEIVED: "تم استلام طلبك",
  CONTACT_REQUEST_STATUS_CHANGED: "تم تحديث حالة الطلب",
  CONTACT_REQUEST_DOCUMENT_UPLOADED: "تم رفع مستند",
  CONTACT_REQUEST_DOCUMENT_REVIEWED: "تمت مراجعة مستند",
  CONTACT_REQUEST_INVOICE_SET: "تم إرسال السعر من الوكالة",
  CONTACT_REQUEST_INVOICE_APPROVED: "تمت الموافقة على السعر",
  CONTACT_REQUEST_INVOICE_REJECTED: "تم رفض السعر",
  CONTACT_REQUEST_OFFER_ADDED: "تمت إضافة عرض جديد",
  CONTACT_REQUEST_OFFER_SELECTED: "تم اختيار عرض",
  CONTACT_REQUEST_PAYMENT_RECEIPT_UPLOADED: "تم رفع إثبات الدفع",
  CONTACT_REQUEST_PAYMENT_CONFIRMED: "تم تأكيد الدفع",
  CONTACT_REQUEST_PAYMENT_REJECTED: "تم رفض إيصال الدفع",
  CONTACT_REQUEST_EXECUTION_STARTED: "بدأ تنفيذ طلبك",
  CONTACT_REQUEST_TRANSFER_MARKED_SENT: "تم إعلام الوكالة بالتحويل",
  CONTACT_REQUEST_DELIVERABLE_UPLOADED: "تم رفع ملف نهائي",
  CONTACT_REQUEST_AUTO_COMPLETED: "تم إكمال الطلب",
  EGYPT_CLEARANCE_TRAVEL_PLAN_UPDATED: "تم حفظ بيانات السفر",
  REQUEST_EXPEDITE_REQUESTED: "طلبت تسريع الطلب",
};

function timelineLabel(action) {
  return TIMELINE_ACTION_AR[action] || "تحديث على الطلب";
}

function requestStatusLabel(request) {
  if (request.status === "CLOSED" && request.outcome) return REQUEST_OUTCOME_AR[request.outcome] || request.outcome;
  return REQUEST_STATUS_AR[request.status] || request.status;
}

function statusLabel(status) {
  return ORDER_STATUS_AR[status] || status;
}

// The Requests tab: the account's requests when the account is unlocked
// and verified; otherwise phone-verified guest tracking. The banner always
// says which of the two is on screen.
export async function renderRequestsTabScreen(ctx) {
  if (isAccountUnlocked()) return renderMyRequestsScreen(ctx);
  return renderGuestTrackingScreen(ctx);
}

const nameOf = (request) => request.serviceRef?.name || request.service?.name || request.visaType?.name || (typeof request.service === "string" ? request.service : "") || "طلب خدمة";
const artFor = (code, size = 40) => serviceArt(EIGHT_SERVICES.find((service) => service.codes.some((candidate) => String(code || "").toUpperCase().startsWith(candidate)))?.key, size);

// Unsent drafts of this phone, then the requests by whose turn it is. The two
// never look alike: a draft is dashed and says it was not sent.
function requestGroupsHtml(requests) {
  const drafts = listDrafts();
  const groups = groupRequests(requests);
  const row = (request) => {
    const turn = requestTurn(request);
    const updated = formatRequestUpdatedAt(request.latestUpdateAt || request.updatedAt || request.createdAt);
    return `
      <li><button class="nx-task request-row" data-id="${esc(request.id)}" data-kind="${turn.kind === "action" ? "action" : "waiting"}">
        <span class="nx-task-art">${artFor(request.visaType?.code || request.serviceRef?.code || request.service?.code)}</span>
        <span class="nx-task-copy"><small>${esc(nameOf(request))}</small><b>${esc(turn.title)}</b>
          ${turn.detail || turn.reason ? `<span>${esc(turn.reason || turn.detail)}</span>` : ""}
          ${turn.more ? `<span>و${arabicNumber(turn.more)} بنود أخرى</span>` : ""}
          ${updated ? `<span class="request-updated-at">آخر تحديث: ${esc(updated)}</span>` : ""}</span>
        ${icon("chevron-start", { size: 20 })}
      </button></li>`;
  };
  const section = (key, title, rows) => (rows.length ? `<section class="nx-stack" data-group="${key}" aria-label="${esc(title)}"><h2>${esc(title)} <span>(${arabicNumber(rows.length)})</span></h2><ul class="nx-task-list">${rows.join("")}</ul></section>` : "");
  return [
    section("drafts", "مسودات لم تُرسل", drafts.map((draft, index) => `<li><button class="nx-task" data-kind="draft" data-draft="${index}"><span class="nx-task-art">${artFor(draft.item.code)}</span><span class="nx-task-copy"><small>لم يُرسل بعد</small><b>أكمل طلب ${esc(draft.item.name)}</b>${draft.stepTitle ? `<span>بقيت: ${esc(draft.stepTitle)}</span>` : ""}</span>${icon("chevron-start", { size: 20 })}</button></li>`)),
    ...REQUEST_GROUPS.map(({ key, title }) => section(key, title, groups[key].map(row))),
  ].join("");
}
function bindRequestGroups(root, screen) {
  const drafts = listDrafts();
  root.querySelectorAll("[data-draft]").forEach((button) => button.addEventListener("click", () => resumeDraft(drafts[Number(button.dataset.draft)])));
  root.querySelectorAll(".request-row").forEach((button) => button.addEventListener("click", () => go(screen, { requestId: button.dataset.id }, { title: "تفاصيل الطلب", tab: "requests" })));
}

// The journeys and the issued files behind these requests.
const travelLinksHtml = () => `<div class="nx-links"><button type="button" class="secondary" data-open-screen="trips">${icon("plane", { size: 22 })}رحلاتي</button><button type="button" class="secondary" data-open-screen="travelFiles">${icon("file-check", { size: 22 })}وثائقي</button></div>`;
function bindTravelLinks(root) {
  root.querySelectorAll("[data-open-screen]").forEach((button) => button.addEventListener("click", () => go(button.dataset.openScreen, {}, { title: button.textContent.trim(), tab: "requests" })));
}

export async function renderMyRequestsScreen({ bodyEl }) {
  bodyEl.innerHTML = `
    ${travelLinksHtml()}
    <div id="requestsList" class="nx-requests">${skeletonList(4)}</div>
    <button class="link-btn" id="refreshRequestsBtn">${icon("refresh", { size: 18 })} تحديث الآن</button>
    <button class="link-btn track-other-btn" id="trackOtherBtn">تتبع طلب أُرسل برقم هاتف آخر</button>
  `;
  bindTravelLinks(bodyEl);
  bodyEl.querySelector("#trackOtherBtn").addEventListener("click", () => go("guestTracking", {}, { title: "تتبع برقم الهاتف", tab: "requests" }));

  const listEl = bodyEl.querySelector("#requestsList");
  let loading = false;

  async function load({ quiet = false } = {}) {
    if (loading) return;
    loading = true;
    try {
      const res = await api("/customer/requests?limit=100");
      const html = requestGroupsHtml(res.data || []);
      if (html) {
        listEl.innerHTML = html;
        bindRequestGroups(listEl, "requestDetail");
      } else {
        listEl.innerHTML = emptyState({
          icon: "requests", title: "لا توجد طلبات بعد", hint: "اختر خدمتك من الرئيسية، وسيظهر كل تحديث هنا.",
          action: '<button type="button" class="primary" id="emptyStartRequestBtn">ابدأ طلبًا جديدًا</button>',
        });
        listEl.querySelector("#emptyStartRequestBtn").addEventListener("click", () => goToTab("home", "home", { title: "" }));
      }
      if (!quiet) toast("تم تحديث طلباتك");
    } catch (error) {
      // What is already on screen stays; only a first load shows the failure.
      if (!quiet || !listEl.querySelector(".request-row")) listEl.innerHTML = errorState(error.message, { onRetry: load, title: "تعذر تحديث طلباتك", hint: "طلباتك المحفوظة لم تتغير. تحقق من الاتصال ثم أعد المحاولة." });
    } finally {
      loading = false;
    }
  }

  bodyEl.querySelector("#refreshRequestsBtn").addEventListener("click", () => load());

  await load({ quiet: true });
  const refreshTimer = setInterval(() => {
    if (!bodyEl.isConnected) {
      clearInterval(refreshTimer);
      return;
    }
    load({ quiet: true });
  }, 20_000);
}

// ---- Guest tracking (no account) -------------------------------------------
// Requests are shown only after the phone is proven with a WhatsApp code
// (POST /tracking/request-code → /tracking/verify-code). A request id alone
// never opens anything. The tracking token is separate from any account token.
export async function renderGuestTrackingScreen({ bodyEl }) {
  const locked = getSessionState() === SessionState.LOCKED;
  bodyEl.innerHTML = `
    <p class="mode-banner mode-banner-guest">${icon("phone", { size: 16 })}<span>متابعة برقم الهاتف — بدون حساب</span></p>
    ${locked ? `<p class="field-hint">حسابك مقفل بالبصمة. افتحه من «المزيد» لعرض طلبات الحساب.</p>` : ""}
    <div id="guestTrackingBody"></div>`;
  const container = bodyEl.querySelector("#guestTrackingBody");
  let trackingRefreshTimer = null;

  const showList = async () => {
    container.innerHTML = `<div class="list">${skeletonList(3)}</div>`;
    try {
      const requests = await tracking.listTrackedRequests();
      const phone = await tracking.getTrackedPhone();
      container.innerHTML = `
        <div class="tracking-head">
          <span>الرقم: <b dir="ltr">${esc(phone || "")}</b></span>
          <span><button class="link-btn" id="refreshTrackedBtn">تحديث</button><button class="link-btn" id="changePhoneBtn">تغيير الرقم</button></span>
        </div>
        ${travelLinksHtml()}
        <div class="nx-requests" id="trackedList">
          ${requestGroupsHtml(requests)}
          ${requests.length ? "" : emptyState({ icon: "requests", title: "لا توجد طلبات بهذا الرقم", hint: "تأكد أن الرقم هو نفسه المستخدم في الطلب." })}
        </div>`;
      bindTravelLinks(container);
      container.querySelector("#changePhoneBtn").addEventListener("click", async () => {
        clearTimeout(trackingRefreshTimer);
        await tracking.clearTrackingSession();
        showPhoneStep();
      });
      container.querySelector("#refreshTrackedBtn").addEventListener("click", showList);
      bindRequestGroups(container, "trackedRequestDetail");
      clearTimeout(trackingRefreshTimer);
      trackingRefreshTimer = setTimeout(() => {
        if (bodyEl.isConnected) showList();
      }, 20_000);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        await tracking.clearTrackingSession();
        showPhoneStep("انتهت صلاحية التحقق، أدخل رقمك لإرسال رمز جديد.");
        return;
      }
      container.innerHTML = errorState(error.message, { onRetry: showList });
    }
  };

  const showPhoneStep = (notice = "") => {
    const prefill = tracking.takeTrackingPrefill();
    container.innerHTML = `
      <section class="form-section">
        <h3>تتبع طلبك</h3>
        <p class="field-hint">أدخل رقم الهاتف الذي استخدمته في الطلب، وسنرسل إليه رمز تحقق عبر واتساب. لا تحتاج إلى حساب.</p>
        ${notice ? `<p class="session-notice">${esc(notice)}</p>` : ""}
        <form id="trackPhoneForm" class="form" novalidate>
          <label class="field"><span>رقم الهاتف *</span><input name="phone" inputmode="tel" autocomplete="tel" required value="${esc(prefill)}"></label>
          <button type="submit" class="primary" id="sendCodeBtn">إرسال رمز التحقق</button>
        </form>
        <div id="otpSupportSlot"></div>
      </section>
      <div class="nx-requests">${requestGroupsHtml([])}</div>`;
    bindRequestGroups(container, "trackedRequestDetail");
    const form = container.querySelector("#trackPhoneForm");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const phone = String(new FormData(form).get("phone") || "").trim();
      if (phone.length < 6) {
        toast("أدخل رقم هاتف صحيح", { tone: "error" });
        return;
      }
      const btn = container.querySelector("#sendCodeBtn");
      setLoading(btn, true, "جارٍ الإرسال…");
      const slot = container.querySelector("#otpSupportSlot");
      try {
        await tracking.requestTrackingCode(phone);
        showCodeStep(phone);
      } catch (error) {
        setLoading(btn, false);
        // No code was sent: say so on the screen and offer a person instead.
        if (!(await showOtpSupport(slot, error, { context: "تتبع طلب" }))) toast(error.message, { tone: "error" });
      }
    });
  };

  const showCodeStep = (phone) => {
    container.innerHTML = `
      <section class="form-section">
        <h3>أدخل رمز التحقق</h3>
        <p class="field-hint">إذا كان الرقم <b dir="ltr">${esc(phone)}</b> مستخدمًا في طلب، طلبنا إرسال رمز من 6 أرقام إليه عبر واتساب. الرمز صالح 10 دقائق. إن لم يصلك خلال دقائق، أعد الإرسال أو تواصل معنا.</p>
        <form id="trackCodeForm" class="form" novalidate>
          <label class="field"><span>رمز التحقق *</span><input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></label>
          <button type="submit" class="primary" id="verifyCodeBtn">تأكيد</button>
          <button type="button" class="link-btn" id="backToPhoneBtn">تغيير الرقم أو إعادة الإرسال</button>
        </form>
      </section>`;
    container.querySelector("#backToPhoneBtn").addEventListener("click", () => {
      tracking.setTrackingPrefill(phone);
      showPhoneStep();
    });
    const form = container.querySelector("#trackCodeForm");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const code = String(new FormData(form).get("code") || "").trim();
      const btn = container.querySelector("#verifyCodeBtn");
      setLoading(btn, true, "جارٍ التحقق…");
      try {
        await tracking.verifyTrackingCode(phone, code);
        await showList();
      } catch (error) {
        setLoading(btn, false);
        toast(error.message || "رمز التحقق غير صحيح", { tone: "error" });
      }
    });
  };

  if (await tracking.hasTrackingSession()) await showList();
  else showPhoneStep();
}

// Detail of a phone-tracked request (same view as an account request, data
// from GET /tracking/requests, actions through the tracking session).
export async function renderTrackedRequestDetailScreen(ctx) {
  return renderRequestDetailScreen({ ...ctx, params: { ...ctx.params, source: "tracking" } });
}

function fromTracking(request) {
  return {
    ...request,
    service: request.serviceRef || (request.service ? { name: request.service } : null),
    // The progress block shows the status label; repeat it only without one.
    nextAction: request.progress ? "" : request.statusLabel || "",
    timeline: [],
  };
}

function trackingLoginPanel({ phone, onVerified }) {
  return `
    <div class="tracking-panel" id="trackingPanel">
      <p class="field-hint">لحماية بيانات الدفع، أكّد رقم هاتفك المسجل لإتمام هذا الإجراء.</p>
      <form id="trackingPhoneForm" class="form">
        <label class="field">
          <span>رقم الهاتف</span>
          <input name="phone" value="${esc(phone || "")}" required>
        </label>
        <button type="submit" class="secondary">إرسال رمز التحقق</button>
      </form>
    </div>`;
}

async function ensureTrackingAndRun(containerEl, action, { onDone } = {}) {
  if (await tracking.hasTrackingSession()) {
    try {
      await action();
      onDone?.();
      return;
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) {
        toast(error.message, { tone: "error" });
        return;
      }
      // Tracking session expired — fall through to re-verify.
    }
  }

  const customer = getCustomer();
  containerEl.innerHTML = trackingLoginPanel({ phone: customer?.phone });
  const phoneForm = containerEl.querySelector("#trackingPhoneForm");
  phoneForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const phone = new FormData(phoneForm).get("phone");
    const submitBtn = phoneForm.querySelector("button");
    setLoading(submitBtn, true, "جارٍ الإرسال…");
    try {
      await tracking.requestTrackingCode(phone);
      renderOtpStep(containerEl, phone, action, onDone);
    } catch (error) {
      setLoading(submitBtn, false);
      toast(error.message, { tone: "error" });
    }
  });
}

function renderOtpStep(containerEl, phone, action, onDone) {
  containerEl.innerHTML = `
    <div class="tracking-panel">
      <p class="field-hint">أدخل رمز التحقق المرسل عبر واتساب إلى ${esc(phone)}.</p>
      <form id="trackingOtpForm" class="form">
        <label class="field">
          <span>رمز التحقق (6 أرقام)</span>
          <input name="code" inputmode="numeric" maxlength="6" required>
        </label>
        <button type="submit" class="primary">تأكيد</button>
      </form>
    </div>`;
  const otpForm = containerEl.querySelector("#trackingOtpForm");
  otpForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const code = new FormData(otpForm).get("code");
    const submitBtn = otpForm.querySelector("button");
    setLoading(submitBtn, true, "جارٍ التأكيد…");
    try {
      await tracking.verifyTrackingCode(phone, code);
      await action();
      containerEl.innerHTML = "";
      onDone?.();
    } catch (error) {
      setLoading(submitBtn, false);
      toast(error.message, { tone: "error" });
    }
  });
}

// The request's status refreshes while its screen stays open: when the
// customer returns to the app and every minute, but never while a form is
// open in the action panel (that would discard what they typed or are
// uploading). Stops once the screen is gone.
const STATUS_REFRESH_MS = 60_000;
function startStatusRefresh(bodyEl, refresh) {
  const idle = () => {
    if (bodyEl.querySelector("#trackingActionPanel")?.children.length) return false;
    const active = document.activeElement;
    if (active && active !== document.body && bodyEl.contains(active) && active.matches("input, select, textarea")) return false;
    return !bodyEl.querySelector(".upload-progress-wrap:not([hidden]), [data-uploading]");
  };
  const run = () => {
    if (!bodyEl.isConnected) return stop();
    if (!document.hidden && idle()) {
      const y = window.scrollY;
      // The response is applied only if the customer has still not started
      // something meanwhile (re-checked when it arrives).
      Promise.resolve(refresh(idle)).then(() => window.scrollTo?.(0, y)).catch(() => undefined);
    }
  };
  const onVisible = () => { if (!document.hidden) run(); };
  const timer = setInterval(run, STATUS_REFRESH_MS);
  document.addEventListener("visibilitychange", onVisible);
  function stop() {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisible);
  }
  return stop;
}

export async function renderRequestDetailScreen({ bodyEl, setTitle, params }) {
  setTitle("تفاصيل الطلب");
  bodyEl.innerHTML = `<div class="loading-block">${icon("clock", { size: 28 })}<p>جارٍ تحميل الطلب…</p></div>`;

  const viaTracking = params.source === "tracking";

  // `reopenPayment`: after a refused receipt (the accounts or the invoice
  // changed), reopen the payment step with fresh options and the receipt kept.
  async function load(options) {
    const reopenPayment = options?.reopenPayment || null;
    try {
      if (viaTracking) {
        const list = await tracking.listTrackedRequests();
        const found = list.find((request) => request.id === params.requestId);
        if (!found) throw new ApiError("الطلب غير متاح لهذا الرقم", { status: 404 });
        if (options?.applyIf && !options.applyIf()) return;
        renderDetail(fromTracking(found), { viaTracking: true, reopenPayment });
        return;
      }
      const res = await api(`/customer/requests/${params.requestId}`);
      if (options?.applyIf && !options.applyIf()) return;
      renderDetail(res.data, { reopenPayment });
    } catch (error) {
      // A background refresh that fails (offline) keeps what is on screen.
      if (options?.quiet) return;
      bodyEl.innerHTML = errorState(error.message, { onRetry: load, title: "تعذر تحديث تفاصيل الطلب", hint: "لم نغيّر حالة الطلب. أعد المحاولة عند عودة الاتصال." });
    }
  }

  function renderDetail(request, { viaTracking = false, reopenPayment = null } = {}) {
    const pricing = pricingOf(request);
    const price = pricing ? formatAmount(pricing.amount, pricing.currency) : "";
    const sdgLine = sdgEquivalent(pricing);
    const { canApprove, canPay, state: payState } = paymentActions(request);
    // The server says what is possible now (allowedActions); a closed request
    // offers nothing, even without that list.
    const mayDo = (action) => request.status !== "CLOSED" && (!Array.isArray(request.allowedActions) || request.allowedActions.includes(action));
    // The original item and its entry-method variants share the travel plan.
    const isEgyptClearance = isEgyptClearanceItem(request.visaType) && mayDo("SAVE_TRAVEL_PLAN");
    // Egypt security approval with the server's overview: typed files and
    // the travel preparation section replace the generic blocks.
    const egypt = isEgyptOverview(request);
    const approvalIssued = egypt && request.egypt.approval.issued;
    // Umrah: «رحلتي إلى الحرمين» from the server's journey (progress.umrah)
    // replaces the generic journey, next-action line and files list.
    const umrah = request.progress?.umrah || null;

    bodyEl.innerHTML = `
      <div class="request-summary">
        <span class="status-pill">${esc(umrah?.status || request.progress?.label || requestStatusLabel(request))}</span>
        <h2>${esc(request.service?.name || request.visaType?.name || "طلب خدمة")}</h2>
        ${umrah ? "" : turnHtml(request)}
      </div>

      ${umrah ? umrahJourneyHtml(umrah, esc, icon, { detailsHtml: progressBlockHtml(request.progress, esc, request) }) : journeyBlockHtml(request.progress, esc, request)}

      ${pricing || payState.label || request.officialInvoice ? `
        <div class="detail-block quote-block" id="quoteBlock">
          <h4>${pricing ? "السعر والدفع" : "الدفع"}</h4>
          ${pricing ? `<strong class="quote-amount">${esc(price)}</strong>${pricing.label ? `<small>${esc(pricing.label)}</small>` : ""}${sdgLine ? `<small class="quote-sdg">${esc(sdgLine)}</small>` : sdgUnavailable(pricing) ? `<small class="quote-sdg-unavailable">${esc(SDG_UNAVAILABLE_NOTICE)}</small>` : ""}${request.invoice?.description ? `<p>${esc(request.invoice.description)}</p>` : ""}` : ""}
          ${payState.label ? `<div class="pay-state pay-state-${esc(payState.tone)}" role="status"><b>${esc(payState.label)}</b><span>${esc(payState.detail)}</span></div>` : ""}
          ${canApprove ? `<button class="primary" id="approveBtn">موافق على السعر</button><button class="secondary" id="rejectBtn">رفض العرض</button>` : ""}
          ${request.officialInvoice && !egypt ? `<button class="secondary" id="officialInvoiceBtn">${icon("download", { size: 16 })} تنزيل الفاتورة <bdi>${esc(request.officialInvoice.number)}</bdi></button>` : ""}
          ${canPay ? `<button class="primary" id="paymentInfoBtn">عرض بيانات الدفع</button><button class="secondary" id="uploadReceiptBtn">رفع إثبات الدفع</button>` : ""}
        </div>` : ""}

      ${request.offers?.length ? `
        <div class="detail-block" id="offersBlock">
          <h4>عروض الوكالة</h4>
          ${request.offers.map((offer) => `
            <div class="offer-row">
              <div>
                <strong>${esc(offer.carrier || "عرض")}</strong>
                <p>${esc(offer.description || "")}</p>
                <small>${money(offer.amount, offer.currency)}</small>
              </div>
              ${request.selectedOfferId === offer.id ? `<span class="status-pill">مختار</span>` : `<button class="secondary select-offer-btn" data-offer-id="${esc(offer.id)}">اختيار</button>`}
            </div>`).join("")}
        </div>` : ""}

      ${request.checklist?.length ? checklistBlock(request) : request.documents?.length ? `
        <div class="detail-block" id="documentsBlock">
          <h4>المستندات</h4>
          ${request.documents.filter((doc) => !doc.supersededAt).map((doc) => `
            <div class="doc-row">
              <span>${esc(doc.label)}</span>
              <b class="doc-status doc-status-${esc((doc.status || "").toLowerCase())}">${esc(DOCUMENT_STATUS_AR[doc.status] || doc.status)}</b>
            </div>
            ${doc.status === "REJECTED" && doc.reviewNote ? `<p class="field-error">${esc(doc.reviewNote)}</p>` : ""}`).join("")}
        </div>` : ""}

      ${egypt ? egyptFilesHtml(request, esc, icon) : ""}
      ${egypt ? egyptPrepHtml(request, esc, { canEditPlan: isEgyptClearance, canChooseFlight: mayDo("REQUEST_FLIGHT_BOOKING") }) : ""}

      ${applicationHtml(request.application, esc, { closed: request.status === "CLOSED" })}
      ${flightReservationHtml(request.flight, esc)}
      ${ticketCasesHtml(request.ticketCases, esc)}
      ${expediteHtml(request.expedite, esc)}
      <button type="button" class="secondary" id="requestSupportBtn">${icon("chat", { size: 16 })} محادثة بخصوص هذا الطلب</button>

      ${!egypt && !umrah && request.deliverables?.length ? `
        <div class="detail-block" id="deliverablesBlock">
          <h4>الملفات النهائية</h4>
          ${request.deliverables.map((file) => `<button class="secondary deliverable-btn" data-id="${esc(file.id)}">${icon("download", { size: 16 })} ${esc(file.label || file.fileName)}</button>`).join("")}
        </div>` : ""}

      ${!egypt && request.intakeData?.egyptTravel ? egyptTravelSummary(request.intakeData.egyptTravel) : ""}
      ${isEgyptClearance && !approvalIssued ? `<button class="${egypt ? "secondary" : "primary"}" id="egyptTravelBtn">${egypt ? (request.egypt.travel.travelDate ? "تعديل تاريخ السفر" : "إضافة تاريخ السفر (اختياري)") : request.intakeData?.egyptTravel ? "تعديل بيانات السفر والتعميم" : "استكمال بيانات السفر والتعميم"}</button>` : ""}

      <div id="trackingActionPanel"></div>

      ${request.timeline?.length ? `
        <details class="detail-block request-history">
          <summary>سجل الطلب</summary>
          ${request.timeline.filter((entry) => TIMELINE_ACTION_AR[entry.action]).map((entry) => `<div class="timeline-row">${icon("check-circle", { size: 14 })}<span>${esc(timelineLabel(entry.action))}</span></div>`).join("")}
        </details>` : ""}
    `;

    const panel = bodyEl.querySelector("#trackingActionPanel");
    bodyEl.querySelectorAll(".umrah-tickets-btn").forEach((ticketButton) => ticketButton.addEventListener("click", async (event) => {
      const button = event.currentTarget;
      const mode = button.dataset.ticketMode;
      if (button.disabled) return;
      button.disabled = true;
      const done = () => { toast("أُرسل طلب حجز التذاكر إلى الوكالة"); load(); };
      if (viaTracking) {
        button.disabled = false;
        return ensureTrackingAndRun(panel, () => tracking.requestUmrahTickets(request.id, mode), { onDone: done });
      }
      try {
        await api(`/customer/requests/${request.id}/umrah/tickets`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode }) });
        done();
      } catch (error) {
        toast(error.message, { tone: "error" });
        button.disabled = false;
      }
    }));
    bindProgressTrack(bodyEl, { request, progress: request.progress, esc });
    if (umrah) bindUmrahJourney(bodyEl, runProgressAction);

    bodyEl.querySelector("#approveBtn")?.addEventListener("click", () => {
      ensureTrackingAndRun(panel, () => tracking.approveInvoice(request.id, request.invoice?.version), { onDone: () => { toast("تمت الموافقة على السعر"); load(); } });
    });
    bodyEl.querySelector("#rejectBtn")?.addEventListener("click", () => {
      ensureTrackingAndRun(panel, () => tracking.rejectInvoice(request.id, request.invoice?.version), { onDone: () => { toast("تم رفض العرض"); load(); } });
    });
    // Both open the same payment step: amount, accounts and receipt upload together.
    const openPaymentStep = () => showPaymentStep(panel, { request, currency: pricing?.currency, price, onUploaded: load });
    bodyEl.querySelector("#paymentInfoBtn")?.addEventListener("click", openPaymentStep);
    bodyEl.querySelector("#uploadReceiptBtn")?.addEventListener("click", openPaymentStep);
    if (reopenPayment && bodyEl.querySelector("#uploadReceiptBtn, #paymentInfoBtn")) {
      showPaymentStep(panel, { request, currency: pricing?.currency, price, onUploaded: load, ...reopenPayment });
    }
    bodyEl.querySelector("#egyptTravelBtn")?.addEventListener("click", () => showEgyptTravelPlan(panel, request.id, load, egyptVariantEntryMode(request.visaType), request));
    const run = (action, message) => ensureTrackingAndRun(panel, action, { onDone: () => { toast(message); load(); } });
    bodyEl.querySelectorAll("[data-application-ticket]").forEach((btn) => btn.addEventListener("click", () => run(() => tracking.requestApplicationTicket(request.id, btn.dataset.applicationTicket), "أُرسل طلب التذكرة إلى الوكالة")));
    bodyEl.querySelector("#requestSupportBtn")?.addEventListener("click", () => go("support", { requestId: request.id, source: viaTracking ? "tracking" : "account" }, { title: "المحادثة", tab: "requests" }));
    bodyEl.querySelector("#expediteBtn")?.addEventListener("click", async (event) => {
      const done = () => { toast("وصل طلب التسريع إلى الموظف المسؤول"); load(); };
      if (viaTracking) return run(() => tracking.requestExpedite(request.id), "وصل طلب التسريع إلى الموظف المسؤول");
      event.currentTarget.disabled = true;
      try {
        await api(`/customer/requests/${encodeURIComponent(request.id)}/expedite`, { method: "POST", body: "{}" });
        done();
      } catch (error) {
        toast(error.message, { tone: "error" });
        load();
      }
      return undefined;
    });
    if (request.flight) bindFlight(bodyEl, panel, request, run);
    if (request.ticketCases) bindTicketCases(bodyEl, panel, request, run);
    if (request.application?.familyVisit) bindFamilyVisit(bodyEl, panel, request, run);
    bodyEl.querySelector("#applicationDateBtn")?.addEventListener("click", () => showApplicationDateChange(panel, request, load));
    const emergencyBtn = bodyEl.querySelector("#egyptEmergencyBtn");
    bodyEl.querySelector("#egyptEmergencyAgree")?.addEventListener("change", (event) => { emergencyBtn.disabled = !event.currentTarget.checked; });
    emergencyBtn?.addEventListener("click", () => {
      const { price } = request.egypt.emergency;
      ensureTrackingAndRun(panel, () => tracking.requestEgyptEmergency(request.id, { acceptedTotal: price.total, acceptedCurrency: price.currency, acceptFee: true }), { onDone: () => { toast("سُجّل اختيارك. أكمل السداد من طلب التعميم الطارئ في طلباتي"); load(); } });
    });
    bodyEl.querySelector("#egyptReviewBtn")?.addEventListener("click", () => ensureTrackingAndRun(panel, () => tracking.requestEgyptEmergency(request.id, { review: true }), { onDone: () => { toast("أُرسل طلب المراجعة إلى الوكالة"); load(); } }));
    bodyEl.querySelector("#egyptChangeBtn")?.addEventListener("click", () => showEgyptCircularChange(panel, request, load));
    bodyEl.querySelectorAll("[data-cancel-change]").forEach((btn) => btn.addEventListener("click", () => ensureTrackingAndRun(panel, () => tracking.cancelChange(request.id, btn.dataset.cancelChange), { onDone: () => { toast("أُلغي طلب التغيير"); load(); } })));
    bodyEl.querySelectorAll("[data-flight-choice]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const choice = btn.dataset.flightChoice;
        const done = () => { toast(choice === "REQUEST" ? "أُرسل طلب حجز التذكرة إلى الوكالة" : "تم حفظ اختيارك"); load(); };
        if (viaTracking) return ensureTrackingAndRun(panel, () => tracking.recordFlightChoice(request.id, choice), { onDone: done });
        return api(`/customer/requests/${request.id}/egypt/flight`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ choice }) })
          .then(done)
          .catch((error) => toast(error.message, { tone: "error" }));
      });
    });
    bodyEl.querySelector("#officialInvoiceBtn")?.addEventListener("click", () => (viaTracking
      ? downloadTrackedPath(`/tracking/requests/${request.id}/payment-receipt/file`)
      : downloadAccountPath(`/customer/requests/${request.id}/payment-receipt/file`)));
    bodyEl.querySelectorAll(".egypt-file-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const kind = btn.dataset.egyptFile;
        if (kind === "RECEIPT") return viaTracking ? downloadTrackedPath(`/tracking/requests/${request.id}/payment-receipt/file`) : downloadAccountPath(`/customer/requests/${request.id}/payment-receipt/file`);
        const owner = btn.dataset.request;
        return viaTracking ? downloadTrackedDeliverable(owner, btn.dataset.deliverable) : downloadDeliverable(owner, btn.dataset.deliverable);
      });
    });
    bodyEl.querySelectorAll("[data-upload-item]").forEach((input) => {
      input.addEventListener("change", () => {
        const item = request.checklist.find((entry) => checklistRowKey(entry) === input.dataset.uploadItem);
        const file = input.files?.[0];
        if (item && file) uploadChecklistDocument({ panel, request, item, file, viaTracking, reload: load, row: input.closest(".check-row") });
      });
    });
    bodyEl.querySelectorAll(".select-offer-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        ensureTrackingAndRun(panel, () => tracking.selectOffer(request.id, btn.dataset.offerId), {
          onDone: () => { toast("تم اختيار العرض"); load(); },
        });
      });
    });
    bodyEl.querySelectorAll(".deliverable-btn").forEach((btn) => {
      btn.addEventListener("click", () => (viaTracking ? downloadTrackedDeliverable(request.id, btn.dataset.id) : downloadDeliverable(request.id, btn.dataset.id)));
    });
  }

  await load();
  // Opened from a «مستند مرفوض» notification: straight to the file to replace,
  // with its reason, once (not on every refresh).
  if (params.focus === "rejectedDocument") focusRejectedDocument(bodyEl, params.focusRow);
  startStatusRefresh(bodyEl, (stillIdle) => load({ quiet: true, applyIf: stillIdle }));
}

function turnHtml(request) {
  const turn = requestTurn(request);
  const updated = formatRequestUpdatedAt(request.latestUpdateAt || request.updatedAt);
  return `<div class="nx-turn" data-kind="${turn.kind}" role="status">
      <small>${turn.kind === "action" ? "المطلوب منك الآن" : turn.kind === "done" ? "انتهى الطلب" : "حالة الطلب"}</small>
      <strong>${esc(turn.title)}</strong>
      ${turn.reason ? `<span class="field-error">${esc(turn.reason)}</span>` : ""}
      ${turn.actions.length > 1 ? `<ul>${turn.actions.slice(1).map((action) => `<li>${esc(action.label)}</li>`).join("")}</ul>` : ""}
      ${turn.kind !== "action" && (turn.detail || request.nextAction) ? `<span>${esc(turn.detail || request.nextAction)}</span>` : ""}
      ${updated ? `<span class="request-updated-at">آخر تحديث: ${esc(updated)}</span>` : ""}
    </div>`;
}

export function focusRejectedDocument(root, targetRow = null) {
  // The exact row the notification names (requirement + pilgrim); without
  // one, a rejected file first, else the first required file still missing.
  const exact = targetRow ? [...root.querySelectorAll(".check-row[data-row]")].find((el) => el.dataset.row === targetRow) : null;
  // Fallback (a notification without a target): a rejected document first,
  // else a required document still missing — never an optional one or a question.
  const row = exact
    || root.querySelector('.check-row.check-rejected[data-kind="DOCUMENT"]')
    || root.querySelector('.check-row.check-missing[data-kind="DOCUMENT"][data-required="1"]');
  if (!row) return false;
  row.classList.add("check-focus");
  row.scrollIntoView?.({ behavior: "smooth", block: "center" });
  // The file input itself (inside «رفع بديل») when it can be replaced here.
  const control = row.querySelector('input[type="file"]');
  if (control) control.focus?.({ preventScroll: true });
  else { row.setAttribute("tabindex", "-1"); row.focus?.({ preventScroll: true }); }
  return true;
}

function checklistBlock(request) {
  const groups = groupChecklist(request.checklist);
  const todo = actionCount(request.checklist);
  return `
    <div class="detail-block checklist" id="documentsBlock">
      <h4>المستندات والمعلومات المطلوبة</h4>
      <p class="checklist-summary ${todo ? "needs-action" : "all-good"}">${todo ? `يلزم منك ${todo} ${todo === 1 ? "بند" : "بنود"} لإكمال الطلب` : "لا يوجد مطلوب منك الآن"}</p>
      ${groups.map((group) => `
        <div class="check-group">
          <h5>${esc(group.title)}</h5>
          ${group.items.map((item) => `
            <div class="check-row check-${esc(String(item.state).toLowerCase())}" data-row="${esc(checklistRowKey(item))}" data-kind="${esc(item.kind || "DOCUMENT")}" data-required="${item.required ? "1" : "0"}">
              <div class="check-main">
                <span>${esc(item.label)}${item.guarantorName ? ` — ${esc(item.guarantorName)}` : ""}${item.required ? "" : " <small>(اختياري)</small>"}</span>
                ${item.kind === "ANSWER" && item.answer ? `<small>${esc(item.answer)}</small>` : ""}
                ${item.state === "REJECTED" && item.reviewNote ? `<p class="field-error">السبب: ${esc(item.reviewNote)}</p>` : ""}
                <p class="field-error check-error" hidden></p>
              </div>
              <div class="check-side">
                <b class="doc-status doc-status-${esc(String(item.state).toLowerCase())}">${esc(stateLabel(item.state))}</b>
                ${canUpload(item, request) ? `<label class="chip-btn">${icon("upload", { size: 15 })}<span>${item.state === "REJECTED" ? "رفع بديل" : "رفع"}</span><input type="file" class="sr-only" accept="image/*,.pdf" data-upload-item="${esc(checklistRowKey(item))}"></label>` : ""}
              </div>
            </div>`).join("")}
        </div>`).join("")}
    </div>`;
}

// A document is always sent for the exact requirement and traveler of the
// checklist row it was picked on.
async function uploadChecklistDocument({ panel, request, item, file, viaTracking, reload, row }) {
  const errorEl = row?.querySelector(".check-error");
  const problem = validateFile(file, null);
  if (problem) {
    if (errorEl) {
      errorEl.textContent = problem;
      errorEl.hidden = false;
    }
    return;
  }
  if (errorEl) errorEl.hidden = true;
  const form = new FormData();
  form.append("file", file);
  form.append("label", uploadLabel(item));
  form.append("requirementId", item.requirementId);
  if (item.travelerId) form.append("travelerId", item.travelerId);
  if (item.guarantorId) form.append("guarantorId", item.guarantorId);
  const done = () => {
    toast("تم رفع المستند وهو الآن قيد المراجعة");
    reload();
  };
  if (viaTracking) {
    await ensureTrackingAndRun(panel, () => tracking.uploadDocument(request.id, form), { onDone: done });
    return;
  }
  try {
    await apiUpload(`/customer/requests/${request.id}/documents`, form);
    done();
  } catch (error) {
    if (errorEl) {
      errorEl.textContent = error.message;
      errorEl.hidden = false;
    }
    toast(error.message, { tone: "error" });
  }
}

// The payment step in one place: the amount, the agency accounts that may
// take it (the invoice currency, or the frozen SDG equivalent where the agency
// allows it; bank, holder, number with a copy button) and the receipt —
// camera, gallery or PDF, previewed before it is sent. A receipt only puts the
// payment under review; it is never "paid" until staff confirm it (backend
// uploadPaymentReceipt).
async function showPaymentStep(panel, { request, currency, price, onUploaded, keptReceipt = null, notice = "" }) {
  const requestId = request.id;
  panel.innerHTML = `<div class="loading-block">${icon("clock", { size: 22 })}<p>جارٍ تحميل بيانات الدفع…</p></div>`;
  const payable = request.invoice || (request.offers || []).find((offer) => offer.id === request.selectedOfferId) || {};
  let options = Array.isArray(request.paymentSettlementOptions) && request.paymentSettlementOptions.length ? request.paymentSettlementOptions : null;
  let loadError = null;
  const rate = request.paymentRate || null;
  if (!options && !rateBlocksPayment(rate)) {
    // Older server, or a view without the options: the invoice-currency accounts.
    try {
      const res = await tracking.getPaymentAccounts(currency);
      options = normalizeSettlementOptions({ settlementOptions: request.paymentSettlementOptions, accounts: res.data || [], amount: payable.amount, currency });
    } catch (error) {
      loadError = error;
      options = [];
    }
  }
  options = options || [];
  panel.innerHTML = `
    <div class="detail-block payment-step" data-testid="tracking-payment-step">
      <h4>الدفع بالتحويل البنكي</h4>
      ${paymentSafetyHtml()}
      ${price ? `<p class="payment-amount">قيمة الفاتورة: <strong>${esc(price)}</strong></p>` : ""}
      ${rateNoticeHtml(rate, esc)}
      ${loadError
        ? errorState(loadError.message, { onRetry: () => showPaymentStep(panel, { request, currency, price, onUploaded, keptReceipt, notice }) })
        : options.length
          ? `<p class="field-hint">اختر الحساب الذي ستحوّل إليه، وحوّل المبلغ الظاهر عليه بالضبط.</p>
             ${settlementOptionsHtml(options, esc, { invoiceAmount: payable.amount, invoiceCurrency: payable.currency || currency })}
             <form id="receiptForm" class="form" novalidate>
               ${receiptPickerHtml(esc, icon)}
               <button type="submit" class="primary" id="receiptSubmitBtn">إرسال إشعار التحويل</button>
               <small>بعد الرفع تصبح حالة الدفع «بانتظار مراجعة الدفع» حتى تؤكد الوكالة استلام المبلغ.</small>
             </form>`
          : rateBlocksPayment(rate) ? "" : noSettlementAccountHtml(esc, payable.currency || currency)}
    </div>`;
  bindCopyButtons(panel, toast);
  bindRateNotice(panel, rate, {
    confirm: (body) => tracking.confirmPaymentRate(requestId, body),
    reload: (message) => onUploaded({ reopenPayment: { keptReceipt, notice: message || "" } }),
  });
  const form = panel.querySelector("#receiptForm");
  if (!form) return;
  const picker = bindReceiptPicker(form, { esc, icon, validate: (file) => validateFile(file, null), initialFile: keptReceipt });
  if (notice) picker.showError(notice);
  let sending = false;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (sending) return;
    const accountId = selectedSettlementAccount(panel);
    if (!accountId) return picker.showError("اختر الحساب الذي حوّلت إليه.");
    const file = picker.file;
    if (!file) return picker.showError("صوّر إشعار التحويل أو اختر صورته أو ملف PDF.");
    picker.showError("");
    sending = true;
    const submitBtn = form.querySelector("#receiptSubmitBtn");
    setLoading(submitBtn, true, "جارٍ الرفع…");
    picker.setBusy(true);
    const settlement = { accountId, invoiceVersion: request.invoice?.version };
    const upload = async () => {
      try {
        await tracking.uploadPaymentReceipt(requestId, file, (percent) => picker.setProgress(percent), settlement);
      } catch (error) {
        // The receipt is already in (a lost response, a second tap elsewhere):
        // the reload shows «بانتظار مراجعة الدفع».
        if (isAlreadySubmitted(error)) return;
        // The accounts or the invoice changed since this screen was loaded:
        // reload the request (fresh options), keep the picked receipt, say why.
        // (The preview is released only when the form is replaced.)
        if (needsRefresh(error)) {
          picker.dispose();
          refreshAfter = error;
          return;
        }
        if (!panel.contains(form)) {
          // The phone check replaced the form: bring it back with the receipt
          // still chosen, so the customer can retry.
          picker.dispose();
          retryAfter = error;
          return;
        }
        if (panel.contains(form)) {
          sending = false;
          setLoading(submitBtn, false);
          submitBtn.textContent = "إعادة المحاولة";
          picker.setBusy(false);
          picker.showError(error.offline ? "تعذّر الاتصال. تحقق من الإنترنت ثم اضغط «إعادة المحاولة»؛ الإشعار المختار ما زال جاهزًا." : error.message);
        }
        throw error;
      }
    };
    let refreshAfter = null;
    let retryAfter = null;
    await ensureTrackingAndRun(panel, upload, {
      onDone: () => {
        if (refreshAfter || retryAfter) {
          const failure = refreshAfter || retryAfter;
          toast(failure.message, { tone: "error" });
          if (refreshAfter) return onUploaded({ reopenPayment: { keptReceipt: file, notice: failure.message } });
          return showPaymentStep(panel, { request, currency, price, onUploaded, keptReceipt: file, notice: failure.message });
        }
        picker.dispose();
        toast("تم رفع الإشعار — بانتظار مراجعة الدفع");
        onUploaded();
      },
    });
    sending = false;
  });
}

// What the server recorded about the Egypt travel plan (it computes the
// circular status from the stored entry date; nothing is guessed here).
const EGYPT_CIRCULAR_AR = {
  WAITING_APPROVAL: "بانتظار صدور الموافقة الأمنية",
  BOOKING_REQUIRED: "بانتظار حجز الرحلة من الوكالة",
  READY_FOR_CIRCULAR: "جاهز لتجهيز التعميم قبل الدخول",
  TIME_CONFIRMATION_REQUIRED: "يلزم تأكيد وقت الوصول مع الوكالة",
  TOO_LATE_FOR_NORMAL_CIRCULAR: "الوقت قصير للتعميم المعتاد؛ تواصل مع الوكالة",
  ENTRY_DATE_PASSED: "تاريخ الدخول مضى",
};

function egyptTravelSummary(plan) {
  return `
    <div class="detail-block" id="egyptTravelSummary">
      <h4>بيانات السفر والتعميم</h4>
      <p>${plan.entryMode === "AIR" ? "منفذ جوي" : "منفذ بري"} · تاريخ الدخول <span dir="ltr">${esc(plan.entryDate || "")}</span></p>
      <p class="field-hint">${esc(EGYPT_CIRCULAR_AR[plan.circularStatus] || plan.circularStatus || "")}</p>
    </div>`;
}

// A variant request already fixed the entry method when it was booked: it is
// shown, not asked again (the server refuses a different one).
// Flight details typed by the customer (only the filled ones are sent).
function flightDetailsOf(raw) {
  const details = {};
  for (const key of ["flightNumber", "airline", "departureTime", "arrivalTime"]) {
    const value = String(raw.get(key) || "").trim();
    if (value) details[key] = value;
  }
  return details;
}

function bindFlight(bodyEl, panel, request, run) {
  const clock = bodyEl.querySelector("#flightCountdown");
  if (clock) {
    // The server closes the payment at the deadline; this only shows the time.
    const timer = setInterval(() => {
      if (!clock.isConnected) return clearInterval(timer);
      const left = timeLeft(clock.dataset.deadline);
      if (left) clock.querySelector("bdi").textContent = left;
      else { clock.textContent = "انتهت مهلة الدفع. حدّث الصفحة."; clearInterval(timer); }
      return undefined;
    }, 1000);
  }
  bodyEl.querySelector("#flightRevalidateBtn")?.addEventListener("click", () => run(() => tracking.flightAction(request.id, "revalidate", {}), "أُرسل طلب إعادة التحقق"));
  bodyEl.querySelector("#flightReselectBtn")?.addEventListener("click", async () => {
    try {
      const { legs } = (await tracking.flightAlternatives(request.id)).data;
      panel.innerHTML = flightAlternativesHtml(legs, esc);
      panel.scrollIntoView?.({ block: "start" });
      panel.querySelector("form").addEventListener("submit", (event) => {
        event.preventDefault();
        const chosen = legs.map((leg, i) => { const [date, ...id] = event.target.elements[`leg${i}`].value.split("#"); return { from: leg.from, to: leg.to, date: date || leg.date, offerId: id.join("#") || null }; });
        run(() => tracking.flightAction(request.id, "reselect", { legs: chosen }), "أُرسل طلب الحجز الجديد");
      });
    } catch (error) {
      toast(error.message, { tone: "error" });
    }
  });
}

function bindTicketCases(bodyEl, panel, request, run) {
  const data = request.ticketCases;
  const post = (path, body, done) => run(() => tracking.ticketCase(request.id, path, body), done);
  bodyEl.querySelectorAll("[data-case-withdraw]").forEach((btn) => btn.addEventListener("click", () => post(`/${btn.dataset.caseWithdraw}/withdraw`, {}, "سُحب الطلب")));
  bodyEl.querySelectorAll("[data-case-decline]").forEach((btn) => btn.addEventListener("click", () => post(`/${btn.dataset.caseDecline}/answer`, { accept: false }, "وصل ردك إلى الوكالة")));
  bodyEl.querySelectorAll("[data-case-answer]").forEach((form) => form.addEventListener("submit", (event) => {
    event.preventDefault();
    const { quote } = data.cases.find((c) => c.id === form.dataset.caseAnswer);
    const value = (name) => form.elements[name].value.trim();
    const bank = Number(quote.refundable) > 0 ? { bank: { beneficiary: value("beneficiary"), bankName: value("bankName"), accountNumber: value("accountNumber") } } : {};
    post(`/${form.dataset.caseAnswer}/answer`, { accept: true, acceptedTotal: quote.total, acceptedRefund: quote.refundable, acceptedCurrency: quote.currency, ...bank }, Number(quote.total) > 0 ? "أكمل السداد من الطلب المرتبط في طلباتي" : "وصلت موافقتك إلى الوكالة");
  }));
  bodyEl.querySelectorAll("[data-case-ask]").forEach((btn) => btn.addEventListener("click", async () => {
    const kind = btn.dataset.caseAsk;
    // The sailings are a help: without them the customer writes the change.
    const sailings = kind === "MODIFY" && data.service === "FERRY" ? await api("/ferries/public").then((res) => res.data?.sailings || []).catch(() => []) : [];
    panel.innerHTML = ticketCaseFormHtml(kind, data, sailings, esc);
    panel.scrollIntoView?.({ block: "start" });
    const form = panel.querySelector("#ticketCaseForm");
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const fields = new FormData(form);
      const extra = (data.extras || []).find((row) => row.kind === kind);
      if (extra) return post("", { kind, travelerIds: fields.getAll("traveler").map(String), data: Object.fromEntries(extra.fields.map((f) => [f.key, String(fields.get(`x.${f.key}`) || "").trim()]).filter(([, value]) => value)) }, "أُرسل الطلب إلى الوكالة");
      const note = String(fields.get("note") || "").trim();
      const [sailing, classKey] = String(fields.get("sailing") || "").split("|");
      if (kind === "MODIFY" && !sailing && !note) return toast("اختر الرحلة الجديدة أو اكتب التعديل المطلوب.", { tone: "error" });
      return post("", { kind, travelerIds: fields.getAll("traveler").map(String), ...(kind === "CANCEL" ? (note ? { reason: note } : {}) : { data: { ...(sailing ? { sailing, classKey } : {}), ...(note ? { note } : {}) } }) }, "أُرسل الطلب إلى الوكالة");
    });
  }));
}

function bindFamilyVisit(bodyEl, panel, request, run) {
  const visit = request.application.familyVisit;
  const post = (path, body) => tracking.familyVisit(request.id, path, body);
  bodyEl.querySelectorAll("[data-supporting-upload]").forEach((input) => input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (file) run(() => tracking.uploadSupportingDocument(request.id, input.dataset.supportingUpload, file), "رُفعت صورة المستند");
  }));
  bodyEl.querySelectorAll("[data-assistance]").forEach((btn) => btn.addEventListener("click", () => {
    const { assistance, type, total, currency } = btn.dataset;
    // The price is agreed to explicitly; without one the agency quotes first.
    if (!confirmDialog(total ? `رسوم إضافية ${total} ${currency} منفصلة عن رسوم الزيارة. هل توافق؟` : "ترسل لك الوكالة السعر أولًا، ولا رسوم قبل موافقتك. هل تريد المتابعة؟")) return;
    run(() => post(`documents/${assistance}/assistance`, { type, ...(total ? { acceptedTotal: total, acceptedCurrency: currency } : {}) }), "أُرسل طلبك إلى الوكالة");
  }));
  bodyEl.querySelectorAll("[data-proposal]").forEach((btn) => btn.addEventListener("click", () => run(() => post("appointment/answer", { accept: btn.dataset.proposal === "yes" }), "وصل ردك إلى الوكالة")));
  bodyEl.querySelectorAll("[data-yellow-card]").forEach((btn) => btn.addEventListener("click", () => run(() => post("yellow-card", { available: btn.dataset.yellowCard === "yes" }), "حُفظت إجابتك")));
  const noShow = bodyEl.querySelector("#noShowBtn");
  bodyEl.querySelector("#noShowAgree")?.addEventListener("change", (event) => { noShow.disabled = !event.currentTarget.checked; });
  noShow?.addEventListener("click", () => run(() => post("no-show-fee", { acceptedTotal: visit.noShowFee.total, acceptedCurrency: visit.noShowFee.currency, acceptFee: true }), "أكمل السداد من الطلب المرتبط في طلباتي"));
  const openForm = (change) => {
    panel.innerHTML = biometricFormHtml(visit, esc, { change, tomorrow: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10) });
    panel.scrollIntoView?.({ block: "start" });
    const form = panel.querySelector("#biometricForm");
    form.querySelectorAll("[data-suggested]").forEach((btn) => btn.addEventListener("click", () => { form.elements.preferredDate.value = btn.dataset.suggested; }));
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const data = { centerId: form.elements.centerId.value, preferredDate: form.elements.preferredDate.value };
      const fee = visit.changeFee;
      run(() => (change ? tracking.requestChange(request.id, { kind: "BIOMETRIC_APPOINTMENT", data: { ...data, ...(fee ? { acceptedTotal: fee.total, acceptedCurrency: fee.currency } : {}) } }) : post("appointment", data)), change ? "أُرسل طلب التغيير" : "أُرسل طلب الموعد");
    });
  };
  bodyEl.querySelector("#biometricRequestBtn")?.addEventListener("click", () => openForm(false));
  bodyEl.querySelector("#biometricChangeBtn")?.addEventListener("click", () => openForm(true));
}

// Asks the agency to move the travel date of some travelers.
function showApplicationDateChange(panel, request, onSaved) {
  const { travelers } = request.application;
  panel.innerHTML = `
    <form id="applicationDateForm" class="form detail-block">
      <h4>تغيير تاريخ السفر</h4>
      <p class="field-hint">لا يتغير التاريخ قبل موافقة الوكالة.</p>
      <label class="field"><span>تاريخ السفر الجديد *</span><input name="travelDate" type="date" min="${new Date().toISOString().slice(0, 10)}" required></label>
      ${travelers.length > 1 ? travelers.map((t) => `<label class="confirm-check"><input type="checkbox" name="traveler" value="${esc(t.id)}" checked> <span>${esc(t.name)}</span></label>`).join("") : ""}
      <button type="submit" class="primary">إرسال الطلب</button>
    </form>`;
  panel.scrollIntoView?.({ block: "start" });
  const form = panel.querySelector("#applicationDateForm");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const raw = new FormData(form);
    setLoading(form.querySelector("button"), true, "جارٍ الإرسال…");
    await ensureTrackingAndRun(panel, () => tracking.requestChange(request.id, { kind: "APPLICATION_TRAVEL_DATE", data: { travelDate: raw.get("travelDate"), travelerIds: raw.getAll("traveler") } }), { onDone: () => { toast("أُرسل طلبك. ينتظر موافقة الوكالة"); onSaved(); } });
  });
}

// Asks the agency to move a circular already submitted or issued. Nothing
// moves until an employee approves (backend egypt-circular-change.js).
function showEgyptCircularChange(panel, request, onSaved) {
  const { circularChange: change, entryMode, circular } = request.egypt;
  const today = new Date().toISOString().slice(0, 10);
  panel.innerHTML = `
    <form id="egyptChangeForm" class="form detail-block">
      <h4>${esc(change.label)}</h4>
      <p class="field-hint">التغيير مجاني قبل السفر بـ${esc(change.freeHours)} ساعة أو أكثر. لا يتغير موعدك الحالي قبل موافقة الوكالة${circular.status === "ISSUED" ? "، ويبقى تعميمك الحالي متاحًا حتى ذلك الحين" : ""}.</p>
      <label class="field"><span>الموعد الجديد *</span><input name="entryDate" type="date" min="${today}" required></label>
      ${entryMode === "BORDER" ? "" : `
      <label class="field"><span>وقت الإقلاع</span><input name="departureTime" type="time"></label>
      <label class="field"><span>التذكرة الجديدة (إن تغيّرت)</span><input name="file" type="file" accept="image/*,.pdf"></label>`}
      <button type="submit" class="primary">إرسال الطلب</button>
    </form>`;
  panel.scrollIntoView?.({ block: "start" });
  const form = panel.querySelector("#egyptChangeForm");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const raw = new FormData(form);
    const file = raw.get("file");
    setLoading(form.querySelector("button"), true, "جارٍ الإرسال…");
    await ensureTrackingAndRun(panel, async () => {
      let ticketDocumentId;
      if (file?.size) {
        const upload = new FormData();
        upload.set("label", "تذكرة الموعد الجديد — التعميم");
        upload.set("file", file);
        const saved = await tracking.uploadDocument(request.id, upload);
        ticketDocumentId = saved?.id || saved?.data?.id;
      }
      const departureTime = raw.get("departureTime");
      return tracking.requestChange(request.id, { kind: change.kind, data: { entryDate: raw.get("entryDate"), ...(ticketDocumentId ? { ticketDocumentId } : {}), ...(departureTime ? { departureTime } : {}) } });
    }, { onDone: () => { toast("أُرسل طلبك. ينتظر موافقة الوكالة"); onSaved(); } });
  });
}

function showEgyptTravelPlan(panel, requestId, onSaved, fixedEntryMode = null, request = null) {
  const today = new Date().toISOString().slice(0, 10);
  const current = request?.egypt?.travel?.travelDate || request?.intakeData?.egyptTravel?.entryDate || "";
  const border = fixedEntryMode === "BORDER";
  const port = request?.egypt?.route?.entryPort || request?.intakeData?.egyptRoute?.entryPort || "";
  const flight = request?.egypt?.flight?.details || {};
  panel.innerHTML = `
    <form id="egyptPlanForm" class="form detail-block">
      <h4>${border ? "بيانات الوصول إلى المنفذ" : "بيانات السفر"}</h4>
      ${fixedEntryMode ? `<p class="field-hint" id="egyptFixedEntryMode">طريقة الدخول: ${fixedEntryMode === "AIR" ? "جوي — مطار القاهرة" : "بري — المعبر"}</p>` : `
      <label class="field">
        <span>طريقة الدخول</span>
        <select name="entryMode">
          <option value="AIR">منفذ جوي</option>
          <option value="BORDER">منفذ بري</option>
        </select>
      </label>`}
      ${border ? `
      <label class="field">
        <span>منفذ الدخول *</span>
        <input name="entryPort" maxlength="80" value="${esc(port)}" required>
      </label>` : `
      <label class="field">
        <span>التذكرة</span>
        <select name="bookingStatus">
          <option value="EXISTING">لدي تذكرة — سأرفعها</option>
          <option value="NEEDS_NASAEM">أريد الحجز من نسائم الحرمين</option>
        </select>
      </label>`}
      <label class="field">
        <span>${border ? "تاريخ الوصول المتوقع إلى المنفذ *" : "تاريخ السفر *"}</span>
        <input name="entryDate" type="date" min="${today}" value="${esc(current)}" required>
      </label>
      ${border ? "" : `
      <label class="field" data-doc-field>
        <span>صورة التذكرة أو ملفها</span>
        <input name="file" type="file" accept="image/*,.pdf">
      </label>
      <fieldset class="field flight-details" id="egyptFlightDetails">
        <legend>بيانات الرحلة (اختياري — تتحقق منها الوكالة من التذكرة)</legend>
        <label class="field"><span>رقم الرحلة</span><input name="flightNumber" dir="ltr" maxlength="12" placeholder="SD 345" value="${esc(flight.flightNumber || "")}"></label>
        <label class="field"><span>شركة الطيران</span><input name="airline" maxlength="80" value="${esc(flight.airline || "")}"></label>
        <label class="field"><span>وقت الإقلاع</span><input name="departureTime" type="time" value="${esc(flight.departureTime || "")}"></label>
        <label class="field"><span>وقت الوصول</span><input name="arrivalTime" type="time" value="${esc(flight.arrivalTime || "")}"></label>
        ${flight.verified ? '<p class="field-hint">تحققت الوكالة من هذه البيانات؛ تعديلها يعيدها للمراجعة.</p>' : ""}
      </fieldset>`}
      <label class="confirm-check"><input type="checkbox" name="confirmDate" required> <span>أؤكد أن هذا التاريخ صحيح.</span></label>
      <p class="field-hint">يُجهَّز التعميم قبل السفر بوقت كافٍ؛ ستظهر حالته الفعلية هنا.</p>
      <button type="submit" class="primary">حفظ</button>
    </form>`;
  const form = panel.querySelector("#egyptPlanForm");
  panel.scrollIntoView?.({ block: "start" });
  const bookingSelect = form.querySelector('[name="bookingStatus"]');
  const flightBox = form.querySelector("#egyptFlightDetails");
  const syncFlightBox = () => { if (flightBox && bookingSelect) flightBox.hidden = bookingSelect.value !== "EXISTING" || form.querySelector('[name="entryMode"]')?.value === "BORDER"; };
  bookingSelect?.addEventListener("change", syncFlightBox);
  form.querySelector('[name="entryMode"]')?.addEventListener("change", syncFlightBox);
  syncFlightBox();
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const raw = new FormData(form);
    if (!raw.get("confirmDate")) {
      toast("أكّد التاريخ أولًا.", { tone: "error" });
      return;
    }
    const file = raw.get("file");
    const submitBtn = form.querySelector("button");
    setLoading(submitBtn, true, "جارٍ الحفظ…");
    await ensureTrackingAndRun(
      panel,
      () => tracking.saveEgyptTravelPlan(requestId, {
        ...(fixedEntryMode ? {} : { entryMode: raw.get("entryMode") }),
        bookingStatus: border ? "EXISTING" : raw.get("bookingStatus"),
        entryDate: raw.get("entryDate"),
        ...(border ? { entryPort: String(raw.get("entryPort") || "").trim() } : {}),
        ...(!border && raw.get("bookingStatus") === "EXISTING" ? flightDetailsOf(raw) : {}),
      }, file?.size ? file : null),
      { onDone: () => { toast("تم حفظ بيانات السفر"); onSaved(); } }
    );
  });
}

// Order is the separate, simpler self-checkout resource (customer-portal's
// POST /customer/orders) — most of this app's service flows create a
// ContactRequest instead (renderRequestDetailScreen above), but an Order
// can still exist (coupon redemption, a future direct-purchase flow) and
// needs its own detail view rather than erroring out.
export async function renderOrderDetailScreen({ bodyEl, setTitle, params }) {
  setTitle("تفاصيل الطلب");
  bodyEl.innerHTML = `<div class="loading-block">${icon("clock", { size: 28 })}<p>جارٍ تحميل الطلب…</p></div>`;
  try {
    const res = await api(`/customer/orders/${params.orderId}`);
    const order = res.data;
    bodyEl.innerHTML = `
      <div class="request-summary">
        <span class="status-pill">${esc(statusLabel(order.status))}</span>
        <h2>${esc(order.orderNumber)}</h2>
        <p>${money(order.totalAmount, order.currency)}</p>
      </div>
      ${order.items?.length ? `
        <div class="detail-block">
          <h4>عناصر الطلب</h4>
          ${order.items.map((orderItem) => `<div class="doc-row"><span>${esc(orderItem.service?.name || "")}</span><b>${money(orderItem.total, order.currency)}</b></div>`).join("")}
        </div>` : ""}
      ${order.payments?.length ? `
        <div class="detail-block">
          <h4>المدفوعات</h4>
          ${order.payments.map((payment) => `<div class="doc-row"><span>${esc(payment.paymentMethod || "دفعة")}</span><b class="doc-status-${esc((payment.status || "").toLowerCase())}">${money(payment.amount, payment.currency)} — ${esc(PAYMENT_STATUS_AR[payment.status] || payment.status)}</b></div>`).join("")}
        </div>` : ""}
      ${order.history?.length ? `
        <div class="detail-block">
          <h4>سجل الحالة</h4>
          ${order.history.map((entry) => `<div class="timeline-row">${icon("check-circle", { size: 14 })}<span>${esc(statusLabel(entry.newStatus))}</span></div>`).join("")}
        </div>` : ""}
    `;
  } catch (error) {
    bodyEl.innerHTML = errorState(error.message, { onRetry: () => renderOrderDetailScreen({ bodyEl, setTitle, params }) });
  }
}

async function downloadDeliverable(requestId, deliverableId) {
  return downloadAccountPath(`/customer/requests/${requestId}/deliverables/${deliverableId}/file`);
}

// Files are fetched with the customer's own session and opened locally;
// their server address is never shared or public.
async function downloadAccountPath(path, name = "ملف نسائم الحرمين") {
  try {
    const token = await getToken();
    const response = await fetch(`${CONFIG.apiBaseUrl}${path}`, {
      credentials: "include",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) throw new Error("تعذر فتح الملف");
    const blob = await response.blob();
    await openFile(blob, name);
  } catch (error) {
    toast(error.message, { tone: "error" });
  }
}

async function downloadTrackedDeliverable(requestId, deliverableId) {
  return downloadTrackedPath(`/tracking/requests/${requestId}/deliverables/${deliverableId}/file`);
}

async function downloadTrackedPath(path, name = "ملف نسائم الحرمين") {
  try {
    const blob = await tracking.fetchTrackedFile(path);
    await openFile(blob, name);
  } catch (error) {
    toast(error.message, { tone: "error" });
  }
}
