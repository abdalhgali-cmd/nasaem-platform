import type { Metadata } from "next";
import { Container } from "@/components/container";
import { TripsPanel } from "@/components/sections/trips-panel";

export const metadata: Metadata = { title: "رحلاتي ووثائقي", description: "رحلاتك القادمة والمكتملة، وتذاكرك وتأشيراتك وفواتيرك لدى نسائم الحرمين.", robots: { index: false } };

export default function TripsPage() {
  return (
    <section className="py-8 sm:py-12"><Container className="grid gap-6">
      <h1 className="nx-gold-line text-3xl font-extrabold text-primary sm:text-4xl dark:text-navy">رحلاتي ووثائقي</h1>
      <TripsPanel />
    </Container></section>
  );
}
