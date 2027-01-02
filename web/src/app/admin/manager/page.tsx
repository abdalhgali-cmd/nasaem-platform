import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/admin-shell";
import { ManagerOverview } from "@/components/admin/manager-overview";

export const metadata: Metadata = { title: "نظرة المدير — نسائم الحرمين", description: "أعداد حية من الطلبات، وكل رقم يفتح سجلاته." };

export default function ManagerPage() {
  return <AdminShell title="نظرة المدير" description="أعداد حية من الطلبات نفسها، وكل رقم يفتح سجلاته."><ManagerOverview /></AdminShell>;
}
