import { Router } from "express";

import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { getFile, getUser, resetPassword, getUsers, storeUser, updateFinanceAccess, updateRole, updateStatus } from "./users.controller.js";

const router = Router();

router.use(requireAuth);

router.get("/", requireRole("SUPER_ADMIN", "ADMIN"), getUsers);
router.get("/:id", requireRole("SUPER_ADMIN", "ADMIN"), getUser);
router.get("/:id/file", requireRole("SUPER_ADMIN", "ADMIN"), getFile);
router.post("/", requireRole("SUPER_ADMIN"), storeUser);
router.post("/:id/reset-password", requireRole("SUPER_ADMIN"), resetPassword);
router.patch("/:id/status", requireRole("SUPER_ADMIN", "ADMIN"), updateStatus);
router.patch("/:id/finance-access", requireRole("SUPER_ADMIN"), updateFinanceAccess);
router.patch("/:id/role", requireRole("SUPER_ADMIN"), updateRole);

export default router;
