// The ferry's sailing choice: the days first, then each ship with its times
// and operator, exactly as the server lists them (backend ferries/ferry-booking.js).
export function sailingDays(options = []) {
  const days = new Map();
  for (const option of options) {
    const day = /\d{4}-\d{2}-\d{2}/.exec(option.label)?.[0] || "";
    if (!days.has(day)) days.set(day, []);
    days.get(day).push({ ...option, text: option.label.split(" — ").slice(1).join(" · ") || option.label });
  }
  return [...days].map(([day, rows]) => ({ day, rows })).sort((a, b) => a.day.localeCompare(b.day));
}
const dayText = (day) => (day ? new Intl.DateTimeFormat("ar-SD-u-nu-arab", { weekday: "long", day: "numeric", month: "long" }).format(new Date(`${day}T12:00:00`)) : "رحلات أخرى");

export function sailingFieldHtml(field, value, esc) {
  return `
    <fieldset class="nx-choices" data-field="${esc(field.key)}"><legend>${esc(field.label)}</legend>
      ${sailingDays(field.options).map(({ day, rows }) => `<p class="nx-day">${esc(dayText(day))}</p>${rows.map((row) => `
        <label class="nx-choice"><input type="radio" name="c.${esc(field.key)}" value="${esc(row.value)}" aria-label="${esc(row.label)}" ${row.value === value ? "checked" : ""}><span>${esc(row.text || row.label)}</span></label>`).join("")}`).join("")}
      ${field.options?.length ? "" : '<p class="info-note">لا رحلات منشورة لهذا الاتجاه الآن. أرسل طلبًا خاصًا.</p>'}
    </fieldset>`;
}
export function directionSwap(field, value, esc) {
  const other = field.options?.length === 2 && field.options.find((option) => option.value !== value);
  return value && other ? `<button type="button" class="chip-btn" data-swap="${esc(other.value)}">⇄ عكس الاتجاه<span class="sr-only"> إلى ${esc(other.label)}</span></button>` : "";
}
