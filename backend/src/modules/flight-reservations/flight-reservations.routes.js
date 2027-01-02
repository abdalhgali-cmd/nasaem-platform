import { Router } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import prisma from "../../config/database.js";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { jsonSettingHandlers } from "../../utils/json-setting.js";
import { trackingScope } from "../../utils/publicOrganization.js";
import { requireFeatureEnabled } from "../feature-flags/feature-flags.middleware.js";
import { WORKFLOW_INCLUDE, sendRefusal } from "../contact-request-workflow/workflow-lock.js";
import { discardUpload } from "../egypt-clearance/egypt-approval.service.js";
import { MAX_CALENDAR_DAYS, airportCode, offerCalendar, searchOffers } from "./flight-offers.js";
import { alternativesFor, flightView, issueTicket, markReservation, readLegs, recordReservation, reserveBody, revalidate, ticketBody } from "./flight-reservations.service.js";
import { providerOverview, setAutoTicketing, syncSetting } from "./flight-sync.js";

const answer = (res, result, data = { saved: true }, status = 200) => {
  if (result.refusal) return sendRefusal(res, result.refusal);
  if (result.error) return res.status(result.error === "NOT_FOUND" ? 404 : 409).json({ success: false, code: result.error, message: result.message || "الطلب غير موجود" });
  return res.status(status).json({ success: true, data });
};
const handle = (schema, run) => async (req, res, next) => {
  try {
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) { discardUpload(req.file); return res.status(400).json({ success: false, code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message || "راجع البيانات المدخلة." }); }
    return await run(req, res, parsed.data);
  } catch (error) {
    next(error);
  }
};
const none = z.object({}).passthrough();

// Public search over what is stored (never a supplier call).
const router = Router();
const limiter = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: true, legacyHeaders: false, message: { success: false, message: "محاولات كثيرة. انتظر دقيقة ثم أعد المحاولة." } });
const route = async (req) => { const [from, to] = await Promise.all([airportCode(req.query.from), airportCode(req.query.to)]); return from && to && from !== to ? { from, to } : null; };
const UNKNOWN_ROUTE = { success: false, code: "ROUTE_UNKNOWN", message: "اختر مطار المغادرة والوصول من القائمة." };
router.get("/offers", limiter, requireFeatureEnabled("FLIGHT_SEARCH"), handle(none, async (req, res) => {
  const found = await route(req);
  if (!found) return res.status(400).json(UNKNOWN_ROUTE);
  return res.json({ success: true, data: { ...found, date: req.query.date, ...(await searchOffers({ ...found, date: String(req.query.date || "") })) } });
}));
router.get("/calendar", limiter, requireFeatureEnabled("FLIGHT_SEARCH"), handle(none, async (req, res) => {
  const found = await route(req);
  if (!found) return res.status(400).json(UNKNOWN_ROUTE);
  const days = Math.min(MAX_CALENDAR_DAYS, Math.max(1, Number.parseInt(req.query.days, 10) || 42));
  return res.json({ success: true, data: { ...found, days: await offerCalendar({ ...found, start: String(req.query.start || ""), days }) } });
}));

// Sources, their health and the reading timetable.
const setting = jsonSettingHandlers(syncSetting);
router.get("/providers", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), handle(none, async (req, res) => res.json({ success: true, data: await providerOverview(req.user.organizationId) })));
router.put("/providers/settings", requireAuth, requireRole("SUPER_ADMIN", "ADMIN"), setting.put);
router.put("/providers/:code/auto-ticketing", requireAuth, requireRole("SUPER_ADMIN", "ADMIN"), handle(z.object({ enabled: z.boolean() }).strict(), async (req, res, body) => answer(res, await setAutoTicketing(req.params.code, body.enabled, { userId: req.user.id, organizationId: req.user.organizationId }))));
export default router;

const legsBody = z.object({ legs: z.unknown().transform((v, ctx) => { const legs = readLegs(v); if (!legs) ctx.addIssue({ code: "custom", message: "اختر الرحلة البديلة." }); return legs; }) }).strict();
/** The customer's side, for phone tracking and the account alike. */
export function mountCustomerFlight(target, { audience, guards = [] }) {
  const scope = audience === "tracking" ? (req) => trackingScope(req.trackingPhone) : (req) => ({ customerId: req.customer.id });
  target.get("/requests/:id/flight/alternatives", ...guards, handle(none, async (req, res) => { const result = await alternativesFor(req.params.id, scope(req)); return answer(res, result, result); }));
  target.post("/requests/:id/flight/revalidate", ...guards, handle(none, async (req, res) => answer(res, await revalidate(req.params.id, scope(req)))));
  target.post("/requests/:id/flight/reselect", ...guards, handle(legsBody, async (req, res, body) => answer(res, await revalidate(req.params.id, scope(req), body))));
}

/** The staff's side on /contact-requests/:id. */
export function mountStaffFlight(target, { guard, uploadTicket }) {
  const org = (req) => ({ organizationId: req.user.organizationId });
  target.get("/:id/flight", ...guard, handle(none, async (req, res) => {
    const request = await prisma.contactRequest.findFirst({ where: { id: req.params.id, ...org(req) }, include: WORKFLOW_INCLUDE });
    if (!request) return res.status(404).json({ success: false, message: "الطلب غير موجود" });
    const delivered = new Set(request.deliverables.filter((d) => d.publishedAt && !d.supersededAt).flatMap((d) => d.travelerIds));
    return res.json({ success: true, data: { flight: flightView(request, { staff: true }), paymentStatus: request.paymentStatus, executionStarted: Boolean(request.executionStartedAt), closed: request.status === "CLOSED", travelers: request.travelers.map((t) => ({ id: t.id, name: t.fullName, birthDate: t.birthDate, passportNo: t.passportNo, nationality: t.nationality, ticketed: delivered.has(t.id) })) } });
  }));
  target.post("/:id/flight/reserve", ...guard, handle(reserveBody, async (req, res, body) => answer(res, await recordReservation(req.params.id, org(req), body, { userId: req.user.id }))));
  target.post("/:id/flight/status", ...guard, handle(z.object({ status: z.enum(["UNAVAILABLE", "MANUAL_REVIEW"]), reason: z.string().trim().min(5, "اكتب السبب (5 أحرف على الأقل).").max(300) }).strict(), async (req, res, body) => answer(res, await markReservation(req.params.id, org(req), body, { userId: req.user.id }))));
  target.post("/:id/flight/ticket", ...guard, uploadTicket, handle(ticketBody, async (req, res, body) => answer(res, await issueTicket(req.params.id, org(req), body, req.file, { userId: req.user.id }), { issued: true }, 201)));
}
