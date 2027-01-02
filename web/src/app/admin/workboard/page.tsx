import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/admin-shell";
import { Workboard } from "@/components/admin/workboard";

export const metadata: Metadata = { title: "صندوق الطلبات — نسائم الحرمين", description: "الطلبات المفتوحة حسب ما تنتظره، لكل قسم وموظف." };

export default function WorkboardPage() {
  return <AdminShell title="صندوق الطلبات" description="كل الطلبات الواردة في مكان واحد: حالتها، ودفعها، وما ينقصها، وآخر إجراء، والخطوة التالية."><Workboard /></AdminShell>;
}
