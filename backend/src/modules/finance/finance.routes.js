import {operate,oversight} from "./oversight.js";
import { centerView, control } from "./finance-center.js";
import { workbook } from "./finance-export.js";
import { generalLedger } from "./general-ledger.js";
import { treasuryView, postTreasury } from "./treasury.js";
import { journalView, postEntry } from "./journal.js";
import { submitDeposit, decideDeposit, externalProof, externalQueue, reviewExternal, submitExternal } from "./external-intake.js";
import { uploadPassportImage } from "../../middleware/upload.middleware.js";
import { requireFeatureEnabled } from "../feature-flags/feature-flags.middleware.js";
import { Router } from "express";

import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { getReport } from "./finance.controller.js";
import { parsePagination } from "../../utils/pagination.js";
import { TRANSFER_STATUS, listTransfers } from "../payment-settlement/transfer-ledger.js";
import { getReconciliations } from "../payment-settlement/payment-settlement.controller.js";
import { deleteSignature, downloadInvoice, getInvoices, getSignature, postCorrection, putSignature, uploadSignature } from "../payment-receipts/invoices.controller.js";

const router = Router();

router.use(requireAuth);
const financeRoles = ["SUPER_ADMIN","ADMIN","ACCOUNTANT"];
// EMPLOYEE: only the holder of that personal custody (checked in submitDeposit).
router.post("/external/:id/deposit", requireRole(...financeRoles,"EMPLOYEE"), requireFeatureEnabled("DOCUMENTS"), uploadPassportImage, submitDeposit);
router.post("/external/:id/deposit-review", requireRole(...financeRoles), requireFeatureEnabled("DOCUMENTS"), decideDeposit);
// EMPLOYEE: only the personal custodies they hold (filtered in externalQueue).
router.get("/external", requireRole(...financeRoles,"EMPLOYEE"), externalQueue);
router.post("/external", requireRole(...financeRoles,"EMPLOYEE"), requireFeatureEnabled("DOCUMENTS"), uploadPassportImage, submitExternal);
router.get("/external/:id/proof", requireRole(...financeRoles), requireFeatureEnabled("DOCUMENTS"), externalProof);
router.post("/external/:id/review", requireRole(...financeRoles), reviewExternal);
router.get("/oversight", requireRole("SUPER_ADMIN","ADMIN","ACCOUNTANT"),async(req,res)=>{
  res.set("Cache-Control","private, no-store");
  res.json({success:true,data:await oversight(req.user)});
});
router.post("/oversight", requireRole("SUPER_ADMIN","ADMIN","ACCOUNTANT"),async(req,res)=>{
  res.status(200).json({success:true,data:await operate(req.user,req.body)});
});
router.get("/center", requireRole("SUPER_ADMIN","ADMIN","ACCOUNTANT"), async(req,res)=>{
  res.set("Cache-Control","private, no-store");
  const data=await centerView(req.user,req.query.period);
  if(req.query.format==="xlsx"){
    if(data.report.revision!==req.query.revision) return res.status(409).json({success:false,message:"حدّث التقرير أولاً"});
    return res.attachment("Nasaem-"+data.report.period+".xlsx").send(await workbook(data.report));
  }
  res.json({success:true,data});
});
router.post("/center", requireRole("SUPER_ADMIN","ADMIN","ACCOUNTANT"), async(req,res)=>{
  res.status(201).json({success:true,data:await control(req.user,req.body)});
});
router.get("/general-ledger", requireRole("SUPER_ADMIN", "ADMIN", "ACCOUNTANT"), async (req,res)=>{
  res.set("Cache-Control","private, no-store");
  res.json({success:true,data:await generalLedger(req.user)});
});
router.get("/treasury", requireRole("SUPER_ADMIN", "ADMIN", "ACCOUNTANT"), async (req,res)=>{
  res.set("Cache-Control","private, no-store");
  res.json({success:true,data:await treasuryView(req.user)});
});
router.post("/treasury", requireRole("SUPER_ADMIN", "ADMIN", "ACCOUNTANT"), async (req,res)=>{
  const data=await postTreasury(req.user,req.body);
  res.status(data.replayed?200:201).json({success:true,data});
});
router.get("/journal", requireRole("SUPER_ADMIN", "ADMIN", "ACCOUNTANT"), async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  res.json({ success: true, data: await journalView(req.user, req.query.day) });
});
router.post("/journal", requireRole("SUPER_ADMIN", "ADMIN", "ACCOUNTANT"), async (req, res) => {
  const data = await postEntry(req.user, req.body);
  res.status(data.replayed ? 200 : 201).json({ success: true, data });
});

router.get("/reports", requireRole("SUPER_ADMIN", "ADMIN", "ACCOUNTANT"), getReport);

// Transfers that do not match what was owed.
router.get("/reconciliations", requireRole("SUPER_ADMIN", "ADMIN", "ACCOUNTANT"), getReconciliations);

// Every bank transfer presented, its reference and where else it was used.
router.get("/transfers", requireRole("SUPER_ADMIN", "ADMIN", "ACCOUNTANT"), async (req, res) => {
  const { page, limit } = parsePagination(req.query);
  res.set("Cache-Control", "private, no-store");
  res.json({ success: true, ...(await listTransfers({
    organizationId: req.user.organizationId, page, limit, duplicatesOnly: req.query.duplicates === "1",
    status: Object.hasOwn(TRANSFER_STATUS, String(req.query.status)) ? req.query.status : undefined,
    search: typeof req.query.search === "string" && req.query.search.trim() ? req.query.search.trim().slice(0, 80) : undefined,
  })) });
});

// Issued invoices: list, file (latest correction or the original), a corrected
// copy, and the authorised signature printed on new ones.
router.get("/invoices", requireRole("SUPER_ADMIN", "ADMIN", "ACCOUNTANT"), getInvoices);
router.get("/invoices/:id/file", requireRole("SUPER_ADMIN", "ADMIN", "ACCOUNTANT"), downloadInvoice);
router.post("/invoices/:id/corrections", requireRole("SUPER_ADMIN", "ADMIN", "ACCOUNTANT"), postCorrection);
router.get("/invoice-signature", requireRole("SUPER_ADMIN", "ADMIN"), getSignature);
router.put("/invoice-signature", requireRole("SUPER_ADMIN", "ADMIN"), uploadSignature, putSignature);
router.delete("/invoice-signature", requireRole("SUPER_ADMIN", "ADMIN"), deleteSignature);

export default router;
