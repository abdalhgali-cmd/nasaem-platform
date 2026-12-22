import { Router } from "express";

import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { getReport } from "./finance.controller.js";
import { getReconciliations } from "../payment-settlement/payment-settlement.controller.js";
import { deleteSignature, downloadInvoice, getInvoices, getSignature, postCorrection, putSignature, uploadSignature } from "../payment-receipts/invoices.controller.js";

const router = Router();

router.use(requireAuth);

router.get("/reports", requireRole("SUPER_ADMIN", "ADMIN", "ACCOUNTANT"), getReport);

// Transfers that do not match what was owed.
router.get("/reconciliations", requireRole("SUPER_ADMIN", "ADMIN", "ACCOUNTANT"), getReconciliations);

// Issued invoices: list, file (latest correction or the original), a corrected
// copy, and the authorised signature printed on new ones.
router.get("/invoices", requireRole("SUPER_ADMIN", "ADMIN", "ACCOUNTANT"), getInvoices);
router.get("/invoices/:id/file", requireRole("SUPER_ADMIN", "ADMIN", "ACCOUNTANT"), downloadInvoice);
router.post("/invoices/:id/corrections", requireRole("SUPER_ADMIN", "ADMIN", "ACCOUNTANT"), postCorrection);
router.get("/invoice-signature", requireRole("SUPER_ADMIN", "ADMIN"), getSignature);
router.put("/invoice-signature", requireRole("SUPER_ADMIN", "ADMIN"), uploadSignature, putSignature);
router.delete("/invoice-signature", requireRole("SUPER_ADMIN", "ADMIN"), deleteSignature);

export default router;
