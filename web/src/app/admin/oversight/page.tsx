import { AdminShell } from "@/components/admin/admin-shell";
import { FinanceOversight } from "@/components/admin/finance-oversight";

export const metadata = { title: "الرقابة والتخطيط — نسائم الحرمين" };
export default function OversightPage() {
  return <AdminShell title="الرقابة والتخطيط" description="الموافقات ومطابقة الكشوف والرقابة السنوية · توقيت السودان"><FinanceOversight /></AdminShell>;
}
