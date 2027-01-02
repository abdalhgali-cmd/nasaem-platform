import supportChatRoutes from "../modules/support-chat/support-chat.routes.js";
import requestExpediteRoutes from "../modules/request-expedite/request-expedite.routes.js";
import managerOverviewRoutes from "../modules/manager-overview/manager-overview.routes.js";
import outboxRoutes from "../modules/customer-messages/outbox.routes.js";
import passportCustodyRoutes from "../modules/passport-custody/passport-custody.js";
import operationsOverviewRoutes from "../modules/operations-overview/operations-overview.routes.js";
import servicePriceRoutes from "../modules/service-prices/service-prices.routes.js";
import workingCalendarRoutes from "../modules/working-calendar/working-calendar.settings.js";
import serviceChangeRoutes from "../modules/service-changes/service-changes.routes.js";
import ticketCaseRoutes from "../modules/ticket-cases/ticket-cases.routes.js";
import ferryDeskRoutes from "../modules/ferries/ferry-desk.routes.js";
import flightReservationRoutes from "../modules/flight-reservations/flight-reservations.routes.js";
import applicationFormRoutes from "../modules/application-forms/application-forms.routes.js";
import countryVisaRoutes from "../modules/country-visas/country-visas.routes.js";
import familyVisitRoutes from "../modules/family-visit/family-visit.routes.js";
import egyptTermsRoutes from "../modules/egypt-clearance/egypt-terms.js";
import { Router } from "express";

import prisma from "../config/database.js";
import authRoutes from "../modules/auth/auth.routes.js";
import customerAuthRoutes from "../modules/customer-auth/customer-auth.routes.js";
import customerPortalRoutes from "../modules/customer-portal/customer-portal.routes.js";
import couponRoutes from "../modules/coupons/coupons.routes.js";
import customerRoutes from "../modules/customers/customers.routes.js";
import orderRoutes from "../modules/orders/orders.routes.js";
import paymentRoutes from "../modules/payments/payments.routes.js";
import documentRoutes from "../modules/documents/documents.routes.js";
import offerRoutes from "../modules/offers/offers.routes.js";
import settingsRoutes from "../modules/settings/settings.routes.js";
import dashboardRoutes from "../modules/dashboard/dashboard.routes.js";
import branchRoutes from "../modules/branches/branches.routes.js";
import supplierRoutes from "../modules/suppliers/suppliers.routes.js";
import userRoutes from "../modules/users/users.routes.js";
import serviceRoutes from "../modules/services/services.routes.js";
import activityRoutes from "../modules/activity/activity.routes.js";
import notificationRoutes from "../modules/notifications/notifications.routes.js";
import contactRequestRoutes from "../modules/contact-requests/contact-requests.routes.js";
import contactRequestTrackingRoutes from "../modules/contact-request-tracking/contact-request-tracking.routes.js";
import intakeDraftRoutes from "../modules/intake-drafts/intake-drafts.routes.js";
import passportOcrRoutes from "../modules/passport-ocr/passport-ocr.routes.js";
import siteAssetRoutes from "../modules/site-assets/site-assets.routes.js";
import flightRoutes from "../modules/flights/flights.routes.js";
import flightBookingRoutes from "../modules/flight-bookings/flight-bookings.routes.js";
import paymentAccountRoutes from "../modules/payment-accounts/payment-accounts.routes.js";
import paymentAccountPublicRoutes from "../modules/payment-accounts/payment-accounts.public.routes.js";
import umrahGroupRoutes from "../modules/umrah-groups/umrah-groups.routes.js";
import staffDepartmentRoutes from "../modules/staff-departments/staff-departments.routes.js";
import financeRoutes from "../modules/finance/finance.routes.js";
import homepageRoutes from "../modules/homepage/homepage.routes.js";
import themeRoutes from "../modules/theme/theme.routes.js";
import visaTypeRoutes from "../modules/visa-types/visa-types.routes.js";
import ferryRoutes from "../modules/ferries/ferries.routes.js";
import airlineRoutes from "../modules/airlines/airlines.routes.js";
import airportRoutes from "../modules/airports/airports.routes.js";
import featureFlagRoutes from "../modules/feature-flags/feature-flags.routes.js";
import qaOtpRoutes from "../modules/qa-otp/qa-otp.routes.js";
import stagingOpsRoutes from "../modules/staging-ops/staging-ops.routes.js";
import whatsappBotRoutes from "../modules/whatsapp-bot/whatsapp-bot.routes.js";
import { deploymentName, pricesAreTestData } from "../config/deployment.js";

const router = Router();

router.get("/health", async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.status(200).json({ success: true, system: "Nasaem Platform API", version: "1.0.0", database: "connected", status: "running", environment: deploymentName(), pricesAreTestData: pricesAreTestData() });
  } catch (error) {
    res.status(500).json({ success: false, system: "Nasaem Platform API", version: "1.0.0", database: "disconnected", status: "error" });
  }
});

router.use("/auth", authRoutes);
router.use("/customer-auth", customerAuthRoutes);
router.use("/customer", customerPortalRoutes);
router.use("/coupons", couponRoutes);
router.use("/users", userRoutes);
router.use("/customers", customerRoutes);
router.use("/orders", orderRoutes);
router.use("/payments", paymentRoutes);
router.use("/documents", documentRoutes);
router.use("/offers", offerRoutes);
router.use("/settings", settingsRoutes);
router.use("/dashboard", dashboardRoutes);
router.use("/branches", branchRoutes);
router.use("/suppliers", supplierRoutes);
router.use("/services", serviceRoutes);
// Staging-only operator actions: 404 on any server that cannot prove it is staging.
router.use("/admin/staging", stagingOpsRoutes);
router.use("/qa", qaOtpRoutes);
router.use("/activity-logs", activityRoutes);
router.use("/notifications", notificationRoutes);
router.use("/contact-requests", contactRequestRoutes);
router.use("/tracking", contactRequestTrackingRoutes);
// Smart Case Operations — Release B: server-side intake drafts (public,
// authorized by the draft's own unguessable token — see the module's routes).
router.use("/intake-drafts", intakeDraftRoutes);
router.use("/payment-accounts", paymentAccountRoutes);
router.use("/payment-accounts/public", paymentAccountPublicRoutes);
router.use("/passport-ocr", passportOcrRoutes);
router.use("/site-assets", siteAssetRoutes);
router.use("/flights/booking", flightReservationRoutes);
router.use("/flights", flightRoutes);
router.use("/flight-bookings", flightBookingRoutes);
router.use("/umrah-groups", umrahGroupRoutes);
router.use("/staff-departments", staffDepartmentRoutes);
router.use("/support-chat", supportChatRoutes);
router.use("/request-expedite", requestExpediteRoutes);
router.use("/operations-overview", operationsOverviewRoutes);
router.use("/outbox", outboxRoutes);
router.use("/passport-custody", passportCustodyRoutes);
router.use("/manager-overview", managerOverviewRoutes);
router.use("/service-prices", servicePriceRoutes);
router.use("/working-calendar", workingCalendarRoutes);
router.use("/service-changes", serviceChangeRoutes);
router.use("/egypt-terms", egyptTermsRoutes);
router.use("/family-visit", familyVisitRoutes);
router.use("/ticket-cases", ticketCaseRoutes);
router.use("/application-forms", applicationFormRoutes);
router.use("/country-visas", countryVisaRoutes);
router.use("/finance", financeRoutes);
router.use("/homepage", homepageRoutes);
router.use("/theme", themeRoutes);
router.use("/visa-types", visaTypeRoutes);
router.use("/ferries/desk", ferryDeskRoutes);
router.use("/ferries", ferryRoutes);
router.use("/airlines", airlineRoutes);
router.use("/airports", airportRoutes);
router.use("/feature-flags", featureFlagRoutes);
// «نسيم» WhatsApp assistant: Meta webhook, price-monitor ingest, staff admin.
router.use("/whatsapp-bot", whatsappBotRoutes);

export default router;
