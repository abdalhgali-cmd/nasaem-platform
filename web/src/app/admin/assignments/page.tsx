import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/admin-shell";
import { AssignmentsManager } from "@/components/admin/assignments-manager";
import { DepartmentsManager } from "@/components/admin/departments-manager";

export const metadata: Metadata = { title: "إسناد الطلبات — مركز التحكم — نسائم الحرمين", description: "إسناد الطلبات إلى موظفي العمليات النشطين." };

export default function AdminAssignmentsPage() {
  return <AdminShell title="الأقسام والإسناد" description="توزيع الطلبات على الموظفين النشطين مع تسجيل التغيير في سجل النشاط."><div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-10"><DepartmentsManager /></div><AssignmentsManager /></AdminShell>;
}
