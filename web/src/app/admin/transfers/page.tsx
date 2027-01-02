import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/admin-shell";
import { TransferLedger } from "@/components/admin/transfer-ledger";

export const metadata: Metadata = { title: "سجل التحويلات — نسائم الحرمين", description: "كل تحويل قُدّم للوكالة ورقمه المرجعي وأين استُخدم." };

export default function TransfersPage() {
  return <AdminShell title="سجل التحويلات" description="كل تحويل قُدّم للوكالة في مكان واحد، لأي خدمة كان. الإشعار ادعاء يُراجع مع كشف البنك، وليس دليل وصول المبلغ."><TransferLedger /></AdminShell>;
}
