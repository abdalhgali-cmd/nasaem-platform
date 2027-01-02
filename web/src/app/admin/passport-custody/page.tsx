import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/admin-shell";
import { PassportCustodyManager } from "@/components/admin/passport-custody";

export const metadata: Metadata = { title: "عهدة الجوازات — مركز التحكم — نسائم الحرمين", description: "مكان كل جواز لدى المكتب ومع من، بسجل حركات كامل." };

export default function AdminPassportCustodyPage() {
  return <AdminShell title="عهدة الجوازات" description="الجوازات الموجودة لدى المكتب وحركتها."><PassportCustodyManager /></AdminShell>;
}
