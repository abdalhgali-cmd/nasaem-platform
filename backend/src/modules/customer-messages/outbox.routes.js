// Managers: undelivered WhatsApp messages from the outbox (orders, payments,
// staff alerts) and a manual resend. Recipients are masked.
import { Router } from "express";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { listOutbound, resendOutbound } from "./outbox.js";

const router = Router();
router.get("/", requireAuth, requireRole("SUPER_ADMIN", "ADMIN"), listOutbound);
router.post("/:id/resend", requireAuth, requireRole("SUPER_ADMIN", "ADMIN"), resendOutbound);
export default router;
