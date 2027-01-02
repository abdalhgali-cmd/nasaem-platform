import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/admin-shell";
import { StaffFile } from "@/components/admin/staff-file";

export const metadata: Metadata = { title: "ملف الموظف — نسائم الحرمين" };

export default async function StaffFilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AdminShell title="ملف الموظف" description="خدماته وصلاحياته وعمله الحالي ونشاطه."><StaffFile id={id} /></AdminShell>;
}
