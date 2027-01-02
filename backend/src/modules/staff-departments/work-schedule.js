// An employee's weekly working hours, Khartoum time. Used only to decide who
// receives new work automatically; it never blocks anyone from working.
import { z } from "zod";
import { holidayOn } from "../working-calendar/working-calendar.js";

// Africa/Khartoum is UTC+2 all year.
const OFFSET_MS = 2 * 60 * 60 * 1000;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const minutes = (value) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));

const period = z.object({ from: z.string().regex(TIME), to: z.string().regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/) }).strict()
  .refine((p) => minutes(p.from) < minutes(p.to), "بداية الدوام قبل نهايته.");

export const workScheduleSchema = z.partialRecord(z.enum(["0", "1", "2", "3", "4", "5", "6"]), z.array(period).max(3)).nullable();

/** True when no hours are recorded, or `now` falls inside them on a day that is not an official holiday. */
export function onDuty(schedule, now = new Date(), calendar = undefined) {
  const parsed = workScheduleSchema.safeParse(schedule ?? null);
  if (!parsed.success || !parsed.data || !Object.values(parsed.data).some((periods) => periods.length)) return true;
  const local = new Date(new Date(now).getTime() + OFFSET_MS);
  if (calendar && holidayOn(local.toISOString().slice(0, 10), calendar)?.type === "OFFICIAL") return false;
  const at = local.getUTCHours() * 60 + local.getUTCMinutes();
  return (parsed.data[String(local.getUTCDay())] || []).some((p) => at >= minutes(p.from) && at < minutes(p.to));
}
