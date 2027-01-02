import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/admin-shell";
import { ServicePricesManager } from "@/components/admin/service-prices-manager";

export const metadata: Metadata = { title: "أسعار الخدمات والصرف — مركز التحكم — نسائم الحرمين", description: "أسعار الصرف وأسعار الخدمات حسب القواعد." };

export default function AdminServicePricesPage() {
  return <AdminShell title="أسعار الخدمات والصرف" description="كل سعر جديد يبدأ من تاريخه، والطلبات المدفوعة لا تتغيّر."><ServicePricesManager /></AdminShell>;
}
