import { esc, toast, fieldError, setLoading } from "../ui.js";
import { icon } from "../icons.js";
import * as auth from "../auth.js";
import { ApiError } from "../api.js";
import { back, go } from "../router.js";
import { photoHtml } from "../photos.js";
import { showOtpSupport } from "../otp-support.js";

function applyFieldErrors(form, errors) {
  const fieldErrors = errors?.fieldErrors || {};
  for (const [field, messages] of Object.entries(fieldErrors)) {
    if (!messages?.length) continue;
    const input = form.querySelector(`[name="${CSS.escape(field)}"]`);
    const container = input?.closest(".field");
    if (container) container.insertAdjacentHTML("beforeend", fieldError(messages[0]));
  }
}

let onAuthenticated = () => {};
export function setOnAuthenticated(callback) {
  onAuthenticated = callback;
}

// The approved sign-in page: the agency's logo, a journey photograph and one
// white sheet. The first launch and «تسجيل الدخول» are the same page; the first
// launch also offers what a new visitor needs.
const authTop = (canGoBack) => `
      <header class="auth-top">
        <img src="assets/brand/logo.webp" alt="نسائم الحرمين للسفر والسياحة" width="760" height="278">
        ${canGoBack ? `<button type="button" class="icon-btn auth-back" id="authBack" aria-label="رجوع">${icon("arrow-left", { size: 28 })}</button>` : ""}
      </header>
      <div class="auth-photo">${photoHtml("auth", { eager: true })}</div>`;

function loginSheet({ notice, identifier, first }) {
  return `
      <form id="loginForm" class="auth-sheet" novalidate>
        <h1>تسجيل الدخول</h1>
        ${notice ? `<p class="session-notice" role="status" id="loginNotice">${esc(notice)}</p>` : ""}
        <label class="field auth-field"><span class="sr-only">رقم الهاتف أو البريد الإلكتروني</span>
          ${icon("mail", { size: 26 })}<input name="identifier" required autocomplete="username" placeholder="الهاتف أو البريد الإلكتروني" value="${esc(identifier || "")}"></label>
        <div class="field auth-field"><label class="sr-only" for="loginPassword">كلمة المرور</label>
          ${icon("lock", { size: 26 })}<input name="password" type="password" required autocomplete="current-password" id="loginPassword" placeholder="كلمة المرور">
          <button type="button" class="icon-btn toggle-password" data-target="loginPassword" aria-label="إظهار كلمة المرور">${icon("eye-off", { size: 26 })}</button></div>
        <button type="button" class="link-btn auth-forgot" id="forgotPasswordLink">نسيت كلمة المرور؟</button>
        <button type="submit" class="primary" id="loginSubmit">دخول</button>
        <div class="auth-links">
          <button type="button" class="link-btn" id="toRegister">إنشاء حساب</button>
          <button type="button" class="link-btn" id="${first ? "continueAsGuest" : "loginAsGuest"}">المتابعة كزائر</button>
        </div>
        ${first ? `<div class="auth-more"><button type="button" class="link-btn" id="trackPrevious">تتبّع طلب سابق</button><button type="button" class="link-btn" id="welcomeAbout">من نحن</button></div>` : ""}
      </form>`;
}

export function renderWelcomeScreen({ bodyEl, params = {} }) {
  bodyEl.innerHTML = `<div class="auth-page">${authTop(false)}${loginSheet({ notice: params.notice, first: true })}</div>`;
  bindLogin(bodyEl, params);
  bodyEl.querySelector("#welcomeAbout").addEventListener("click", () => go("about", {}, { title: "من نحن" }));
  bodyEl.querySelector("#continueAsGuest").addEventListener("click", () => params.onContinueAsGuest?.());
  bodyEl.querySelector("#trackPrevious").addEventListener("click", () => (params.onTrackRequest || params.onContinueAsGuest)?.());
}

// Google's own mark, in its own colours (Google's branding rules for sign-in).
const GOOGLE_MARK = `<svg viewBox="0 0 48 48" width="26" height="26" aria-hidden="true"><path fill="#EA4335" d="M24 9.500c3.500 0 6.700 1.200 9.200 3.600l6.900-6.900C35.900 2.400 30.500 0 24 0 14.600 0 6.500 5.400 2.600 13.200l8 6.200C12.400 13.700 17.700 9.500 24 9.500Z"/><path fill="#4285F4" d="M47 24.600c0-1.600-.2-3.100-.4-4.600H24v9h12.900c-.6 3-2.300 5.500-4.800 7.200l7.700 6C44.400 38 47 31.900 47 24.600Z"/><path fill="#FBBC05" d="M10.500 28.600a14.500 14.500 0 0 1 0-9.200l-7.900-6.200a24 24 0 0 0 0 21.600l7.900-6.200Z"/><path fill="#34A853" d="M24 48c6.500 0 11.900-2.100 15.900-5.800l-7.700-6c-2.200 1.500-4.900 2.300-8.200 2.300-6.300 0-11.600-4.200-13.500-9.900l-7.900 6.200C6.500 42.600 14.600 48 24 48Z"/></svg>`;

// The button keeps its place, unseen, until the server says whether Google
// sign-in is on: appearing later it would push «إنشاء حساب» and «المتابعة
// كزائر» down under the finger. A server that said no is remembered.
const GOOGLE_OFF = "nh_google_off";
async function wireGoogle(form, selector, returnTo) {
  if (!auth.googleLoginSupported()) return;
  const submit = form.querySelector(selector);
  const button = document.createElement("button");
  button.type = "button";
  button.id = "googleLogin";
  button.className = "secondary google-btn";
  button.innerHTML = `${GOOGLE_MARK}<span>المتابعة مع Google</span>`;
  button.addEventListener("click", async () => {
    if (submit.disabled || button.disabled || !form.isConnected) return;
    submit.disabled = true;
    setLoading(button, true, "جارٍ الدخول…");
    try {
      await auth.loginWithGoogle();
      onAuthenticated(returnTo);
    } catch (error) {
      toast(error.message, { tone: "error" });
    } finally {
      submit.disabled = false;
      setLoading(button, false);
    }
  });
  let wasOff = false;
  try { wasOff = localStorage.getItem(GOOGLE_OFF) === "1"; } catch { /* asked again */ }
  button.style.visibility = "hidden";
  if (!wasOff) submit.after(button);
  let available = null; // null: no answer, so nothing is learnt
  try { available = await auth.googleLoginAvailable(); } catch { /* password sign-in remains */ }
  try { if (available !== null) localStorage.setItem(GOOGLE_OFF, available ? "0" : "1"); } catch { /* not kept */ }
  if (!available || !form.isConnected) { button.remove(); return; }
  if (!button.isConnected) submit.after(button);
  button.style.visibility = "";
}

export function renderLoginScreen({ bodyEl, params = {} }) {
  bodyEl.innerHTML = `<div class="auth-page">${authTop(true)}${loginSheet({ notice: params.notice, identifier: params.identifier })}</div>`;
  bodyEl.querySelector("#authBack").addEventListener("click", () => back());
  bodyEl.querySelector("#loginAsGuest").addEventListener("click", () => back());
  bindLogin(bodyEl, params);
}

function bindLogin(bodyEl, params) {
  wirePasswordToggle(bodyEl);
  bodyEl.querySelector("#forgotPasswordLink").addEventListener("click", () => go("forgotPassword", {}, { title: "استعادة كلمة المرور" }));
  bodyEl.querySelector("#toRegister").addEventListener("click", () => go("register", { returnTo: params.returnTo }, { title: "إنشاء حساب" }));

  const form = bodyEl.querySelector("#loginForm");
  wireGoogle(form, "#loginSubmit", params.returnTo);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    form.querySelectorAll(".field-error").forEach((el) => el.remove());
    const data = Object.fromEntries(new FormData(form));
    const submitBtn = bodyEl.querySelector("#loginSubmit");
    if (submitBtn.disabled) return;
    setLoading(submitBtn, true, "جارٍ الدخول…");
    try {
      await auth.login(data);
      toast("تم تسجيل الدخول بنجاح");
      onAuthenticated(params.returnTo);
    } catch (error) {
      setLoading(submitBtn, false);
      if (error instanceof ApiError && error.errors) applyFieldErrors(form, error.errors);
      toast(error.message, { tone: "error" });
    }
  });
}

export function renderRegisterScreen({ bodyEl, params = {} }) {
  bodyEl.innerHTML = `
    <form id="registerForm" class="form auth-form" novalidate>
      <p class="auth-intro">إنشاء حساب يتيح لك إرسال الطلبات ومتابعتها بأمان.</p>
      <label class="field">
        <span>الاسم الكامل *</span>
        <input name="fullName" required autocomplete="name">
      </label>
      <label class="field">
        <span>رقم الهاتف *</span>
        <input name="phone" required inputmode="tel" autocomplete="tel">
      </label>
      <label class="field">
        <span>البريد الإلكتروني (اختياري)</span>
        <input name="email" type="email" autocomplete="email">
      </label>
      <label class="field">
        <span>كلمة المرور * (8 أحرف على الأقل)</span>
        <div class="password-field">
          <input name="password" type="password" minlength="8" required autocomplete="new-password" id="registerPassword">
          <button type="button" class="icon-btn toggle-password" data-target="registerPassword" aria-label="إظهار كلمة المرور">${icon("eye-off", { size: 26 })}</button>
        </div>
      </label>
      <p class="legal-consent">بإنشاء الحساب فإنك توافق على <button type="button" class="link-btn" data-legal="terms">الشروط والأحكام</button> و<button type="button" class="link-btn" data-legal="privacy">سياسة الخصوصية</button>.</p>
      <button type="submit" class="primary" id="registerSubmit">إنشاء الحساب</button>
      <p class="auth-switch">لديك حساب بالفعل؟ <button type="button" class="link-btn" id="toLogin">تسجيل الدخول</button></p>
    </form>
  `;

  wirePasswordToggle(bodyEl);
  bodyEl.querySelectorAll("[data-legal]").forEach((btn) =>
    btn.addEventListener("click", () => go("legal", { doc: btn.dataset.legal }, { title: btn.textContent }))
  );
  bodyEl.querySelector("#toLogin").addEventListener("click", () => go("login", { returnTo: params.returnTo }, { title: "تسجيل الدخول" }));

  const form = bodyEl.querySelector("#registerForm");
  wireGoogle(form, "#registerSubmit", params.returnTo);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    form.querySelectorAll(".field-error").forEach((el) => el.remove());
    const data = Object.fromEntries(new FormData(form));
    const submitBtn = bodyEl.querySelector("#registerSubmit");
    if (submitBtn.disabled) return;
    setLoading(submitBtn, true, "جارٍ الإنشاء…");
    try {
      await auth.register(data);
      toast("تم إنشاء الحساب بنجاح");
      onAuthenticated(params.returnTo);
    } catch (error) {
      setLoading(submitBtn, false);
      // The phone already has an account (also when a lost response hid a
      // registration that did succeed): straight to sign-in with the number.
      if (error instanceof ApiError && error.status === 409 && /الهاتف/.test(error.message || "")) {
        go("login", { identifier: data.phone, notice: "هذا الرقم لديه حساب بالفعل. سجّل الدخول بكلمة المرور." }, { title: "تسجيل الدخول" });
        return;
      }
      if (error instanceof ApiError && error.errors) applyFieldErrors(form, error.errors);
      toast(error.message, { tone: "error" });
    }
  });
}

export function renderForgotPasswordScreen({ bodyEl }) {
  bodyEl.innerHTML = `
    <form id="forgotForm" class="form auth-form" novalidate>
      <p class="auth-intro">أدخل رقم هاتفك المسجل، وسنرسل لك رمز تحقق عبر واتساب لإعادة تعيين كلمة المرور.</p>
      <label class="field">
        <span>رقم الهاتف *</span>
        <input name="phone" required inputmode="tel" autocomplete="tel">
      </label>
      <button type="submit" class="primary" id="forgotSubmit">إرسال رمز التحقق</button>
      <div id="otpSupportSlot"></div>
    </form>
  `;
  const form = bodyEl.querySelector("#forgotForm");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const phone = new FormData(form).get("phone");
    const submitBtn = bodyEl.querySelector("#forgotSubmit");
    setLoading(submitBtn, true, "جارٍ الإرسال…");
    try {
      await auth.requestPasswordReset(phone);
      toast("إذا كان الرقم مسجلاً، طلبنا إرسال رمز التحقق إليه عبر واتساب");
      go("resetPassword", { phone }, { title: "تعيين كلمة مرور جديدة" });
    } catch (error) {
      setLoading(submitBtn, false);
      if (!(await showOtpSupport(bodyEl.querySelector("#otpSupportSlot"), error, { context: "استعادة كلمة المرور" }))) {
        toast(error.message, { tone: "error" });
      }
    }
  });
}

export function renderResetPasswordScreen({ bodyEl, params }) {
  bodyEl.innerHTML = `
    <form id="resetForm" class="form auth-form" novalidate>
      <p class="auth-intro">أدخل رمز التحقق المرسل عبر واتساب إلى ${esc(params.phone || "")} وكلمة المرور الجديدة.</p>
      <label class="field">
        <span>رمز التحقق (6 أرقام) *</span>
        <input name="code" required inputmode="numeric" maxlength="6" pattern="\\d{6}">
      </label>
      <label class="field">
        <span>كلمة المرور الجديدة * (8 أحرف على الأقل)</span>
        <input name="newPassword" type="password" minlength="8" required autocomplete="new-password">
      </label>
      <button type="submit" class="primary" id="resetSubmit">تعيين كلمة المرور</button>
      <button type="button" class="link-btn" id="resendCode">إعادة إرسال الرمز</button>
    </form>
  `;

  // A new code can be asked for after a minute; the seconds left are shown.
  const resend = bodyEl.querySelector("#resendCode");
  let timer = 0;
  const wait = (seconds) => {
    clearInterval(timer);
    let left = seconds;
    const tick = () => {
      if (!resend.isConnected) return clearInterval(timer);
      resend.disabled = left > 0;
      resend.textContent = left > 0 ? `إعادة إرسال الرمز بعد ${left} ثانية` : "إعادة إرسال الرمز";
      if (left <= 0) clearInterval(timer);
      left -= 1;
    };
    tick();
    timer = setInterval(tick, 1000);
  };
  wait(60);
  resend.addEventListener("click", async () => {
    try {
      await auth.requestPasswordReset(params.phone);
      toast("طلبنا إرسال رمز جديد عبر واتساب");
      wait(60);
    } catch (error) {
      toast(error.message, { tone: "error" });
    }
  });

  const form = bodyEl.querySelector("#resetForm");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    const submitBtn = bodyEl.querySelector("#resetSubmit");
    setLoading(submitBtn, true, "جارٍ الحفظ…");
    try {
      await auth.resetPassword({ phone: params.phone, code: data.code, newPassword: data.newPassword });
      toast("تم تعيين كلمة المرور، سجّل الدخول الآن");
      go("login", {}, { title: "تسجيل الدخول", root: true });
    } catch (error) {
      setLoading(submitBtn, false);
      toast(error.message, { tone: "error" });
    }
  });
}

function wirePasswordToggle(bodyEl) {
  bodyEl.querySelectorAll(".toggle-password").forEach((btn) => {
    btn.addEventListener("click", () => {
      const input = bodyEl.querySelector(`#${btn.dataset.target}`);
      if (!input) return;
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      btn.innerHTML = icon(show ? "eye" : "eye-off", { size: 26 });
      btn.setAttribute("aria-label", show ? "إخفاء كلمة المرور" : "إظهار كلمة المرور");
    });
  });
}
