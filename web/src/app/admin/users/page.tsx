import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/admin-shell";
import { BranchesManager } from "@/components/admin/branches-manager";
import { StaffUsersManager } from "@/components/admin/staff-users-manager";

export const metadata: Metadata = {
  title: "الموظفون — مركز التحكم — نسائم الحرمين",
  description: "إدارة حسابات موظفي نسائم الحرمين وأدوارهم وحالاتهم.",
};

export default function AdminUsersPage() {
  return <AdminShell title="الموظفون" description="الحسابات والخدمات والصلاحيات ومتابعة العمل. الإسناد اختياري: يمكنك تنفيذ أي طلب بنفسك دون موظف."><StaffUsersManager /><BranchesManager /></AdminShell>;
}
