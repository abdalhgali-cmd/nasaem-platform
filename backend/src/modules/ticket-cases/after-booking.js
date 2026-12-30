// What a customer may ask for after the ticket is paid, beyond changing or
// cancelling it. Each is off until a manager turns it on (Setting
// AFTER_BOOKING_SERVICES), and follows the same path as a ticket change:
// asked → priced with its conditions → agreed → paid → carried out by staff.
// Nothing here talks to an airline, and nothing is issued by the system.
import { z } from "zod";
import prisma from "../../config/database.js";
import { SUPPORTED_CURRENCIES } from "../../utils/enums.js";

const note = { key: "note", label: "تفاصيل أو ملاحظة", type: "TEXT", maxLength: 300 };
const choice = (key, label, options) => ({ key, label, type: "SELECT", required: true, options: Object.entries(options).map(([value, text]) => ({ value, label: text })) });
export const EXTRAS = Object.freeze({
  CHECK_IN: { label: "المساعدة في إنهاء إجراءات السفر", hint: "ينهي الموظف الإجراءات لدى الشركة في الوقت الذي تسمح به، ثم يرفع بطاقة الصعود إن أصدرتها الشركة.", fields: [note] },
  BAGGAGE: { label: "أمتعة إضافية", hint: "يتحقق الموظف من سعر الشركة وتوفر الوزن قبل أن تدفع.", fields: [{ key: "pieces", label: "عدد القطع", type: "NUMBER", required: true, min: 1, max: 9 }, { key: "weightKg", label: "وزن القطعة بالكيلوغرام", type: "NUMBER", required: false, min: 1, max: 50 }, note] },
  SEAT: { label: "اختيار المقعد", hint: "طلب تفضيل. لا يتأكد المقعد إلا بعد رد الشركة.", fields: [choice("preference", "المقعد المفضل", { WINDOW: "بجانب النافذة", AISLE: "على الممر", FRONT: "في المقدمة", TOGETHER: "متجاورون" }), note] },
  ASSISTANCE: { label: "مساعدة خاصة لراكب", hint: "يرتبها الموظف مع الشركة حسب شروطها.", fields: [choice("need", "نوع المساعدة", { WHEELCHAIR: "كرسي متحرك", ELDERLY: "مرافقة كبير سن", MEDICAL: "حالة صحية", INFANT: "سفر مع رضيع", OTHER: "أخرى" }), note] },
  RECEPTION: { label: "الاستقبال والتوصيل", hint: "استقبال عند الوصول وتوصيل إلى وجهتك، بعد تأكيد السعر.", fields: [{ key: "address", label: "الوجهة أو العنوان", type: "TEXT", required: true, maxLength: 200 }, note] },
});

function schemaOf(fields) {
  return z.object(Object.fromEntries(fields.map((field) => {
    let rule = field.type === "NUMBER" ? z.coerce.number({ error: `${field.label}: أدخل رقمًا.` }).int(`${field.label}: أدخل رقمًا صحيحًا.`).min(field.min, `${field.label}: من ${field.min} إلى ${field.max}.`).max(field.max, `${field.label}: من ${field.min} إلى ${field.max}.`)
      : field.type === "SELECT" ? z.enum(field.options.map((o) => o.value), { error: `${field.label}: اختر من القائمة.` })
        : z.string({ error: `${field.label}: مطلوب.` }).trim().max(field.maxLength);
    if (field.type === "TEXT" && field.required) rule = rule.min(2, `${field.label}: مطلوب.`);
    return [field.key, field.required ? rule : z.preprocess((v) => (v === "" || v === null ? undefined : v), rule.optional())];
  }))).strict();
}
const SCHEMAS = Object.fromEntries(Object.entries(EXTRAS).map(([kind, extra]) => [kind, schemaOf(extra.fields)]));
export const readExtra = (kind, data) => SCHEMAS[kind].safeParse(data || {});
export const describeExtra = (kind, requested = {}) => EXTRAS[kind].fields.map((field) => {
  const value = requested[field.key];
  if (value === undefined || value === "") return "";
  return field.key === "note" ? value : `${field.label}: ${field.options?.find((o) => o.value === value)?.label ?? value}`;
}).filter(Boolean).join(" · ");

export const EXTRAS_SETTING = "AFTER_BOOKING_SERVICES";
const OFF = Object.freeze({ enabled: false, fee: null, currency: "SDG", terms: "" });
const money = z.union([z.string().trim(), z.number()]).transform(String).refine((v) => /^\d{1,9}(\.\d{1,2})?$/.test(v) && Number(v) > 0, "الرسوم المعتادة مبلغ أكبر من صفر، أو اتركها فارغة.");
export const extrasBody = z.object(Object.fromEntries(Object.keys(EXTRAS).map((kind) => [kind, z.object({ enabled: z.boolean(), fee: z.preprocess((v) => (v === "" ? null : v), money.nullable()), currency: z.enum(SUPPORTED_CURRENCIES), terms: z.string().trim().max(500).default("") }).strict()]))).strict();

/** What managers switched on. A missing or unreadable setting means off. */
export async function extrasSettings(db = prisma) {
  const row = await db.setting.findUnique({ where: { key: EXTRAS_SETTING } });
  let stored = {};
  try { stored = JSON.parse(row?.value || "{}"); } catch { /* off */ }
  return Object.fromEntries(Object.keys(EXTRAS).map((kind) => [kind, { ...OFF, ...(stored[kind] || {}) }]));
}
export async function saveExtrasSettings(value, { userId, organizationId }) {
  await prisma.$transaction(async (tx) => {
    const before = await extrasSettings(tx);
    await tx.setting.upsert({ where: { key: EXTRAS_SETTING }, create: { key: EXTRAS_SETTING, value: JSON.stringify(value) }, update: { value: JSON.stringify(value) } });
    await tx.activityLog.create({ data: { userId, organizationId, action: "AFTER_BOOKING_SERVICES_UPDATED", entity: "Setting", entityId: EXTRAS_SETTING, oldValue: before, newValue: value } });
  });
}
export const extrasView = (settings) => Object.entries(EXTRAS).map(([kind, { label, hint, fields }]) => ({ kind, label, hint, fields, ...settings[kind] }));
