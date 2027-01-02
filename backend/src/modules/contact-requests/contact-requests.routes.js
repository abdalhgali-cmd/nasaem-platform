import { recordDelivery } from "../egypt-clearance/delivery-review.js";
import { listHandoffs, updateHandoff } from "./shift-handoff.js";
import { postDuplicateException } from "./duplicate-guard.js";
import { confirmRateHandler, postReconciliation, postResolution } from "../payment-settlement/payment-settlement.controller.js";
import { mountStaffFamilyVisit } from "../family-visit/family-visit.routes.js";
import { mountStaffFlight } from "../flight-reservations/flight-reservations.routes.js";
import { mountStaffTicketCases } from "../ticket-cases/ticket-cases.routes.js";
import { mountStaffFerryBooking } from "../ferries/ferry-desk.routes.js";
import { getStaffApplication } from "../application-forms/application-requests.js";
import { changeHandlers, patchChange } from "../service-changes/service-changes.controller.js";
import { postClaim } from "./contact-request-claim.js";
import { mountStaffExpedite } from "../request-expedite/request-expedite.routes.js";
import { patchPilgrimVisaState } from "../umrah/umrah-visa-state.js";
import { postGuarantorExtraction, putStaffGuarantors } from "../umrah/umrah-guarantors.controller.js";
import { postRefund } from "../umrah/umrah-refunds.js";
import { getDocumentHistory, patchPilgrimVisaDetails, patchTravelerNote } from "../umrah/umrah-visa-details.js";
import { getTravelPlan, putTravelPlan } from "../umrah/umrah-travel-plan.js";
import { putPilgrimTravel } from "../umrah/umrah-pilgrim-travel.js";
import { Router } from "express";
import rateLimit from "express-rate-limit";

import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { requireContactRequestOrganization, requireContactRequestOrganizationOnly } from "../../middleware/organization.middleware.js";
import { attachOptionalCustomer } from "../customer-auth/customer-auth.middleware.js";
import { requireFeatureEnabled } from "../feature-flags/feature-flags.middleware.js";
import {
  uploadContactRequestDeliverable,
  uploadContactRequestIntakeDocuments,
} from "../../middleware/upload.middleware.js";
import {
  getCustomerMessages,
  retryCustomerConfirmation,
  confirmPayment,
  rejectPayment,
  startExecution,
  revertExecution,
  publishDeliverable,
  downloadDeliverableFile,
  downloadDocumentFile,
  getContactRequests,
  getContactRequest,
  getQueueSummary,
  getUmrahFocusSummary,
  patchContactRequestAssignment,
  patchContactRequestStatus,
  previewPricing,
  reviewDocument,
  requestDocument,
  storeContactRequest,
  storeDeliverable,
  storeInvoice,
  storeInvoiceFromPricing,
  storeOffer,
  storeOfferFromPricing,
} from "./contact-requests.controller.js";
import {
  getAvailableProviders,
  getProviderPackage,
  getProviderSubmissions,
  patchProviderSubmission,
  storeProviderSubmission,
} from "../provider-submissions/provider-submissions.controller.js";
import {
  getEgyptQueue,
  getEgyptRequestWorkspace,
  patchEgyptTravelDate,
  postEgyptApproval,
  postEgyptCircular,
  postEgyptCircularProcessing,
  postEgyptTicket,
  getEgyptAlertSettings,
  putEgyptAlertSettings,
  patchCasePriority,
  patchEgyptFlightDetails,
} from "../egypt-clearance/egypt-approval.controller.js";
import { downloadStaffReceipt, resendReceipt } from "../egypt-clearance/egypt-customer.controller.js";
import { getCaseWarnings } from "../case-intelligence/case-intelligence.controller.js";
import { getTimeline } from "../case-timeline/case-timeline.controller.js";
import {
  getCaseTasks,
  patchCaseTaskComplete,
  storeCaseTask,
} from "../case-tasks/case-tasks.controller.js";
import { getCaseNotes, storeCaseNote } from "../case-notes/case-notes.controller.js";
import { resolvePublicContactLimit } from "./public-contact-limit.js";
import { uploadContactRequestDocument } from "../../middleware/upload.middleware.js";
import { getPaymentAccess, postPaymentAccessReceipt } from "../contact-request-payment-access/payment-access.controller.js";

const router = Router();
router.post("/:id/approval-delivery", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), recordDelivery);
router.post("/duplicate-exceptions", requireAuth, requireRole("SUPER_ADMIN", "ADMIN"), postDuplicateException);
router.get("/shift-handoffs", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), listHandoffs);
router.get("/:id/shift-handoffs", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), listHandoffs);
router.post("/:id/shift-handoffs", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), updateHandoff);

function handleDeliverableUpload(req, res, next) {
  uploadContactRequestDeliverable(req, res, (error) => {
    if (error) {
      return res.status(400).json({
        success: false,
        message: error.message || "File upload failed",
      });
    }

    next();
  });
}

function handleIntakeDocumentsUpload(req, res, next) {
  uploadContactRequestIntakeDocuments(req, res, (error) => {
    if (error) {
      return res.status(400).json({
        success: false,
        message: error.message || "File upload failed",
      });
    }

    next();
  });
}

// Anonymous submissions per client per 15 minutes: 5 in production; only
// test/development may raise it (public-contact-limit.js).
const publicContactLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: resolvePublicContactLimit(),
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many requests. Please try again later.",
  },
});

router.post("/", publicContactLimiter, attachOptionalCustomer, handleIntakeDocumentsUpload, storeContactRequest);

// The payment step right after submission (request-scoped token from the
// creation response, header X-Payment-Access): amount, the agency's account
// in that currency, and the transfer receipt. See payment-access.service.js.
// Twelve calls per submission allowed: 60 per client per 15 minutes in
// production; only test/development may raise it (public-contact-limit.js).
const paymentAccessLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 12 * resolvePublicContactLimit(),
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many requests. Please try again later." },
});
function handleReceiptUpload(req, res, next) {
  uploadContactRequestDocument(req, res, (error) => {
    if (error) return res.status(400).json({ success: false, message: error.message || "File upload failed" });
    next();
  });
}
router.get("/:id/payment-access", paymentAccessLimiter, getPaymentAccess);
router.post("/:id/payment-access/rate", paymentAccessLimiter, confirmRateHandler("access"));
router.post("/:id/payment-access/receipt", paymentAccessLimiter, requireFeatureEnabled("CUSTOMER_UPLOAD"), handleReceiptUpload, postPaymentAccessReceipt);

// Staff: customer message delivery records for a case + manual retry.
router.get("/:id/customer-messages", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), requireContactRequestOrganization, getCustomerMessages);
router.post("/:id/customer-messages/confirmation", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), retryCustomerConfirmation);

// ACCOUNTANT reads requests (list + detail) for the financial context of a
// payment review; it cannot change their status, documents or pricing.
router.get(
  "/",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE", "ACCOUNTANT"),
  getContactRequests
);
// Smart Case Operations — Release G. Declared before "/:id/..." routes so
// "queue-summary" is never captured as a contact-request id.
router.get(
  "/umrah-focus",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE", "ACCOUNTANT"),
  getUmrahFocusSummary
);
router.get(
  "/queue-summary",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"),
  getQueueSummary
);
router.get(
  "/:id",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE", "ACCOUNTANT"),
  requireContactRequestOrganization,
  getContactRequest
);
// Smart Case Operations — Release G (case intelligence: expiry, OCR
// mismatch and duplicate warnings — advisory only, never a rejection).
router.get(
  "/:id/warnings",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"),
  requireContactRequestOrganization,
  getCaseWarnings
);
// Smart Case Operations — the case's own audit trail, readable by the
// roles that work cases. The unfiltered log (with old/new values) stays
// SUPER_ADMIN/ADMIN-only on /api/activity.
router.get(
  "/:id/timeline",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"),
  requireContactRequestOrganization,
  getTimeline
);
// Smart Case Operations — Release E (case tasks).
// Change requests on this case (service-changes/).
const changes = changeHandlers("staff");
router.get("/:id/application", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), requireContactRequestOrganization, getStaffApplication);
router.patch("/:id/travelers/:travelerId/note", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), requireContactRequestOrganization, patchTravelerNote);
router.get("/:id/changes", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), requireContactRequestOrganization, changes.list);
router.post("/:id/changes", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), requireContactRequestOrganization, changes.submit);
router.patch("/:id/changes/:changeId", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), requireContactRequestOrganization, patchChange);
router.get(
  "/:id/tasks",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"),
  requireContactRequestOrganization,
  getCaseTasks
);
router.post(
  "/:id/tasks",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"),
  requireContactRequestOrganization,
  storeCaseTask
);
router.patch(
  "/:id/tasks/:taskId/complete",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"),
  requireContactRequestOrganization,
  patchCaseTaskComplete
);
// Internal staff notes — never customer-facing (see CaseNote schema
// comment). Same role set as tasks/timeline: the roles that work cases.
router.get(
  "/:id/notes",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"),
  requireContactRequestOrganization,
  getCaseNotes
);
router.post(
  "/:id/notes",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"),
  requireContactRequestOrganization,
  storeCaseNote
);
router.patch(
  "/:id/status",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"),
  requireContactRequestOrganization,
  patchContactRequestStatus
);
// Smart Case Operations — Release C groundwork. Assignment is a manager
// action (SUPER_ADMIN/ADMIN) — an EMPLOYEE can see and work their own
// assigned cases (via GET /?assignedUserId=mine) but can't reassign work,
// matching the spec's "Managers can assign/reassign" rule.
// Take an unassigned request (T10): the explicit claim that lets a regular
// EMPLOYEE work an Umrah request; managers may claim too. One conditional update decides
// between simultaneous claims (contact-request-claim.js).
router.post("/:id/claim", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), requireContactRequestOrganizationOnly, postClaim);
// Umrah: one pilgrim's visa processing state (umrah-visa-state.js). Same roles
// as the other case work; the workflow policy adds the execution gate.
router.patch("/:id/travelers/:travelerId/visa-state", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), requireContactRequestOrganization, patchPilgrimVisaState);
// Umrah guarantors and the pilgrim assignment (umrah-guarantors.js): same roles.
router.put("/:id/umrah/guarantors", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), requireContactRequestOrganization, putStaffGuarantors);
router.post("/:id/umrah/guarantors/:guarantorId/extract", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), requireContactRequestOrganization, postGuarantorExtraction);
// Refunds of a confirmed payment (umrah/umrah-refunds.js): administrators only —
// not the accountant who confirms payments, not the employee who works the case.
router.post("/:id/refunds", requireAuth, requireRole("SUPER_ADMIN", "ADMIN"), requireContactRequestOrganization, postRefund);
// Umrah: a pilgrim's visa number and issue date; a document's versions and reviews.
router.patch("/:id/travelers/:travelerId/visa-details", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), requireContactRequestOrganization, patchPilgrimVisaDetails);
router.get("/:id/documents/:documentId/history", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), requireContactRequestOrganization, getDocumentHistory);
// Umrah flight/sea travel details (umrah-travel-plan.js); visa-only requests have none.
router.get("/:id/umrah/travel-plan", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), requireContactRequestOrganization, getTravelPlan);
router.put("/:id/umrah/travel-plan", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), requireContactRequestOrganization, putTravelPlan);
mountStaffExpedite(router);
// Umrah with flight/sea services: the travel confirmed for one or several pilgrims.
router.put("/:id/umrah/pilgrim-travel", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), requireContactRequestOrganization, putPilgrimTravel);
router.patch(
  "/:id/assign",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN"),
  requireContactRequestOrganization,
  patchContactRequestAssignment
);
router.post(
  "/:id/pricing-preview",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE", "ACCOUNTANT"),
  requireContactRequestOrganization,
  requireFeatureEnabled("QUOTES"),
  previewPricing
);
router.post(
  "/:id/pricing-invoice",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE", "ACCOUNTANT"),
  requireContactRequestOrganization,
  requireFeatureEnabled("QUOTES"),
  storeInvoiceFromPricing
);
router.post(
  "/:id/pricing-offer",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE", "ACCOUNTANT"),
  requireContactRequestOrganization,
  requireFeatureEnabled("QUOTES"),
  storeOfferFromPricing
);
router.post(
  "/:id/invoice",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"),
  requireContactRequestOrganization,
  storeInvoice
);
router.post(
  "/:id/offers",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"),
  requireContactRequestOrganization,
  storeOffer
);
router.post(
  "/:id/confirm-payment",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "ACCOUNTANT"),
  requireContactRequestOrganization,
  requireFeatureEnabled("PAYMENTS"),
  confirmPayment
);
router.post("/:id/reconciliations", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "ACCOUNTANT"), requireContactRequestOrganization, postReconciliation);
router.post("/:id/reconciliations/:reconciliationId/resolve", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "ACCOUNTANT"), requireContactRequestOrganization, postResolution);
router.post(
  "/:id/reject-payment",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "ACCOUNTANT"),
  requireContactRequestOrganization,
  requireFeatureEnabled("PAYMENTS"),
  rejectPayment
);
// Recording that work on a paid request has started is an operations
// action (the roles that work cases), not a finance one.
router.post(
  "/:id/start-execution",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"),
  requireContactRequestOrganization,
  startExecution
);
// Correction of an accidental execution start: managers only, with a
// written reason; refused once a final file was published.
router.post(
  "/:id/execution/revert",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN"),
  requireContactRequestOrganization,
  revertExecution
);
router.get(
  "/:id/documents/:documentId/file",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE", "ACCOUNTANT"),
  requireContactRequestOrganization,
  downloadDocumentFile
);
router.patch(
  "/:id/documents/:documentId/status",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"),
  requireContactRequestOrganization,
  requireFeatureEnabled("STAFF_REVIEW"),
  reviewDocument
);
// Ask the customer for one specific missing or rejected document.
router.post(
  "/:id/document-requests",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"),
  requireContactRequestOrganization,
  requireFeatureEnabled("STAFF_REVIEW"),
  requestDocument
);
router.post(
  "/:id/deliverables",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"),
  requireContactRequestOrganization,
  requireFeatureEnabled("DOCUMENTS"),
  handleDeliverableUpload,
  storeDeliverable
);
// Egypt security approval: the queue / travel schedule, the request's Egypt
// workspace, and its typed files (approval, circular PDF, tickets) and travel
// date. Same roles that publish final files.
const EGYPT_WORK = ["SUPER_ADMIN", "ADMIN", "EMPLOYEE"];
router.get("/egypt/queue", requireAuth, requireRole(...EGYPT_WORK), getEgyptQueue);
// Alert lead times: staff read them, administrators change them.
router.get("/egypt/alert-settings", requireAuth, requireRole(...EGYPT_WORK), getEgyptAlertSettings);
router.put("/egypt/alert-settings", requireAuth, requireRole("SUPER_ADMIN", "ADMIN"), putEgyptAlertSettings);
// Case priority and due date (work queues, overdue tracking).
router.patch("/:id/priority", requireAuth, requireRole(...EGYPT_WORK), requireContactRequestOrganization, patchCasePriority);
router.get("/:id/egypt", requireAuth, requireRole(...EGYPT_WORK), requireContactRequestOrganization, getEgyptRequestWorkspace);
router.post("/:id/egypt/approval", requireAuth, requireRole(...EGYPT_WORK), requireContactRequestOrganization, requireFeatureEnabled("DOCUMENTS"), handleDeliverableUpload, postEgyptApproval);
router.post("/:id/egypt/circular/processing", requireAuth, requireRole(...EGYPT_WORK), requireContactRequestOrganization, postEgyptCircularProcessing);
router.post("/:id/egypt/circular", requireAuth, requireRole(...EGYPT_WORK), requireContactRequestOrganization, requireFeatureEnabled("DOCUMENTS"), handleDeliverableUpload, postEgyptCircular);
router.post("/:id/egypt/tickets", requireAuth, requireRole(...EGYPT_WORK), requireContactRequestOrganization, requireFeatureEnabled("DOCUMENTS"), handleDeliverableUpload, postEgyptTicket);
// The paid receipt PDF and its e-mail re-send (finance and case staff).
router.get("/:id/payment-receipt/file", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE", "ACCOUNTANT"), requireContactRequestOrganization, downloadStaffReceipt);
router.post("/:id/payment-receipt/resend", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE", "ACCOUNTANT"), requireContactRequestOrganization, resendReceipt);
router.patch("/:id/egypt/travel-date", requireAuth, requireRole(...EGYPT_WORK), requireContactRequestOrganization, patchEgyptTravelDate);
router.patch("/:id/egypt/flight-details", requireAuth, requireRole(...EGYPT_WORK), requireContactRequestOrganization, patchEgyptFlightDetails);
// Publishes a prepared (draft) final file to the customer.
router.post(
  "/:id/deliverables/:deliverableId/publish",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"),
  requireContactRequestOrganization,
  requireFeatureEnabled("DOCUMENTS"),
  publishDeliverable
);
// Smart Case Operations — Release F (provider operations). Mounted on the
// case itself rather than a separate provider app: sending a case out is
// part of working that case. Restricted to the roles that already process
// cases — CONTENT_MANAGER/ACCOUNTANT never hand work to an external party.
router.get(
  "/:id/providers",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"),
  requireContactRequestOrganization,
  getAvailableProviders
);
router.get(
  "/:id/provider-package",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"),
  requireContactRequestOrganization,
  getProviderPackage
);
router.get(
  "/:id/provider-submissions",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"),
  requireContactRequestOrganization,
  getProviderSubmissions
);
router.post(
  "/:id/provider-submissions",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"),
  requireContactRequestOrganization,
  storeProviderSubmission
);
router.patch(
  "/:id/provider-submissions/:submissionId",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"),
  requireContactRequestOrganization,
  patchProviderSubmission
);
router.get(
  "/:id/deliverables/:deliverableId/file",
  requireAuth,
  requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE", "ACCOUNTANT"),
  requireContactRequestOrganization,
  downloadDeliverableFile
);

mountStaffFamilyVisit(router, { guard: [requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), requireContactRequestOrganization], uploadDeliverable: handleDeliverableUpload });
mountStaffTicketCases(router, { inOrganization: requireContactRequestOrganization, uploadTicket: handleDeliverableUpload, uploadEvidence: handleReceiptUpload });
mountStaffFlight(router, { guard: [requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), requireContactRequestOrganization], uploadTicket: handleDeliverableUpload });
mountStaffFerryBooking(router, { guard: [requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), requireContactRequestOrganization] });

export default router;
