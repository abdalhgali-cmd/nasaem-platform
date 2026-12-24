import { icon } from "./icons.js";
import { esc } from "./ui.js";

const screens = new Map();
const stack = [];
let screenEl;
let navEl;
let onEmptyStack = null;
let renderGeneration = 0;

// options.chrome === false: a full-bleed screen (welcome, onboarding) that
// draws its own layout instead of the standard header bar.
export function registerScreen(name, render, options = {}) {
  screens.set(name, { render, chrome: options.chrome !== false });
}

export function initRouter({ screenElement, navElement, emptyStackHandler }) {
  screenEl = screenElement;
  navEl = navElement;
  onEmptyStack = emptyStackHandler;
}

// direction: "forward" (go), "back" (back), "fade" (tab switch / new root).
// The animation itself is pure CSS (css/motion.css) on transform/opacity and
// is switched off under prefers-reduced-motion.
// A screen with steps of its own (the Umrah flow) answers «رجوع» one step at
// a time: it returns true while it handled it. Cleared on every navigation.
let backInterceptor = null;
export function setBackInterceptor(fn) {
  backInterceptor = typeof fn === "function" ? fn : null;
}
/** True when the current screen took the back press (one step back inside it). */
export function interceptBack() {
  try {
    return Boolean(backInterceptor?.());
  } catch {
    return false;
  }
}

// A request being filled in: the bottom tabs give way to the step's action.
export const setFlowMode = (on) => { if (globalThis.document?.body) document.body.dataset.flow = on ? "1" : "0"; };

async function render(entry, { isRoot = false, direction = "fade" } = {}) {
  const generation = ++renderGeneration;
  backInterceptor = null;
  setFlowMode(false);
  const definition = screens.get(entry.name);
  if (!definition) {
    console.error(`[router] unknown screen: ${entry.name}`);
    return;
  }

  screenEl.scrollTop = 0;
  window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  screenEl.dataset.chrome = definition.chrome ? "1" : "0";
  screenEl.dataset.screen = entry.name;
  screenEl.innerHTML = definition.chrome
    ? `
    <header class="screen-head ${isRoot ? "screen-head-root" : ""}">
      ${isRoot ? "" : `<button class="icon-btn back-btn" aria-label="رجوع">${icon("chevron-start", { size: 24 })}</button>`}
      <h1>${esc(entry.title || "")}</h1>
      <span class="screen-head-spacer"></span>
    </header>
    <div class="screen-body screen-enter screen-enter-${direction}" id="screenBody"></div>
  `
    : `<div class="screen-body screen-body-bleed screen-enter screen-enter-${direction}" id="screenBody"></div>`;

  if (!isRoot) {
    screenEl.querySelector(".back-btn")?.addEventListener("click", () => {
      if (!interceptBack()) back();
    });
  }

  const bodyEl = screenEl.querySelector("#screenBody");
  const result = await definition.render({
    params: entry.params,
    bodyEl,
    setTitle: (t) => {
      if (generation !== renderGeneration) return;
      const h1 = screenEl.querySelector(".screen-head h1");
      if (h1) h1.textContent = t;
    },
  });
  // A customer may leave a loading screen, or return to the same history
  // entry while its first render is still pending. Only the newest render
  // owns the header, active tab and focus; retire any late view resources.
  if (generation !== renderGeneration || stack[stack.length - 1] !== entry) {
    result?.cleanup?.();
    return;
  }
  if (direction === "back" && entry.scrollY) requestAnimationFrame(() => window.scrollTo({ top: entry.scrollY, behavior: "instant" }));
  entry.cleanup = result?.cleanup || null;
  updateNavActive(entry.tab);
  // Screen readers land on the new screen's title, not on a stale control.
  const heading = screenEl.querySelector(".screen-head h1, h1, h2");
  if (heading && heading.textContent.trim()) {
    if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
    heading.focus({ preventScroll: true });
  }
}

export async function go(name, params = {}, { title = "", tab = null, root = false } = {}) {
  if (root) {
    stack.forEach((entry) => entry.cleanup?.());
    stack.length = 0;
  } else {
    const leaving = stack[stack.length - 1];
    if (leaving) leaving.scrollY = window.scrollY;
    leaving?.cleanup?.();
  }
  const entry = { name, params, title, tab: tab || stack[stack.length - 1]?.tab || null };
  stack.push(entry);
  await render(entry, { isRoot: stack.length === 1, direction: root ? "fade" : "forward" });
}

export async function replace(name, params = {}, { title = "", tab = null } = {}) {
  const prev = stack.pop();
  prev?.cleanup?.();
  const entry = { name, params, title, tab: tab || prev?.tab || null };
  stack.push(entry);
  await render(entry, { isRoot: stack.length === 1 });
}

export async function back() {
  if (stack.length <= 1) {
    onEmptyStack?.();
    return;
  }
  const popped = stack.pop();
  popped.cleanup?.();
  await render(stack[stack.length - 1], { isRoot: stack.length === 1, direction: "back" });
}

export async function goToTab(tabName, rootScreen, { title = "" } = {}) {
  stack.forEach((entry) => entry.cleanup?.());
  stack.length = 0;
  const entry = { name: rootScreen, params: {}, title, tab: tabName };
  stack.push(entry);
  await render(entry, { isRoot: true });
}

/** The screen on top: { name, params, tab }, or null. */
export function currentEntry() {
  const entry = stack[stack.length - 1];
  return entry ? { name: entry.name, params: { ...(entry.params || {}) }, tab: entry.tab || null } : null;
}

export function currentTab() {
  return stack[stack.length - 1]?.tab || null;
}

function updateNavActive(tab) {
  if (!navEl) return;
  navEl.querySelectorAll("button[data-tab]").forEach((btn, i) => {
    const active = btn.dataset.tab === tab;
    btn.classList.toggle("active", active);
    if (active) {
      btn.setAttribute("aria-current", "page");
      navEl.style.setProperty("--tab", String(i)); // slides the gold indicator (css/motion.css)
    } else {
      btn.removeAttribute("aria-current");
    }
  });
}

export function stackDepth() {
  return stack.length;
}
