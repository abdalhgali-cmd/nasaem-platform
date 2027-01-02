import { icon } from "./icons.js";
import { offlineBanner, confirmDialog, toast } from "./ui.js";
import { registerScreen, initRouter, go, goToTab, back, stackDepth, currentTab, currentEntry, interceptBack } from "./router.js";
import * as auth from "./auth.js";

import { renderWelcomeScreen, renderLoginScreen, renderRegisterScreen, renderForgotPasswordScreen, renderResetPasswordScreen, setOnAuthenticated } from "./screens/auth-screens.js";
import { renderHomeScreen, resumeDraft } from "./screens/home.js";
import { renderHelpScreen } from "./screens/help.js";
import { adoptGuestDraft, removeOldDrafts, setDraftOwner } from "./drafts.js";
import { renderSmartGuideScreen } from "./screens/smart-guide.js";
import { renderServicesScreen, renderVisasHubScreen, renderPackagesHubScreen, renderServiceDetailScreen } from "./screens/services.js";
import { renderUmrahScreen } from "./screens/umrah.js";
import { renderFlightsScreen } from "./screens/flights.js";
import { renderTicketsScreen } from "./screens/tickets.js";
import { renderFerriesScreen } from "./screens/ferries.js";
import { renderHotelsScreen } from "./screens/hotels.js";
import { renderEgyptClearanceScreen } from "./screens/egypt-clearance.js";
import { renderSaudiFamilyVisitScreen } from "./screens/saudi-family-visit.js";
import { renderRequestSubmittedScreen } from "./screens/intake.js";
import { renderRequestPaymentScreen } from "./screens/request-payment.js";
import { renderRequestsTabScreen, renderRequestDetailScreen, renderOrderDetailScreen, renderTrackedRequestDetailScreen, renderGuestTrackingScreen } from "./screens/requests.js";
import { renderSupportScreen } from "./screens/support.js";
import { renderNotificationsScreen } from "./screens/notifications.js";
import { renderAccountScreen, renderEditProfileScreen, renderChangePasswordScreen, renderMyDocumentsScreen, setOnLoggedOut, setOnReplayOnboarding } from "./screens/account.js";
import { renderSecurityScreen } from "./screens/security.js";
import { renderVisaServicesScreen } from "./screens/visa-services.js";
import { renderOnboardingScreen, isOnboardingDone, markOnboardingDone } from "./screens/onboarding.js";
import { renderSavedTravelersScreen, renderTravelFilesScreen, renderTripDetailScreen, renderTripsScreen } from "./screens/trips.js";
import { renderAboutScreen } from "./screens/about.js";
import { renderLegalScreen } from "./screens/legal.js";
import { renderServiceInfoScreen } from "./screens/service-info.js";
import { launchRoute } from "./experience-core.js";
import { inactivityExpired, resumeTarget } from "./session-core.js";
import { tapFeedback } from "./motion.js";
import { CONFIG } from "./config.js";
import { showEnvironmentBadge } from "./environment.js";

const screenEl = document.getElementById("screen");
const navEl = document.getElementById("bottomNav");

function registerAllScreens() {
  registerScreen("visaServices", renderVisaServicesScreen);
  registerScreen("onboarding", renderOnboardingScreen, { chrome: false });
  registerScreen("welcome", (ctx) => renderWelcomeScreen({
    ...ctx,
    params: {
      ...ctx.params,
      // The choice is remembered: the welcome is not shown again.
      onContinueAsGuest: () => { markOnboardingDone(); enterShell("home"); },
      onTrackRequest: () => { markOnboardingDone(); enterShell("requests"); },
    },
  }), { chrome: false });
  registerScreen("about", renderAboutScreen);
  registerScreen("legal", renderLegalScreen);
  registerScreen("login", renderLoginScreen, { chrome: false });
  registerScreen("register", renderRegisterScreen);
  registerScreen("forgotPassword", renderForgotPasswordScreen);
  registerScreen("resetPassword", renderResetPasswordScreen);

  registerScreen("home", renderHomeScreen, { chrome: false });
  registerScreen("smartGuide", renderSmartGuideScreen);
  registerScreen("services", renderServicesScreen);
  registerScreen("visasHub", renderVisasHubScreen);
  registerScreen("packagesHub", renderPackagesHubScreen);
  registerScreen("serviceInfo", renderServiceInfoScreen);
  registerScreen("serviceDetail", renderServiceDetailScreen);
  registerScreen("umrah", renderUmrahScreen);
  registerScreen("tickets", renderTicketsScreen);
  registerScreen("flights", renderFlightsScreen);
  registerScreen("ferries", renderFerriesScreen);
  registerScreen("hotels", renderHotelsScreen);
  registerScreen("egyptClearance", renderEgyptClearanceScreen);
  registerScreen("saudiFamilyVisit", renderSaudiFamilyVisitScreen);
  registerScreen("requestSubmitted", renderRequestSubmittedScreen);
  registerScreen("requestPayment", renderRequestPaymentScreen);

  registerScreen("help", renderHelpScreen);
  registerScreen("requests", renderRequestsTabScreen);
  registerScreen("trips", renderTripsScreen);
  registerScreen("tripDetail", renderTripDetailScreen);
  registerScreen("travelFiles", renderTravelFilesScreen);
  registerScreen("savedTravelers", renderSavedTravelersScreen);
  registerScreen("requestDetail", renderRequestDetailScreen);
  registerScreen("orderDetail", renderOrderDetailScreen);

  registerScreen("support", renderSupportScreen);
  registerScreen("notifications", renderNotificationsScreen);

  registerScreen("account", renderAccountScreen);
  registerScreen("editProfile", renderEditProfileScreen);
  registerScreen("changePassword", renderChangePasswordScreen);
  registerScreen("myDocuments", renderMyDocumentsScreen);
  registerScreen("security", renderSecurityScreen);

  registerScreen("trackedRequestDetail", renderTrackedRequestDetailScreen);
  registerScreen("guestTracking", renderGuestTrackingScreen);
}

// The app is usable without an account: every launch ends on the public
// shell (Home, Services, Requests, Account). An account session, if one is
// stored, is checked in the background and only unlocks account content.
const TAB_TITLES = { home: "", requests: "طلباتي", help: "المساعدة", account: "حسابي" };
const ACCOUNT_DEPENDENT_TABS = new Set(["home", "requests", "account"]);
const SESSION_ENDED_NOTICE = "انتهت جلسة حسابك. يمكنك متابعة التصفح، وسجّل الدخول متى شئت لعرض حسابك.";

async function enterShell(tab = "home") {
  navEl.hidden = false;
  await goToTab(tab, tab, { title: TAB_TITLES[tab] ?? "" });
}

async function showOnboarding({ replay = false } = {}) {
  navEl.hidden = true;
  await go("onboarding", { onFinish: () => enterShell(replay ? "account" : "home") }, { root: true });
}

async function showWelcome() {
  navEl.hidden = true;
  await go("welcome", {}, { root: true });
}

async function startFromStoredSession() {
  const stored = await auth.loadStoredSession();
  const onboardingDone = await isOnboardingDone();
  // Customers who already had a session before this version never need the intro.
  if (stored.kind !== "none" && !onboardingDone) markOnboardingDone();
  if (launchRoute({ storedKind: stored.kind, onboardingDone }) === "welcome") await showWelcome();
  else await enterShell("home");

  // Saved account (no biometric lock): confirm it with the server without
  // holding up the public screens. A biometric-locked account stays locked
  // until the customer opens account content (screens/account.js).
  if (stored.kind === "token") {
    auth.verifySession().then((result) => {
      if (result.state === auth.SessionState.EXPIRED) toast(SESSION_ENDED_NOTICE);
    });
  }
}

// Account state changed (verified, locked, expired, signed out): re-draw the
// account-dependent tab the customer is looking at, if they are on its root.
// The request to reopen once the account is unlocked (set by the inactivity lock).
let resumeAfterUnlock = null;

function wireAccountStateRefresh() {
  auth.onAccountStateChange(() => {
    if (resumeAfterUnlock && auth.isAccountUnlocked()) {
      const { requestId } = resumeAfterUnlock;
      resumeAfterUnlock = null;
      goToTab("requests", "requests", { title: TAB_TITLES.requests ?? "" })
        .then(() => go("requestDetail", { requestId }, { title: "تفاصيل الطلب", tab: "requests" }));
      return;
    }
    // Signed out or expired: nothing to resume into.
    if (resumeAfterUnlock && [auth.SessionState.EXPIRED, auth.SessionState.NO_SESSION].includes(auth.getSessionState())) resumeAfterUnlock = null;
    const tab = currentTab();
    if (navEl.hidden || stackDepth() !== 1 || !ACCOUNT_DEPENDENT_TABS.has(tab)) return;
    goToTab(tab, tab, { title: TAB_TITLES[tab] ?? "" });
  });
}

// Light status-bar icons over the navy strip, on every Android version (see
// capacitor.config.ts). Both plugins write the same window flag; setting it
// from here wins over any default applied while the bridge started.
function applySystemBarStyle() {
  const plugins = window.Capacitor?.Plugins || {};
  plugins.SystemBars?.setStyle?.({ style: "LIGHT" })?.catch?.(() => {});
  plugins.StatusBar?.setStyle?.({ style: "LIGHT" })?.catch?.(() => {});
}

function wireBottomNav() {
  navEl.querySelectorAll("button[data-tab]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      tapFeedback();
      const tab = btn.dataset.tab;
      if (currentTab() === tab && stackDepth() === 1) return; // already at tab root
      await goToTab(tab, tab, { title: TAB_TITLES[tab] ?? "" });
    });
  });
}

function wireBackButton() {
  const AppPlugin = window.Capacitor?.Plugins?.App;
  if (!AppPlugin) return;
  AppPlugin.addListener("backButton", () => {
    // A screen with its own steps goes back one step first (nothing typed or
    // picked is lost).
    if (interceptBack()) return;
    if (stackDepth() > 1) {
      back();
      return;
    }
    // At a tab root (or the auth flow's first screen): confirm exit rather
    // than leaving the Android back button feeling broken or silently
    // backgrounding without feedback.
    if (confirmDialog("هل تريد إغلاق التطبيق؟")) {
      AppPlugin.exitApp();
    }
  });
}

// Biometric accounts lock again after INACTIVITY_LOCK_MS in the background
// or without a touch; an account or requests screen then goes back to its
// root, which shows the locked state instead of the customer's data.
function wireInactivityLock() {
  let lastActive = Date.now();
  let swallowClick = false;
  // Only a biometric-protected account is locked; kept current so the
  // touch handler can decide synchronously.
  let lockable = false;
  const refreshLockable = async () => { lockable = await auth.biometricLockEnabled(); };
  refreshLockable();
  auth.onAccountStateChange(refreshLockable);
  const lock = async () => {
    const target = resumeTarget(currentEntry());
    if (!(await auth.lockAfterInactivity())) return;
    resumeAfterUnlock = target;
    const tab = currentTab();
    if (!navEl.hidden && (tab === "account" || tab === "requests")) goToTab(tab, tab, { title: TAB_TITLES[tab] ?? "" });
  };
  // The touch that wakes an idle signed-in app only locks it: it must not
  // also run what it landed on before the lock is in place.
  document.addEventListener("pointerdown", (event) => {
    const idle = inactivityExpired(lastActive);
    lastActive = Date.now();
    if (!idle || !lockable || !auth.isAccountUnlocked()) return;
    swallowClick = true;
    event.preventDefault();
    event.stopPropagation();
    lock();
  }, { capture: true });
  document.addEventListener("click", (event) => {
    if (!swallowClick) return;
    swallowClick = false;
    event.preventDefault();
    event.stopPropagation();
  }, { capture: true });
  document.addEventListener("keydown", () => { lastActive = Date.now(); }, { capture: true, passive: true });
  // An idle screen locks by itself too, without waiting for a touch.
  setInterval(() => {
    refreshLockable();
    if (lockable && inactivityExpired(lastActive) && auth.isAccountUnlocked()) lock();
  }, 30 * 1000);
  const AppPlugin = window.Capacitor?.Plugins?.App;
  AppPlugin?.addListener?.("pause", () => { lastActive = Date.now(); });
  AppPlugin?.addListener?.("resume", () => {
    const idle = inactivityExpired(lastActive);
    lastActive = Date.now();
    if (idle) lock();
  });
}

function wireConnectivity() {
  const update = () => offlineBanner(!navigator.onLine);
  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  update();
}

async function boot() {
  removeOldDrafts();
  // Drafts belong to whoever is signed in; registered before any screen redraws.
  auth.onAccountStateChange(() => setDraftOwner(auth.isAccountUnlocked() ? auth.getCustomer()?.id : null));
  registerAllScreens();
  showEnvironmentBadge(CONFIG);
  initRouter({ screenElement: screenEl, navElement: navEl, emptyStackHandler: () => {} });
  wireBottomNav();
  wireBackButton();
  wireConnectivity();
  wireInactivityLock();
  applySystemBarStyle();
  window.Capacitor?.Plugins?.App?.addListener?.("resume", applySystemBarStyle);

  // Signing in / creating an account lands on the account tab; signing out
  // returns to the public home. Neither is ever required to use the app.
  // A request being filled in when the customer chose to sign in goes on where it was.
  setOnAuthenticated(async (returnTo) => {
    markOnboardingDone();
    if (returnTo && (await adoptGuestDraft(returnTo, auth.getCustomer()?.id))) {
      await enterShell("home");
      resumeDraft({ item: returnTo });
      return;
    }
    enterShell("account");
  });
  setOnLoggedOut(() => enterShell("home"));
  setOnReplayOnboarding(() => showOnboarding({ replay: true }));
  auth.setOnSessionEnded(() => toast(SESSION_ENDED_NOTICE));
  wireAccountStateRefresh();

  await startFromStoredSession();

  window.Capacitor?.Plugins?.SplashScreen?.hide();
}

boot().catch((error) => {
  console.error("[app] boot failed", error);
  screenEl.innerHTML = `
    <div class="boot-error">
      ${icon("alert", { size: 32 })}
      <h2>تعذر تشغيل التطبيق</h2>
      <p>${error.message || "حدث خطأ غير متوقع"}</p>
      <button class="primary" onclick="location.reload()">إعادة المحاولة</button>
    </div>`;
  window.Capacitor?.Plugins?.SplashScreen?.hide();
});
