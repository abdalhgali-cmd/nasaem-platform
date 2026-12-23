import { Router } from "express";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { qaOtpEnabled, qaOtpInbox } from "./qa-otp.js";

const router = Router();
// The session and role are checked first, like every staff route; then, where
// the inbox is off (production, any server not attested as staging), an
// administrator too gets the 404 of a route that does not exist.
router.get("/otp-inbox", requireAuth, requireRole("SUPER_ADMIN", "ADMIN"), async (req, res, next) => {
  if (!qaOtpEnabled()) return res.status(404).json({ success: false, message: "Route not found" });
  try {
    res.set("Cache-Control", "no-store");
    return res.json({ success: true, data: await qaOtpInbox(req.user.id) });
  } catch (error) {
    next(error);
  }
});
export default router;
