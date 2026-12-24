import { esc, toast } from "../ui.js";
import { icon } from "../icons.js";
import { renderIntakeScreen } from "./intake.js";
import { hotelSelection } from "../hotel-selection.js";
import { setBackInterceptor } from "../router.js";

// Hotels: the customer describes the stay (city, dates, rooms); every guest
// and the documents the back-office requires for this service follow in the
// shared request form, like every other service. Nothing is booked
// automatically: staff check availability and send a price.
export async function renderHotelsScreen({ bodyEl, params }) {
  const { item } = params;
  const today = new Date().toISOString().slice(0, 10);

  bodyEl.innerHTML = `
    <div class="service-hero">
      <div class="service-hero-icon">${icon("hotel", { size: 36 })}</div>
      <h2>حجز الفنادق</h2>
      <p>أرسل تفاصيل الإقامة، وسيتحقق فريق نسائم الحرمين من التوفر ويرسل لك السعر قبل أي دفع.</p>
    </div>
    <form id="hotelForm" class="form" novalidate>
      <label class="field"><span>المدينة *</span><input name="city" value="مكة المكرمة" autocomplete="off"></label>
      <div class="field-row">
        <label class="field"><span>تاريخ الدخول *</span><input name="checkin" type="date" min="${today}"></label>
        <label class="field"><span>تاريخ الخروج *</span><input name="checkout" type="date" min="${today}"></label>
      </div>
      <label class="field"><span>عدد الغرف *</span><input name="rooms" type="number" min="1" max="10" value="1"></label>
      <label class="field"><span>تفضيلات (اختياري)</span><textarea name="preferences" rows="2" placeholder="نوع الغرفة، القرب من الحرم، أو أي طلب خاص"></textarea></label>
      <p class="field-hint">النزلاء ومستنداتهم في الخطوة التالية.</p>
      <p class="step-errors" id="hotelErrors" role="alert" hidden></p>
      <button type="submit" class="primary" id="hotelSubmitBtn">متابعة بيانات النزلاء</button>
    </form>
    <p class="field-hint" id="hotelStayStatus" role="status" hidden></p>
    <button type="button" class="secondary" id="hotelEditStayBtn" hidden>تعديل تفاصيل الإقامة</button>
    <button type="button" class="secondary" id="hotelCancelEditBtn" hidden>إلغاء تعديل الإقامة</button>
    <div id="hotelIntakeMount"></div>
  `;

  const form = bodyEl.querySelector("#hotelForm");
  const errorsEl = bodyEl.querySelector("#hotelErrors");
  const checkinInput = form.querySelector('[name="checkin"]');
  const checkoutInput = form.querySelector('[name="checkout"]');
  const stayControls = form.querySelectorAll("input, textarea, select, button");
  const submitButton = form.querySelector("#hotelSubmitBtn");
  const editButton = bodyEl.querySelector("#hotelEditStayBtn");
  const cancelButton = bodyEl.querySelector("#hotelCancelEditBtn");
  const status = bodyEl.querySelector("#hotelStayStatus");
  const mount = bodyEl.querySelector("#hotelIntakeMount");
  let active = true;
  let generation = 0;
  let selection = null;
  let intakeBody = null;
  let locked = false;
  let initializing = false;
  let intakeReady = false;
  let intakeBusy = false;
  const live = () => active && bodyEl.isConnected;

  function updateControls() {
    if (!live()) return;
    const editing = Boolean(selection) && !locked;
    stayControls.forEach(control => { control.disabled = locked || initializing || intakeBusy; });
    submitButton.hidden = locked;
    submitButton.textContent = selection ? "حفظ تفاصيل الإقامة" : "متابعة بيانات النزلاء";
    editButton.hidden = !selection || !locked;
    editButton.disabled = initializing || intakeBusy || !intakeReady;
    cancelButton.hidden = !editing;
    cancelButton.disabled = initializing || intakeBusy;
    status.hidden = !selection;
    status.textContent = initializing ? "جاري تجهيز نموذج النزلاء…"
      : !intakeReady ? "أعد محاولة تحميل متطلبات النزلاء أدناه للمتابعة."
      : intakeBusy ? "جاري إرسال الطلب؛ انتظر قبل تعديل الإقامة."
      : editing ? "بيانات النزلاء والملفات محفوظة في النموذج. احفظ تفاصيل الإقامة للعودة إليها."
      : "تم اختيار الإقامة. يمكنك تعديلها دون إعادة إدخال بيانات النزلاء أو اختيار ملفاتهم.";
    if (intakeBody) {
      // Keep the same form and File objects alive while the stay is edited.
      // No request can be sent until the stay is saved or the edit cancelled.
      intakeBody.hidden = editing;
      intakeBody.toggleAttribute("inert", editing);
    }
  }

  editButton.addEventListener("click", () => {
    if (!live() || !locked || initializing || intakeBusy || !intakeReady || !intakeBody?.querySelector("#stepBody")) return;
    locked = false;
    errorsEl.hidden = true;
    updateControls();
    form.scrollIntoView({ behavior: "smooth" });
    form.querySelector('[name="city"]').focus({ preventScroll: true });
  });

  cancelButton.addEventListener("click", () => {
    if (!live() || locked || initializing || intakeBusy || !selection) return;
    for (const key of ["city", "checkin", "checkout", "rooms", "preferences"]) {
      form.querySelector(`[name="${key}"]`).value = selection.details[key] ?? "";
    }
    checkoutInput.min = checkinInput.value || today;
    locked = true;
    errorsEl.hidden = true;
    updateControls();
    mount.scrollIntoView({ behavior: "smooth" });
  });
  checkinInput.addEventListener("change", () => { checkoutInput.min = checkinInput.value || today; });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!live() || locked || initializing || intakeBusy) return;
    const { problems, selection: nextSelection } = hotelSelection(Object.fromEntries(new FormData(form)), { today });
    errorsEl.hidden = !problems.length;
    errorsEl.innerHTML = problems.map((message) => `<span>${esc(message)}</span>`).join("");
    if (problems.length) return;
    locked = true;
    if (selection) {
      // Intake reads this same selection object when constructing its final
      // payload. Updating it keeps the guests, answers, files and submission
      // key, while the displayed summary matches the newly saved stay.
      Object.assign(selection, nextSelection);
      const summary = intakeBody.querySelector(".selection-card p");
      if (summary) summary.textContent = selection.summary;
      updateControls();
      mount.scrollIntoView({ behavior: "smooth" });
      return;
    }
    selection = nextSelection;
    initializing = true;
    const version = ++generation;
    const currentBody = document.createElement("div");
    intakeBody = currentBody;
    mount.replaceChildren(currentBody);
    const current = () => live() && generation === version && currentBody.isConnected;
    updateControls();
    mount.scrollIntoView({ behavior: "smooth" });
    renderIntakeScreen({
      bodyEl: currentBody,
      setTitle: () => {},
      item,
      selection,
      onController: (controller) => {
        if (!current()) return;
        // «رجوع» goes one step back inside the guests' form before leaving it.
        setBackInterceptor(() => (live() && locked ? Boolean(controller.back()) : false));
        intakeReady = true;
        updateControls();
      },
      onBusyChange: (busy) => {
        if (!current()) return;
        intakeBusy = busy;
        updateControls();
      },
    }).then(() => {
      if (!current()) return;
      initializing = false;
      updateControls();
    }).catch((error) => {
      if (!current()) return;
      generation += 1;
      currentBody.remove();
      intakeBody = null;
      selection = null;
      initializing = intakeBusy = intakeReady = locked = false;
      updateControls();
      toast(error.message, { tone: "error" });
    });
  });
  return { cleanup: () => { active = false; generation += 1; } };
}
