import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/admin-shell";
import { Workboard } from "@/components/admin/workboard";

export const metadata: Metadata = { title: "متابعة الطلبات — نسائم الحرمين", description: "الطلبات المفتوحة حسب ما تنتظره، لكل قسم وموظف." };

export default function WorkboardPage() {
  return <AdminShell title="متابعة الطلبات" description="الطلبات المفتوحة حسب ما تنتظره الآن، لكل قسم وموظف."><Workboard /></AdminShell>;
}
