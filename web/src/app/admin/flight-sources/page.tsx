import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/admin-shell";
import { FlightSources } from "@/components/admin/flight-sources";

export const metadata: Metadata = { title: "مصادر الطيران — نسائم الحرمين", description: "الربط مع شركات الطيران ومواعيد قراءة الجداول والأسعار." };

export default function FlightSourcesPage() {
  return <AdminShell title="مصادر الطيران" description="حالة الربط مع كل شركة، ومتى نقرأ الجداول والأسعار."><FlightSources /></AdminShell>;
}
