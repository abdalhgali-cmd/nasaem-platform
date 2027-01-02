import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Container } from "@/components/container";
import { API_URL } from "@/lib/api-url";
import { getPublicHomepage } from "@/lib/homepage";
import { resolveServiceHref } from "@/lib/service-routes";

/** What the agency announces now (admin «محتوى الرئيسية»); nothing at all when there is none. */
export async function HomeBanners() {
  const { banners = [] } = await getPublicHomepage();
  if (!banners.length) return null;
  return (
    <section aria-labelledby="home-banners-title" className="pb-10" data-testid="home-banners"><Container className="grid gap-4">
      <h2 id="home-banners-title" className="nx-gold-line text-2xl font-extrabold text-navy sm:text-3xl">من الوكالة الآن</h2>
      <ul className="grid gap-4 md:grid-cols-2">{banners.map((banner) => (
        <li key={banner.id}><Link prefetch={false} href={resolveServiceHref({ code: banner.serviceCode, category: banner.category })} className="nx-photo-card flex min-h-44 items-end rounded-2xl">
          {/* eslint-disable-next-line @next/next/no-img-element -- the agency's upload, served by the backend. */}
          {banner.imageKey ? <img src={`${API_URL}/site-assets/${banner.imageKey}/file?v=${banner.version}`} alt="" loading="lazy" className="size-full object-cover" /> : null}
          <span className="flex w-full items-end gap-3 p-5"><span className="grid flex-1"><b className="text-xl text-white">{banner.title}</b>{banner.description ? <span className="text-white">{banner.description}</span> : null}</span><ArrowLeft className="size-6 shrink-0 text-white" aria-hidden="true" /></span>
        </Link></li>
      ))}</ul>
    </Container></section>
  );
}
