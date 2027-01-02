import { AdminShell } from "@/components/admin/admin-shell";
import { FinanceCenter } from "@/components/admin/finance-center";

export const metadata = { title: "مركز الإدارة المالية — نسائم الحرمين" };
export default function FinancePage() {
  return <AdminShell title="مركز الإدارة المالية" description="التقارير والرقابة والإقفال · توقيت السودان"><FinanceCenter /></AdminShell>;
}
