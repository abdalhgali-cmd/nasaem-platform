import { AdminShell } from "@/components/admin/admin-shell";
import { MyCustody } from "@/components/admin/external-intake";

export const metadata = { title: "عهدتي المالية — نسائم الحرمين" };
export default function MyCustodyPage() {
  return <AdminShell title="عهدتي المالية" description="توريد المبالغ المستلمة شخصياً للمراجعة المستقلة"><MyCustody /></AdminShell>;
}
