import { AdminShell } from "@/components/admin/admin-shell";
import { AccountsDesk } from "@/components/admin/accounts-desk";

export const metadata = { title: "الأستاذ العام والرواتب — نسائم الحرمين" };
export default function AccountsPage() {
  return <AdminShell title="الأستاذ العام والرواتب" description="القيود التلقائية والميزانية حسب العملة · توقيت السودان"><AccountsDesk /></AdminShell>;
}
