import Link from "next/link";
import { Container } from "@/components/container";
import { ServiceShowcaseCards, type ShowcaseService } from "@/components/sections/service-showcase-cards";
import { getPublicCatalog, type PublicCatalog } from "@/lib/services";
import { isTravelPackage, isUmrahService, resolveServiceHref } from "@/lib/service-routes";

// The homepage's service cards. A card is shown only when the public catalog
// (the agency's back-office) currently publishes something for it: no
// service is advertised that cannot be requested, and no price is shown here
// (each page shows the agency's own price for the exact option chosen).
const isEgypt = (item: { code: string }) => item.code.startsWith("VISA-EGYPT-CLEARANCE");

export function showcaseServices(catalog: PublicCatalog): ShowcaseService[] {
  const { services, visaTypes, packages } = catalog;
  const cards: ShowcaseService[] = [
    {
      key: "umrah",
      title: "العمرة",
      description: "باقات العمرة، بيانات المعتمرين ومستنداتهم، والدفع بالسعر المعتمد.",
      href: "/umrah",
      count: packages.filter(isUmrahService).length + services.filter((item) => item.code === "SVC-UMRAH").length,
    },
    {
      key: "egypt",
      title: "الموافقة الأمنية لمصر",
      description: "جوي أو بري، ثم بيانات السفر عندما تحدد رحلتك.",
      href: "/visas/egypt-security-approval",
      count: visaTypes.filter(isEgypt).length,
    },
    { key: "flights", title: "تذاكر الطيران", description: "حدّد خط الرحلة والمسافرين، ثم راجع العرض قبل اعتماد الحجز.", href: "/flights", count: services.filter(item => item.category === "flight").length },
    { key: "ferries", title: "حجز العبارات", description: "اختر المسار والتاريخ وعدد المسافرين لمراجعة التوفر.", href: "/ferries", count: services.filter(item => item.category === "ferry").length },
    { key: "visas", title: "التأشيرات والخدمات القنصلية", description: "الزيارة والعمل والتأشيرات الدولية ومتطلبات كل نوع.", href: "/visas", count: visaTypes.filter(item => !isEgypt(item) && item.category !== "UMRAH").length },
    { key: "hotels", title: "حجز الفنادق", description: "حدد المدينة والتواريخ والغرف؛ يراجع الفريق التوفر والسعر ويرسل العرض.", href: "/hotels", count: services.filter(item => resolveServiceHref(item) === "/hotels").length },
    { key: "packages", title: "باقات السفر", description: "باقات العائلة وشهر العسل ورحلات العمل، مع مراجعة تفاصيل الرحلة قبل التأكيد.", href: "/packages", count: Array.from(new Set([...packages, ...services].filter(isTravelPackage).map(item => item.id))).length },
    { key: "tasheel", title: "مواعيد تساهيل", description: "أرسل بيانات المتقدمين ونوع التأشيرة والمركز المطلوب لمراجعة الموعد.", href: "/services/tasheel", count: services.filter(item => item.code === "SVC-TASHEEL").length },
  ];
  return cards.filter((card) => card.count > 0);
}

export async function HomeServicesShowcase() {
  const cards = showcaseServices(await getPublicCatalog());
  if (cards.length === 0) return null;

  return (
    <section id="services" className="scroll-mt-24 py-20 sm:py-24" aria-labelledby="home-services-title">
      <Container>
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-sm font-extrabold text-primary dark:text-secondary">خدمات نسائم الحرمين</p>
          <h2 id="home-services-title" className="mt-2 text-3xl font-black tracking-tight text-foreground sm:text-4xl">
            اختر خدمتك وابدأ من المكان الصحيح
          </h2>
          <p className="mt-3 text-sm leading-7 text-muted-foreground sm:text-base">
            بيانات ومتطلبات واضحة، ومراجعة السعر قبل الدفع، ومتابعة من نفس الطلب.
          </p>
        </div>
        <ServiceShowcaseCards cards={cards} />
        <p className="mt-8 text-center"><Link className="font-bold text-primary underline underline-offset-4 dark:text-secondary" href="/services">استعرض جميع الخدمات والباقات المنشورة</Link></p>
      </Container>
    </section>
  );
}
