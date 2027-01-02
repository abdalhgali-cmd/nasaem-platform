import { confirmMyRequestDeliverableReceipt } from "./customer-portal.service.js";
import { downloadMyOrderInvoice } from "../payment-receipts/invoices.controller.js";
import { confirmRateHandler } from "../payment-settlement/payment-settlement.controller.js";
import { changeHandlers } from "../service-changes/service-changes.controller.js";
import { Router } from "express";
import { postAccountUmrahTickets } from "../umrah/umrah-ticket-booking.js";
import { postGuarantorExtraction, putCustomerGuarantors } from "../umrah/umrah-guarantors.controller.js";

import { requireCustomerAuth } from "../customer-auth/customer-auth.middleware.js";
import { requireFeatureEnabled } from "../feature-flags/feature-flags.middleware.js";
import { uploadContactRequestDocument } from "../../middleware/upload.middleware.js";
import { getOverview, getOrders, getOrder, getRequests, getRequest, uploadRequestDocument, downloadRequestDeliverable, getNotifications, readNotification, getDocuments, getCoupons, storeSelfOrder } from "./customer-portal.controller.js";
import { mountCustomerFamilyVisit } from "../family-visit/family-visit.routes.js";
import { mountCustomerFlight } from "../flight-reservations/flight-reservations.routes.js";
import { mountCustomerTicketCases } from "../ticket-cases/ticket-cases.routes.js";
import { expediteHandler } from "../request-expedite/request-expedite.routes.js";
import { mountSavedTravelers } from "../saved-travelers/saved-travelers.js";
import { mountTrips } from "../trips/trips.routes.js";
import { mountCustomerSupport } from "../support-chat/support-chat.routes.js";
import { applicationTicketHandler } from "../application-forms/application-requests.js";
import { emergencyHandler } from "../egypt-clearance/egypt-emergency.js";
import { downloadAccountReceipt, postAccountFlightChoice } from "../egypt-clearance/egypt-customer.controller.js";

const router = Router();

// Every route here requires a Customer session — never a staff User
// session (a different cookie, a different JWT scope; see
// customer-auth.middleware.js) — so this module is structurally
// unreachable by ADMIN/SUPER_ADMIN/staff tokens and vice versa.
router.use(requireCustomerAuth);

router.get("/overview", getOverview);
router.get("/orders", getOrders);
router.get("/orders/:id", getOrder);
router.get("/orders/:id/invoice", downloadMyOrderInvoice);
router.get("/requests", getRequests);
router.get("/requests/:id", getRequest);
router.post("/requests/:id/documents", requireFeatureEnabled("CUSTOMER_UPLOAD"), uploadContactRequestDocument, uploadRequestDocument);
router.get("/requests/:id/deliverables/:deliverableId/file", downloadRequestDeliverable);
router.post("/requests/:id/deliverables/:deliverableId/confirm-receipt", (req, res, next) => (async () => {
  const result = await confirmMyRequestDeliverableReceipt(req.customer.id, req.params.id, req.params.deliverableId);
  if (result.status !== 200) return res.status(result.status).json({ success: false, message: "الملف غير موجود" });
  return res.json({ success: true, data: result.data });
})().catch(next));
router.get("/requests/:id/payment-receipt/file", downloadAccountReceipt);
router.post("/requests/:id/egypt/flight", postAccountFlightChoice);
router.post("/requests/:id/application/ticket", applicationTicketHandler("customer"));
router.post("/requests/:id/egypt/emergency", emergencyHandler((req) => ({ customerId: req.customer.id })));
router.post("/requests/:id/umrah/tickets", postAccountUmrahTickets);
router.post("/requests/:id/payment-rate", confirmRateHandler("customer"));
const changes = changeHandlers("customer");
router.get("/requests/:id/changes", changes.list);
router.post("/requests/:id/changes", changes.submit);
router.post("/requests/:id/changes/:changeId/cancel", changes.cancel);
router.put("/requests/:id/umrah/guarantors", putCustomerGuarantors);
router.post("/requests/:id/umrah/guarantors/:guarantorId/extract", postGuarantorExtraction);
mountCustomerFamilyVisit(router, { audience: "customer", upload: [requireFeatureEnabled("CUSTOMER_UPLOAD"), uploadContactRequestDocument] });
mountCustomerFlight(router, { audience: "customer" });
mountCustomerTicketCases(router, { audience: "customer" });
router.post("/requests/:id/expedite", expediteHandler("customer"));
mountCustomerSupport(router, { audience: "customer" });
mountTrips(router, { audience: "customer" });
mountSavedTravelers(router);
router.get("/notifications", getNotifications);
router.patch("/notifications/:id/read", readNotification);
router.post("/orders", storeSelfOrder);
router.get("/documents", getDocuments);
router.get("/coupons", getCoupons);

export default router;
