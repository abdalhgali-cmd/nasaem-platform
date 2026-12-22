import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/admin-shell";
import { InvoicesManager } from "@/components/admin/invoices-manager";

export const metadata: Metadata = { title: "الفواتير والتسويات — مركز التحكم — نسائم الحرمين", description: "الفواتير الصادرة والتحويلات غير المطابقة." };

export default function AdminInvoicesPage() {
  return <AdminShell title="الفواتير والتسويات" description="التحويلات التي لا تطابق المطلوب، والفواتير الرسمية ونسخها المصححة."><InvoicesManager /></AdminShell>;
}
