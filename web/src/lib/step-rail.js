// The slim line of steps on the right of every form: where you are, what is
// done (tap to change it) and what comes next. Pure HTML, tested without a DOM.
const DIGITS = "٠١٢٣٤٥٦٧٨٩";
export const arabicNumber = (value) => String(value).replace(/\d/g, (digit) => DIGITS[Number(digit)]);
export const stepCountText = (index, total) => `الخطوة ${arabicNumber(index + 1)} من ${arabicNumber(total)}`;

/** steps: [{ key, title }]; done: keys already valid. A later step is only described. */
export function railHtml(steps, currentKey, done, esc) {
  const at = steps.findIndex((step) => step.key === currentKey);
  return `
    <ol class="nx-rail" aria-label="خطوات الطلب">
      ${steps.map((step, index) => {
        const state = step.key === currentKey ? "current" : index < at || done.has(step.key) ? "done" : "next";
        const dot = `<span class="nx-dot" aria-hidden="true">${state === "done" ? '<svg viewBox="0 0 24 24" width="14" height="14"><path d="m5 12.500 4.500 4.500L19 7" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>' : ""}</span>`;
        const said = { current: "الخطوة الحالية", done: "مكتملة، اضغط للتعديل", next: "لاحقًا" }[state];
        return `<li class="nx-rail-step" data-state="${state}" data-rail="${esc(step.key)}"${state === "current" ? ' aria-current="step"' : ""}>${state === "done"
          ? `<button type="button" class="nx-rail-btn" data-go-step="${esc(step.key)}" aria-label="${esc(step.title)}، ${said}">${dot}</button>`
          : `<span class="nx-rail-btn">${dot}<span class="sr-only">${esc(step.title)}، ${said}</span></span>`}</li>`;
      }).join("")}
    </ol>`;
}

export function stepHeadHtml(steps, currentKey, esc, { title = "", sub = "", hint = "" } = {}) {
  const index = Math.max(0, steps.findIndex((step) => step.key === currentKey));
  return `
    <header class="nx-step-head">
      <p class="nx-step-count" data-step-key="${esc(currentKey)}">${stepCountText(index, steps.length)}${sub ? ` <span class="nx-step-sub">· ${esc(sub)}</span>` : ""}</p>
      <h2 class="nx-step-title" id="stepTitle" tabindex="-1">${esc(title || steps[index]?.title || "")}</h2>
      ${hint ? `<p class="nx-step-hint">${esc(hint)}</p>` : ""}
    </header>`;
}
