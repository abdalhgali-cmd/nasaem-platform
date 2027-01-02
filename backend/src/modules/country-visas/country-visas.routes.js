import { Router } from "express";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { jsonSettingHandlers } from "../../utils/json-setting.js";
import { countryVisaSetting } from "./country-visas.js";

// Processing targets and the express option; prices are in service-prices.
const router = Router();
const { get, put } = jsonSettingHandlers(countryVisaSetting);
router.get("/", requireAuth, requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), get);
router.put("/", requireAuth, requireRole("SUPER_ADMIN", "ADMIN"), put);
export default router;
