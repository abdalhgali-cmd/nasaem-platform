// Weekly and official holidays, set by an administrator (audited).
import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { defineJsonSetting, jsonSettingHandlers } from "../../utils/json-setting.js";
import { parseDateOnly } from "../egypt-clearance/egypt-approval-rules.js";
import { DEFAULT_CALENDAR } from "./working-calendar.js";

export const calendarSetting = defineJsonSetting({
  name: "working.calendar",
  auditAction: "WORKING_CALENDAR_UPDATED",
  defaults: { weeklyHolidays: DEFAULT_CALENDAR.weeklyHolidays, holidays: DEFAULT_CALENDAR.holidays },
  schema: z.object({
    // At least one working day must remain.
    weeklyHolidays: z.array(z.number().int().min(0).max(6)).max(6).transform((days) => [...new Set(days)].sort()),
    holidays: z.array(z.object({
      date: z.string().refine((value) => Boolean(parseDateOnly(value)), "التاريخ بصيغة YYYY-MM-DD"),
      name: z.string().trim().max(80).default(""),
    }).strict()).max(200).transform((rows) => [...new Map(rows.map((row) => [row.date, row])).values()].sort((a, b) => a.date.localeCompare(b.date))),
  }).strict(),
});

export const workingCalendar = (organizationId, db) => calendarSetting.read(organizationId, db);

const router = Router();
const { get, put } = jsonSettingHandlers(calendarSetting);
router.get("/", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE", "ACCOUNTANT"), get);
router.put("/", requireAuth, requireRole("SUPER_ADMIN", "ADMIN"), put);
export default router;
