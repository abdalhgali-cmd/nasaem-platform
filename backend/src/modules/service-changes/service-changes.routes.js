import { Router } from "express";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { getOpenChanges } from "./service-changes.controller.js";

// The staff queue of open change requests; the per-request routes live with
// the request (contact-requests, tracking, customer account).
const router = Router();
router.get("/", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), getOpenChanges);
export default router;
