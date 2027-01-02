import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/admin-shell";
import { QaOtpInbox } from "@/components/admin/qa-otp-inbox";

export const metadata: Metadata = { title: "رموز الاختبار — مركز التحكم — نسائم الحرمين", robots: { index: false } };

export default function AdminQaOtpPage() {
  return <AdminShell title="رموز الاختبار" description="بيئة QA فقط: رموز تحقق أرقام الاختبار إلى أن يُعتمد واتساب."><QaOtpInbox /></AdminShell>;
}
