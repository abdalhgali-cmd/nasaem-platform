import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/admin-shell";
import { WhatsAppBotManager } from "@/components/admin/whatsapp-bot-manager";

export const metadata: Metadata = { title: "نسيم — واتساب — مركز التحكم — نسائم الحرمين", description: "محادثات واتساب والرد الآلي والأسعار والهوامش." };

export default function AdminWhatsAppPage() {
  return <AdminShell title="نسيم — مساعد واتساب" description="المحادثات، التحويل إلى موظف، أسعار الشراء، الهوامش، أسعار الصرف والمحاكي."><WhatsAppBotManager /></AdminShell>;
}
