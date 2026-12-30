import Link from "next/link";
import { ClipboardCheck, Search, ShieldCheck } from "lucide-react";
import { Container } from "@/components/container";
import { Button } from "@/components/ui/button";
import { SitePhoto } from "@/components/site-photo";
import { HomeTasks } from "@/components/sections/home-tasks";
import { getPublicHomepage } from "@/lib/homepage";
import { getSiteAssetUrls } from "@/lib/site-assets";

const trustSignals = [
  { icon: ShieldCheck, label: "اختيار الخدمة بوضوح" },
  { icon: ClipboardCheck, label: "المستندات داخل مسار الطلب" },
  { icon: Search, label: "تتبع حالة الطلب" },
];

// The approved first screen: one photograph with «رحلتك تبدأ هنا». The words,
// the picture and an extra button can be set from the back-office.
export async function Hero() {
  const [{ hero }, assetUrls] = await Promise.all([getPublicHomepage(), getSiteAssetUrls()]);
  const upload = assetUrls["hero-image"];

  return (
    <section className="pt-3 pb-4 sm:pt-6 sm:pb-6">
      <Container className="grid lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-6">
        <div className="nx-photo-card flex min-h-[max(10.5rem,46vw)] items-end rounded-3xl sm:min-h-72 lg:min-h-96" data-testid="home-banner">
          {upload
            // eslint-disable-next-line @next/next/no-img-element -- the agency's own upload served by the backend.
            ? <img src={upload} alt="" width={1200} height={600} fetchPriority="high" className="size-full object-cover" />
            : <SitePhoto name="home" eager sizes="(min-width: 1024px) 68vw, 100vw" />}
          <div className="nx-photo-copy grid justify-items-start gap-2 p-5 sm:gap-3 sm:p-9">
            <h1 className="text-balance text-3xl font-extrabold leading-snug text-white sm:text-5xl sm:leading-snug">{hero.title || "رحلتك تبدأ هنا"}</h1>
            {hero.description ? <p className="max-w-xl text-base text-white sm:text-lg">{hero.description}</p> : null}
            {hero.ctaLabel ? <Button asChild variant="gold" size="lg" className="mt-1 rounded-xl px-6 font-extrabold"><Link href={hero.ctaTarget || "/umrah"}>{hero.ctaLabel}</Link></Button> : null}
          </div>
        </div>
        <div className="flex flex-col gap-3 max-lg:has-[[data-testid=home-tasks]]:mt-4">
          <HomeTasks />
          <ul data-testid="homepage-trust-signals" aria-label="مزايا بدء الطلب من الموقع" className="hidden gap-4 rounded-2xl border border-border bg-card p-7 lg:grid lg:flex-1 lg:content-evenly">
            {trustSignals.map(({ icon: Icon, label }) => <li key={label} className="flex items-center gap-4 text-base font-semibold"><Icon className="size-8 shrink-0 text-primary dark:text-secondary" aria-hidden="true" /><span>{label}</span></li>)}
          </ul>
        </div>
      </Container>
    </section>
  );
}
