// The sailing on its own page: a month at a glance, the chosen day, then each
// ship that leaves on it. The website uses an identical copy
// (web/src/lib/ferry-choice.js); mobile/tests/shared-with-website.test.mjs
// checks that. Every sailing, time, carrier and price is the server's own.
export function sailingDays(options = []) {
  const days = new Map();
  for (const option of options) {
    const day = /\d{4}-\d{2}-\d{2}/.exec(option.label)?.[0] || "";
    if (!days.has(day)) days.set(day, []);
    days.get(day).push({ ...option, text: option.label.split(" — ").slice(1).join(" · ") || option.label });
  }
  return [...days].map(([day, rows]) => ({ day, rows })).sort((a, b) => a.day.localeCompare(b.day));
}
const arabic = (value) => String(value).replace(/\d/g, (digit) => "٠١٢٣٤٥٦٧٨٩"[digit]);
const at = (day) => new Date(`${day}T12:00:00Z`);
const format = (options) => new Intl.DateTimeFormat("ar-SD-u-nu-arab-ca-gregory", { timeZone: "UTC", ...options });
export const dayText = (day) => (day ? format({ weekday: "long", day: "numeric", month: "long" }).format(at(day)) : "رحلات أخرى");
export const countText = (count) => (count === 1 ? "رحلة واحدة" : count === 2 ? "رحلتان" : count < 11 ? `${arabic(count)} رحلات` : `${arabic(count)} رحلة`);
export const WEEK = [["سبت", "السبت"], ["أحد", "الأحد"], ["اثن", "الاثنين"], ["ثلا", "الثلاثاء"], ["أرب", "الأربعاء"], ["خمي", "الخميس"], ["جمع", "الجمعة"]];

/** The months that have sailings; `day` falls on the chosen sailing, or on the first one. */
export function sailingCalendar(options = [], value = "", wanted = "") {
  const days = sailingDays(options);
  const dated = days.filter((entry) => entry.day);
  const chosen = days.find((entry) => entry.rows.some((row) => row.value === value));
  const current = dated.find((entry) => entry.day === wanted) || (chosen?.day ? chosen : dated[0]) || null;
  const months = [...new Set(dated.map((entry) => entry.day.slice(0, 7)))].map((key) => {
    const first = at(`${key}-01`);
    const length = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
    const cells = Array.from({ length }, (_, index) => {
      const day = `${key}-${String(index + 1).padStart(2, "0")}`;
      return { day, text: arabic(index + 1), count: dated.find((entry) => entry.day === day)?.rows.length || 0 };
    });
    // The week starts on Saturday.
    return { key, title: format({ month: "long", year: "numeric" }).format(first), lead: (first.getUTCDay() + 1) % 7, cells };
  });
  const index = Math.max(0, months.findIndex((month) => month.key === current?.day.slice(0, 7)));
  return { days, months, index, day: current?.day || "" };
}
/** The first sailing day of the month beside this one, to move the calendar there. */
export const monthDay = (calendar, step) => calendar.months[calendar.index + step]?.cells.find((cell) => cell.count)?.day || "";

export function sailingFieldHtml(field, value, esc, wanted = "") {
  const calendar = sailingCalendar(field.options, value, wanted);
  const month = calendar.months[calendar.index];
  const arrow = (step, label, sign) => `<button type="button" data-cal="${esc(monthDay(calendar, step))}" aria-label="${label}" ${monthDay(calendar, step) ? "" : "disabled"}>${sign}</button>`;
  return `
    <fieldset class="nx-choices nx-sailings" data-field="c.${esc(field.key)}"><legend>${esc(field.label)}${field.required ? " *" : ""}</legend>
      ${month ? `<div class="nx-cal" role="group" aria-label="أيام الرحلات">
        <div class="nx-cal-head">${arrow(-1, "الشهر السابق", "‹")}<b aria-live="polite">${esc(month.title)}</b>${arrow(1, "الشهر التالي", "›")}</div>
        <div class="nx-cal-grid">${WEEK.map(([short]) => `<span class="nx-cal-week" aria-hidden="true">${short}</span>`).join("")}
          ${month.cells.map((cell, index) => (cell.count
            ? `<button type="button" class="nx-cal-day" data-cal="${cell.day}" aria-pressed="${cell.day === calendar.day}" aria-label="${esc(dayText(cell.day))}، ${countText(cell.count)}" ${index ? "" : `style="grid-column-start:${month.lead + 1}"`}>${cell.text}<i aria-hidden="true">${"•".repeat(Math.min(cell.count, 3))}</i></button>`
            : `<span class="nx-cal-day" aria-hidden="true" ${index ? "" : `style="grid-column-start:${month.lead + 1}"`}>${cell.text}</span>`)).join("")}</div>
        <p class="nx-cal-key"><i aria-hidden="true">•</i> يوم فيه رحلة</p>
      </div>` : ""}
      ${calendar.days.map(({ day, rows }) => `<div class="nx-stack" data-cal-rows="${day}" ${day && day !== calendar.day ? "hidden" : ""}><p class="nx-day">${esc(dayText(day))}</p>${rows.map((row) => `
        <label class="nx-choice"><input type="radio" name="c.${esc(field.key)}" value="${esc(row.value)}" aria-label="${esc(row.label)}" ${row.value === value ? "checked" : ""}><span class="nx-sailing"><b>${esc(row.text || row.label)}</b>${row.note ? `<small>${esc(row.note)}</small>` : ""}</span></label>`).join("")}</div>`).join("")}
      ${field.options?.length ? "" : '<p class="info-note">لا رحلات منشورة لهذا الاتجاه الآن. أرسل طلبًا خاصًا.</p>'}
    </fieldset>`;
}
export function directionSwap(field, value, esc) {
  const other = field.options?.length === 2 && field.options.find((option) => option.value !== value);
  return value && other ? `<button type="button" class="chip-btn" data-swap="${esc(other.value)}">⇄ عكس الاتجاه<span class="sr-only"> إلى ${esc(other.label)}</span></button>` : "";
}
