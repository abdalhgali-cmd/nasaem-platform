import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/admin-shell";
import { FerryDesk } from "@/components/admin/ferries/ferry-desk";

export const metadata: Metadata = {
  title: "العبّارات — نسائم الحرمين",
  description: "رحلات العبّارات وجداولها وأسعارها ورسائل الركاب.",
};

export default function FerryDeskPage() {
  return <AdminShell><div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-10"><FerryDesk /></div></AdminShell>;
}
