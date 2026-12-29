// The parts every step-by-step request shares: the rail, the step's heading,
// its body and the one action. Used by the server-described form
// (application-form.js) and by Umrah and Egypt (intake.js).
import { railHtml, stepHeadHtml, arabicNumber } from "./step-rail.js";
import { setFlowMode } from "./router.js";
import { icon } from "./icons.js";
import { photoHtml } from "./photos.js";

export function flowHtml({ steps, current, done, body, esc, head = {}, errorsId = "stepErrors" }) {
  return `
    <div class="nx-flow">
      ${railHtml(steps, current, done, esc)}
      <div class="nx-flow-main">
        ${stepHeadHtml(steps, current, esc, head)}
        <div class="nx-step-body nx-step-in" data-step="${esc(current)}">${body}</div>
        <div class="step-errors" id="${errorsId}" role="alert" hidden></div>
      </div>
    </div>`;
}

export function actionsHtml({ primary, primaryId = "nextStepBtn", type = "button", back = true, disabled = false, later = true }) {
  return `
    <button type="${type}" class="primary" id="${primaryId}" ${disabled ? 'disabled aria-disabled="true"' : ""}>${icon("arrow-right", { size: 26 })}<span>${primary}</span></button>
    ${later ? '<button type="button" class="secondary nx-later" id="saveLaterBtn">حفظ ومتابعة لاحقًا</button>' : ""}
    ${back ? '<button type="button" class="link-btn nx-prev" id="prevStepBtn">الخطوة السابقة</button>' : ""}`;
}

/** After a move: the tabs give way, the page starts at the top and the title is read out. */
export function enterStep(root, { focus = true } = {}) {
  setFlowMode(true);
  if (!focus) return;
  window.scrollTo({ top: 0, behavior: "instant" });
  root.querySelector("#stepTitle")?.focus({ preventScroll: true });
}

/** The journey's photograph across the top of a light step; nothing where there is none. */
export const stepPhotoHtml = (key) => { const image = photoHtml(key, { eager: true }); return image ? `<div class="nx-page-photo">${image}</div>` : ""; };
export const tipHtml = (text, iconName = "passport") => `<p class="nx-tip"><span class="nx-tip-icon">${icon(iconName, { size: 30 })}</span><b>${text}</b></p>`;

/** «عدد»: two large buttons around the number. */
export function countHtml({ label, value, min, max, esc, hint = "" }) {
  return `
    <div role="group" aria-label="${esc(label)}">
      <div class="nx-count">
        <button type="button" data-count="1" aria-label="أكثر" ${value >= max ? "disabled" : ""}>+</button>
        <output aria-live="polite" id="countValue">${arabicNumber(value)}</output>
        <button type="button" data-count="-1" aria-label="أقل" ${value <= min ? "disabled" : ""}>−</button>
      </div>
      ${hint ? `<p class="field-hint">${esc(hint)}</p>` : ""}
    </div>`;
}

export const savedText = (at) => (at ? `حُفظ على هذا الهاتف ${new Intl.DateTimeFormat("ar-SD", { hour: "numeric", minute: "2-digit" }).format(new Date(at))}. الملفات لا تُحفظ.` : "");
