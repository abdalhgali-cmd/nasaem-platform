import { confirmMyDeliverableReceipt } from "./contact-request-tracking.service.js";
import { trackingScope } from "../../utils/publicOrganization.js";
import { confirmRateHandler } from "../payment-settlement/payment-settlement.controller.js";
import { changeHandlers } from "../service-changes/service-changes.controller.js";
import { Router } from "express";
import { postTrackedUmrahTickets } from "../umrah/umrah-ticket-booking.js";
import rateLimit from "express-rate-limit";
import { resolveTrackingCodeLimit, resolveVerifyCodeLimit } from "./tracking-code-limit.js";

import { requireTrackingAuth } from "./tracking-auth.middleware.js";
import { getMyReusableDocuments } from "../case-intelligence/case-intelligence.controller.js";
import { uploadContactRequestDocument } from "../../middleware/upload.middleware.js";
import { requireFeatureEnabled } from "../feature-flags/feature-flags.middleware.js";
import {
  approveMyInvoice,
  downloadMyDeliverableFile,
  downloadMyDocumentFile,
  getMyPaymentAccounts,
  getMyRequests,
  logout,
  markMyTransferSent,
  rejectMyInvoice,
  requestCode,
  saveEgyptTravelPlan,
  selectMyOffer,
  uploadDocument,
  uploadPaymentReceipt,
  verifyCode,
} from "./contact-request-tracking.controller.js";
import { mountCustomerFamilyVisit } from "../family-visit/family-visit.routes.js";
import { mountCustomerFlight } from "../flight-reservations/flight-reservations.routes.js";
import { mountCustomerTicketCases } from "../ticket-cases/ticket-cases.routes.js";
import { expediteHandler } from "../request-expedite/request-expedite.routes.js";
import { mountTrips } from "../trips/trips.routes.js";
import { mountCustomerSupport } from "../support-chat/support-chat.routes.js";
import { applicationTicketHandler } from "../application-forms/application-requests.js";
import { emergencyHandler } from "../egypt-clearance/egypt-emergency.js";
import { downloadMyReceipt, postMyFlightChoice } from "../egypt-clearance/egypt-customer.controller.js";

const router = Router();

function handleUpload(req, res, next) {
  uploadContactRequestDocument(req, res, (error) => {
    if (error) return res.status(400).json({ success: false, message: error.message || "File upload failed" });
    next();
  });
}

// Codes per client per 15 minutes: 5, except in a test/development process
// (see tracking-code-limit.js — production ignores TRACKING_CODE_RATE_LIMIT).
const requestCodeLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: resolveTrackingCodeLimit(), standardHeaders: true, legacyHeaders: false, message: { success: false, message: "Too many requests. Please try again later." } });
// Four attempts per code allowed: 20 in production.
const verifyCodeLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: resolveVerifyCodeLimit(), standardHeaders: true, legacyHeaders: false, message: { success: false, message: "Too many requests. Please try again later." } });

router.post("/request-code", requestCodeLimiter, requestCode);
router.post("/verify-code", verifyCodeLimiter, verifyCode);
router.get("/requests", requireTrackingAuth, getMyRequests);
// Smart Case Operations — Release G (document reuse). The caller's own
// previously-accepted documents, offered for explicit reuse — scoped to the
// phone this session is authenticated as, never a client-supplied id.
router.get("/reusable-documents", requireTrackingAuth, getMyReusableDocuments);
router.get("/payment-accounts", requireTrackingAuth, getMyPaymentAccounts);
router.post("/requests/:id/invoice/approve", requireTrackingAuth, requireFeatureEnabled("CUSTOMER_APPROVAL"), approveMyInvoice);
router.post("/requests/:id/invoice/reject", requireTrackingAuth, requireFeatureEnabled("CUSTOMER_APPROVAL"), rejectMyInvoice);
router.post("/requests/:id/offers/:offerId/select", requireTrackingAuth, selectMyOffer);
router.post("/requests/:id/payment-receipt", requireTrackingAuth, requireFeatureEnabled("CUSTOMER_UPLOAD"), handleUpload, uploadPaymentReceipt);
router.post("/requests/:id/mark-transfer-sent", requireTrackingAuth, markMyTransferSent);
router.post("/requests/:id/documents", requireTrackingAuth, requireFeatureEnabled("CUSTOMER_UPLOAD"), handleUpload, uploadDocument);
// Egypt Security Approval — post-approval travel/circular stage. The same
// authenticated customer updates the same case; an optional booking file is
// accepted in the same multipart request when they already booked elsewhere.
router.post("/requests/:id/egypt-travel-plan", requireTrackingAuth, requireFeatureEnabled("CUSTOMER_UPLOAD"), handleUpload, saveEgyptTravelPlan);
router.get("/requests/:id/documents/:documentId/file", requireTrackingAuth, downloadMyDocumentFile);
router.get("/requests/:id/deliverables/:deliverableId/file", requireTrackingAuth, downloadMyDeliverableFile);
// OPS-04: the customer confirms they received a published final file.
router.post("/requests/:id/deliverables/:deliverableId/confirm-receipt", requireTrackingAuth, (req, res, next) => (async () => {
  const result = await confirmMyDeliverableReceipt(req.trackingPhone, req.params.id, req.params.deliverableId);
  if (result.status !== 200) return res.status(result.status).json({ success: false, message: "الملف غير موجود" });
  return res.json({ success: true, data: result.data });
})().catch(next));
// Egypt approval: "book my flight through Nasaem" (opens one linked booking
// inquiry), and the paid receipt PDF.
router.post("/requests/:id/egypt/flight", requireTrackingAuth, postMyFlightChoice);
router.post("/requests/:id/application/ticket", requireTrackingAuth, applicationTicketHandler("tracking"));
router.post("/requests/:id/egypt/emergency", requireTrackingAuth, emergencyHandler((req) => trackingScope(req.trackingPhone)));
router.post("/requests/:id/umrah/tickets", requireTrackingAuth, postTrackedUmrahTickets);
router.get("/requests/:id/payment-receipt/file", requireTrackingAuth, downloadMyReceipt);
router.post("/requests/:id/payment-rate", requireTrackingAuth, confirmRateHandler("tracking"));
const changes = changeHandlers("tracking");
router.get("/requests/:id/changes", requireTrackingAuth, changes.list);
router.post("/requests/:id/changes", requireTrackingAuth, changes.submit);
router.post("/requests/:id/changes/:changeId/cancel", requireTrackingAuth, changes.cancel);
mountCustomerFamilyVisit(router, { audience: "tracking", guards: [requireTrackingAuth], upload: [requireFeatureEnabled("CUSTOMER_UPLOAD"), handleUpload] });
mountCustomerFlight(router, { audience: "tracking", guards: [requireTrackingAuth] });
mountCustomerTicketCases(router, { audience: "tracking", guards: [requireTrackingAuth] });
router.post("/requests/:id/expedite", requireTrackingAuth, expediteHandler("tracking"));
mountCustomerSupport(router, { audience: "tracking", guards: [requireTrackingAuth] });
mountTrips(router, { audience: "tracking", guards: [requireTrackingAuth] });
router.post("/logout", requireTrackingAuth, logout);

export default router;
