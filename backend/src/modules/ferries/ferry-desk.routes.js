// The ferry desk: vessels, sailings, fares, timetables and sailing messages.
// Everyone in case work may read; managers and the ferry department change.
import { Router } from "express";
import { z } from "zod";
import prisma from "../../config/database.js";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { sendRefusal } from "../contact-request-workflow/workflow-lock.js";
import { parseDateOnly } from "../egypt-clearance/egypt-approval-rules.js";
import { DIRECTIONS, FERRY_CLASSES, SAILING_EVENTS, SAILING_STATUS, day, directionOf } from "./ferry-catalog.js";
import { recordSupplierBooking } from "./ferry-booking.js";
import { endFare, fareBody, setFare } from "./ferry-fares.js";
import { discardImport, getImport, importFile, listImports, publishImport, rowsBody, saveRows, startImport, uploadSchedule } from "./ferry-import.js";
import { messageBody, retrySailingDelivery, sailingMessages, sendSailingMessage } from "./ferry-messages.js";
import { createSailing, listSailings, sailingBody, sailingPatch, sailingView, saveVessel, updateSailing, vesselBody } from "./ferry-sailings.js";

const router = Router();
router.use(requireAuth);
const read = requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE", "ACCOUNTANT");
const manage = [requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), async (req, res, next) => {
  try {
    if (req.user.role !== "EMPLOYEE" || (await prisma.staffDepartmentMember.count({ where: { userId: req.user.id, department: { key: "FERRY", active: true, organizationId: req.user.organizationId } } }))) return next();
    return res.status(403).json({ success: false, code: "FERRY_DESK_ONLY", message: "هذا الإجراء لموظفي قسم العبّارات والإدارة." });
  } catch (error) {
    next(error);
  }
}];
const who = (req) => ({ userId: req.user.id, organizationId: req.user.organizationId });
const handle = (schema, run, status = 200) => async (req, res, next) => {
  try {
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ success: false, code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message || "راجع البيانات المدخلة." });
    const result = await run(req, parsed.data);
    if (result?.error) return res.status(result.error === "NOT_FOUND" ? 404 : 409).json({ success: false, code: result.error, message: result.message || "السجل غير موجود." });
    return res.status(status).json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
};
const none = z.object({}).passthrough();
const dateQuery = (value) => (parseDateOnly(value || "") ? value : null);

router.get("/", read, handle(none, async () => {
  const [vessels, operators, fares] = await Promise.all([
    prisma.ferryVessel.findMany({ orderBy: { sortOrder: "asc" } }),
    prisma.ferryOperator.findMany({ orderBy: { sortOrder: "asc" }, select: { id: true, name: true, active: true } }),
    prisma.ferryFare.findMany({ where: { endedAt: null }, orderBy: { createdAt: "desc" }, take: 300, include: { vessel: { select: { name: true } }, operator: { select: { name: true } }, schedule: { select: { travelDate: true } } } }),
  ]);
  return {
    vessels, operators, classes: FERRY_CLASSES, statuses: SAILING_STATUS, events: SAILING_EVENTS, directions: Object.entries(DIRECTIONS).map(([key, d]) => ({ key, label: d.label })),
    fares: fares.map((f) => ({ id: f.id, vesselId: f.vesselId, vessel: f.vessel.name, operator: f.operator?.name || null, sailingDate: f.schedule ? day(f.schedule.travelDate) : null, direction: directionOf(f), classKey: f.classKey, classLabel: FERRY_CLASSES[f.classKey], adult: String(f.adult), child: f.child === null ? null : String(f.child), infant: f.infant === null ? null : String(f.infant), currency: f.currency, validFrom: day(f.validFrom), validTo: f.validTo ? day(f.validTo) : null, createdAt: f.createdAt })),
  };
}));
router.post("/vessels", requireRole("SUPER_ADMIN", "ADMIN"), handle(vesselBody, (req, body) => saveVessel(null, body, who(req)), 201));
router.put("/vessels/:id", requireRole("SUPER_ADMIN", "ADMIN"), handle(vesselBody, (req, body) => saveVessel(req.params.id, body, who(req))));

router.get("/sailings", read, handle(none, async (req) => ({ sailings: await listSailings({ from: dateQuery(req.query.from), to: dateQuery(req.query.to) }) })));
router.post("/sailings", ...manage, handle(sailingBody, async (req, body) => { const result = await createSailing(body, who(req)); return result.error ? result : { sailing: sailingView(result.sailing) }; }, 201));
router.patch("/sailings/:id", ...manage, handle(sailingPatch, async (req, body) => { const result = await updateSailing(req.params.id, body, who(req)); return result.error ? result : { sailing: sailingView(result.sailing), booked: result.booked }; }));
router.get("/sailings/:id/messages", read, handle(none, async (req) => ({ messages: await sailingMessages(req.params.id, req.user.organizationId) })));
router.post("/sailings/:id/messages", ...manage, handle(messageBody, async (req, body) => { const result = await sendSailingMessage(req.params.id, body, who(req)); return result.error ? result : { id: result.message.id, recipients: result.message.recipients, replayed: Boolean(result.replayed) }; }, 201));
router.post("/sailings/:id/messages/:deliveryId/retry", ...manage, handle(none, (req) => retrySailingDelivery(req.params.id, req.params.deliveryId, req.user.organizationId)));

router.post("/fares", ...manage, handle(fareBody, async (req, body) => { const result = await setFare(body, who(req)); return result.error ? result : { id: result.fare.id }; }, 201));
router.post("/fares/:id/end", ...manage, handle(none, (req) => endFare(req.params.id, who(req))));

const upload = (req, res, next) => uploadSchedule(req, res, (error) => (error ? res.status(400).json({ success: false, code: "FILE_INVALID", message: "الملف أكبر من 10 ميغابايت أو غير صالح." }) : next()));
router.get("/imports", read, handle(none, async () => ({ imports: await listImports() })));
router.post("/imports", ...manage, upload, handle(none, (req) => startImport(req.file, who(req)), 201));
router.get("/imports/:id", read, handle(none, (req) => getImport(req.params.id)));
router.get("/imports/:id/file", read, async (req, res, next) => {
  try {
    const file = await importFile(req.params.id);
    if (!file) return res.status(404).json({ success: false, message: "الملف غير موجود" });
    res.type(file.mimeType);
    return res.download(file.absolute, file.fileName);
  } catch (error) {
    next(error);
  }
});
router.put("/imports/:id/rows", ...manage, handle(rowsBody, (req, body) => saveRows(req.params.id, body.rows)));
router.post("/imports/:id/publish", ...manage, handle(z.object({ applyChanges: z.boolean().default(false) }).strict(), (req, body) => publishImport(req.params.id, body, who(req))));
router.post("/imports/:id/discard", ...manage, handle(none, (req) => discardImport(req.params.id)));
export default router;

/** On /contact-requests/:id: the carrier's confirmation for a booking. */
export function mountStaffFerryBooking(target, { guard }) {
  target.post("/:id/ferry/booking", ...guard, async (req, res, next) => {
    try {
      const parsed = z.object({ reference: z.string().trim().min(2, "أدخل مرجع حجز الشركة.").max(80) }).strict().safeParse(req.body || {});
      if (!parsed.success) return res.status(400).json({ success: false, code: "VALIDATION_ERROR", message: parsed.error.issues[0].message });
      const result = await recordSupplierBooking(req.params.id, { organizationId: req.user.organizationId }, parsed.data, { userId: req.user.id });
      if (result.refusal) return sendRefusal(res, result.refusal);
      if (result.error) return res.status(404).json({ success: false, message: "الطلب غير موجود" });
      const { notifyRequestCustomer } = await import("../../utils/notifications.js");
      await notifyRequestCustomer(result.request, { title: "تأكد حجزكم لدى شركة النقل", message: "أكدت شركة النقل حجز رحلتكم البحرية. تصلكم التذاكر فور إصدارها.", type: "FERRY_BOOKED" }).catch(() => {});
      return res.json({ success: true, data: { booked: true } });
    } catch (error) {
      next(error);
    }
  });
}
