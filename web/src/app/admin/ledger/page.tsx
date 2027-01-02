import { AdminShell } from "@/components/admin/admin-shell";
import { FinanceDesk } from "@/components/admin/finance-desk";

export const metadata = { title: "الدفتر المالي — نسائم الحرمين" };
export default function LedgerPage() {
  return <AdminShell title="الدفتر المالي" description="حسابات الوكالة حسب العملة · توقيت السودان"><FinanceDesk /></AdminShell>;
}
