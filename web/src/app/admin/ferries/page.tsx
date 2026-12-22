import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/admin-shell";
import { FerryDesk } from "@/components/admin/ferries/ferry-desk";

export const metadata: Metadata = {
  title: "العبّارات — نسائم الحرمين",
  description: "رحلات العبّارات وجداولها وأسعارها ورسائل الركاب.",
};

export default function FerryDeskPage() {
  return <AdminShell><FerryDesk /></AdminShell>;
}
