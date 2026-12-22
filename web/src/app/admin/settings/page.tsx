import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/admin-shell";
import { SettingsManager } from "@/components/admin/settings-manager";
import { CountryVisasManager } from "@/components/admin/country-visas-manager";
import { FamilyVisitManager } from "@/components/admin/family-visit-manager";
import { EgyptTermsManager } from "@/components/admin/egypt/egypt-terms-manager";
import { WorkingCalendarManager } from "@/components/admin/working-calendar-manager";

export const metadata: Metadata = { title: "إعدادات الموقع — مركز التحكم — نسائم الحرمين", description: "إدارة بيانات التواصل والشبكات الاجتماعية وSEO العامة." };

export default function AdminSettingsPage() {
  return <AdminShell title="إعدادات الموقع" description="معلومات التواصل والشبكات وSEO العامة، مع إبقاء الأسرار خارج لوحة CMS."><SettingsManager /><WorkingCalendarManager /><EgyptTermsManager /><CountryVisasManager /><FamilyVisitManager /></AdminShell>;
}
