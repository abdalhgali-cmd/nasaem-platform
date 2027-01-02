import { Router } from "express";

import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { deleteGroupRequest, postGroupRequest, postPublish, postSchedule, postSupplier, putProgram, putSupplier, destroyMember, getGroup, getGroups, patchGroup, patchMember, storeGroup, storeMember } from "./umrah-groups.controller.js";

const router = Router();

router.use(requireAuth);

router.get("/", requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE", "ACCOUNTANT"), getGroups);
router.get("/:id", requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE", "ACCOUNTANT"), getGroup);
router.post("/", requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), storeGroup);
router.patch("/:id", requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), patchGroup);
const WORK = ["SUPER_ADMIN", "ADMIN", "EMPLOYEE"];
router.put("/:id/program", requireRole(...WORK), putProgram);
router.post("/:id/requests", requireRole(...WORK), postGroupRequest);
router.delete("/:id/requests/:requestId", requireRole(...WORK), deleteGroupRequest);
router.post("/:id/suppliers", requireRole(...WORK), postSupplier);
router.put("/:id/suppliers/:supplierId", requireRole(...WORK), putSupplier);
// What every customer of the group sees: managers only.
router.post("/:id/publish", requireRole("SUPER_ADMIN", "ADMIN"), postPublish);
router.post("/:id/schedule", requireRole("SUPER_ADMIN", "ADMIN"), postSchedule);
router.post("/:id/members", requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), storeMember);
router.patch("/:id/members/:memberId", requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), patchMember);
router.delete("/:id/members/:memberId", requireRole("SUPER_ADMIN", "ADMIN", "EMPLOYEE"), destroyMember);

export default router;
