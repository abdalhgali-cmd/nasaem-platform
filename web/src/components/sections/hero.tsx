import Link from "next/link";
import { ArrowLeft, ClipboardCheck, Search, ShieldCheck } from "lucide-react";
import { Container } from "@/components/container";
import { Button } from "@/components/ui/button";
import { HomeTasks } from "@/components/sections/home-tasks";
import { getPublicHomepage } from "@/lib/homepage";
import { getSiteAssetUrls } from "@/lib/site-assets";

const trustSignals = [
  { icon: ShieldCheck, label: "اختيار الخدمة بوضوح" },
  { icon: ClipboardCheck, label: "المستندات داخل مسار الطلب" },
  { icon: Search, label: "تتبع حالة الطلب" },
];

// One useful banner: Umrah, and beside it what a returning customer comes
// for. The words and the picture can be replaced from the back-office.
export async function Hero() {
  const [{ hero }, assetUrls] = await Promise.all([getPublicHomepage(), getSiteAssetUrls()]);
  const image = assetUrls["hero-image"] || "/art/makkah.svg";

  return (
    <section className="py-5 sm:py-8">
      <Container className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-6">
        <div className="relative isolate flex min-h-52 overflow-hidden rounded-3xl bg-[#102d50] text-white sm:min-h-72 lg:min-h-80" data-testid="home-banner">
          {/* eslint-disable-next-line @next/next/no-img-element -- a small local drawing, or the agency's own upload served by the backend. */}
          <img src={image} alt="" width={720} height={360} fetchPriority="high"
            className="absolute inset-y-0 left-0 -z-10 h-full w-[56%] object-cover [mask-image:linear-gradient(to_right,#000_58%,transparent)] sm:w-[62%]" />
          <div className="flex w-[64%] flex-col items-start justify-center gap-2 p-5 sm:w-[56%] sm:gap-4 sm:p-10">
            <h1 className="text-balance text-2xl font-extrabold leading-snug sm:text-4xl sm:leading-snug">{hero.title || "عمرتك من التأشيرة إلى العودة"}</h1>
            <p className="text-sm text-[#e9f0f7] sm:text-lg sm:leading-8">{hero.description || "تأشيرة فقط، أو برنامج كامل يتابعه موظف مخصص."}</p>
            <Button asChild variant="gold" size="lg" className="mt-1 rounded-xl px-5 font-extrabold sm:px-8">
              <Link href={hero.ctaTarget || "/umrah"}>{hero.ctaLabel || "ابدأ طلب العمرة"}</Link>
            </Button>
          </div>
        </div>
        <div className="grid content-start gap-3">
          <HomeTasks />
          <Link href="/track" className="flex min-h-16 items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 text-navy transition hover:border-primary">
            <Search className="size-6 shrink-0" aria-hidden="true" />
            <span className="grid flex-1"><b>تتبع طلبك</b><span className="text-xs text-muted-foreground">برقم هاتفك، دون حساب</span></span>
            <ArrowLeft className="size-5 shrink-0" aria-hidden="true" />
          </Link>
          <ul data-testid="homepage-trust-signals" aria-label="مزايا بدء الطلب من الموقع" className="hidden gap-3 rounded-2xl border border-border bg-card p-4 lg:grid">
            {trustSignals.map(({ icon: Icon, label }) => <li key={label} className="flex items-center gap-3 text-sm"><Icon className="size-5 shrink-0 text-primary dark:text-secondary" aria-hidden="true" /><span>{label}</span></li>)}
          </ul>
        </div>
      </Container>
    </section>
  );
}
