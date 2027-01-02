import { AdminShell } from "@/components/admin/admin-shell";
import { TreasuryDesk } from "@/components/admin/treasury-desk";

export const metadata = { title: "البنوك وشجرة الحسابات — نسائم الحرمين" };
export default function TreasuryPage() {
  return <AdminShell title="البنوك وشجرة الحسابات" description="دفتر البنوك بالعملة الأصلية والجنيه السوداني · توقيت السودان"><TreasuryDesk /></AdminShell>;
}
