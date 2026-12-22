// Biometric centers and the appointment rules (owner brief 13.8–13.11). Port
// Sudan is the approved one; an administrator adds others.
import { z } from "zod";
import { defineJsonSetting } from "../../utils/json-setting.js";
import { parseDateOnly } from "../egypt-clearance/egypt-approval-rules.js";
import { holidayOn, suggestWorkingDates } from "../working-calendar/working-calendar.js";

const text = (max) => z.string().trim().max(max).default("");
const date = z.string().refine((value) => Boolean(parseDateOnly(value)), "تاريخ غير صحيح");
const center = z.object({
  id: z.string().trim().regex(/^[a-z0-9-]{2,40}$/), name: z.string().trim().min(2).max(120), city: z.string().trim().min(2).max(80), active: z.boolean(),
  address: text(300), mapUrl: z.union([z.literal(""), z.string().url().max(500).refine((u) => u.startsWith("https://"), "رابط https فقط")]).default(""), branch: text(300), workingHours: text(200), instructions: text(1000),
  holidays: z.array(date).max(100).default([]),
}).strict();

export const centersSetting = defineJsonSetting({
  name: "family-visit.biometrics",
  auditAction: "BIOMETRIC_CENTERS_UPDATED",
  defaults: {
    centers: [{ id: "port-sudan", name: "مركز بورتسودان", city: "بورتسودان", active: true, address: "", mapUrl: "", branch: "", workingHours: "", instructions: "", holidays: [] }],
    // Sunday and Monday first, away from the weekly holiday.
    preferredWeekdays: [0, 1],
    arriveBeforeHours: 2, remindBeforeHours: 24, checkAfterHours: 2, platformAfterDays: 2,
  },
  schema: z.object({
    centers: z.array(center).min(1).max(30), preferredWeekdays: z.array(z.number().int().min(0).max(6)).max(7),
    arriveBeforeHours: z.number().int().min(0).max(12), remindBeforeHours: z.number().int().min(1).max(168), checkAfterHours: z.number().int().min(1).max(24), platformAfterDays: z.number().int().min(1).max(14),
  }).strict(),
  check: (value) => (new Set(value.centers.map((c) => c.id)).size === value.centers.length ? null : { code: "CENTER_DUPLICATE", message: "معرّف مركز مكرر." }),
});

const calendarOf = (centre, calendar) => ({ ...calendar, holidays: [...(calendar.holidays || []), ...centre.holidays.map((d) => ({ date: d, name: "عطلة المركز" }))] });
export const closedOn = (centre, day, calendar) => holidayOn(day, calendarOf(centre, calendar));
export const suggestedDates = (centre, settings, calendar, from) => suggestWorkingDates({ from, preferredWeekdays: settings.preferredWeekdays }, calendarOf(centre, calendar));
