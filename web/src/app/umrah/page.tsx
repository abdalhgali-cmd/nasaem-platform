import type { Metadata } from "next";
import { Container } from "@/components/container";
import { UmrahBookingSection } from "@/components/sections/umrah-booking-section";
import { buildPageMetadata } from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  path: "/umrah",
  title: "طلب العمرة",
  description: "اختر باقة العمرة، أدخل بيانات المعتمرين وارفع المستندات، وراجع السعر النهائي بالريال السعودي والجنيه السوداني قبل الدفع.",
});

export default function UmrahPage() {
  return (
    <section id="book" aria-label="طلب العمرة" className="scroll-mt-24 bg-gradient-to-b from-primary/8 via-background to-background py-4 sm:py-14">
      <Container>
        <div className="mx-auto mb-4 max-w-2xl sm:mb-8 text-center">
          <p className="text-sm font-black text-primary dark:text-secondary">العمرة</p>
          <h1 className="mt-1 text-2xl font-black tracking-tight text-foreground sm:mt-2 sm:text-4xl">
            اختر باقة العمرة
          </h1>
        </div>
        <UmrahBookingSection />
      </Container>
    </section>
  );
}
