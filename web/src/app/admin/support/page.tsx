import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/admin-shell";
import { SupportInbox } from "@/components/admin/support-inbox";

export const metadata: Metadata = { title: "محادثات العملاء — نسائم الحرمين", description: "محادثات العملاء من التطبيق والموقع." };

export default function SupportPage() {
  return <AdminShell title="محادثات العملاء" description="من التطبيق والموقع. محادثات واتساب منفصلة في صفحتها."><SupportInbox /></AdminShell>;
}
