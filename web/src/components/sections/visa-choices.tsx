import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { ServiceArt, SitePhoto } from "@/components/site-photo";
import { hasPhoto } from "@/lib/photos";
import { HOME_GROUPS, withPublished } from "@/lib/service-finder";
import type { PublicCatalog } from "@/lib/services";

const LINES: Record<string, string> = {
  egypt: "للدخول جوًا أو عبر المعبر البري",
  ethiopia: "تأشيرة فقط، أو مع التذكرة",
  uganda: "تأشيرة فقط، أو مع التذكرة",
  "south-sudan": "تأشيرة فقط، أو مع التذكرة",
  family: "لزيارة أهلك المقيمين في السعودية",
};

// The five visas and approvals, each with its own page. Prices and documents
// stay on that page, from the agency's catalog.
export function VisaChoices({ catalog }: { catalog: PublicCatalog }) {
  const keys = HOME_GROUPS.find((group) => group.key === "visas")!.services as readonly string[];
  return (
    <ul className="mx-auto mt-8 grid max-w-4xl gap-3 sm:grid-cols-2" data-testid="visa-services">
      {withPublished(catalog).filter((service) => keys.includes(service.key)).map((service) => {
        const inside = <>
          <span className="grid h-19 w-24 shrink-0 place-items-center overflow-hidden rounded-xl bg-[#e6e9f7]">{hasPhoto(`place-${service.key}`) ? <SitePhoto name={`place-${service.key}`} sizes="96px" /> : <ServiceArt name={service.key} />}</span>
          <span className="grid min-w-0 flex-1 gap-0.5"><b className="text-lg leading-snug text-navy">{service.label}</b><span className="text-sm text-muted-foreground">{service.item ? LINES[service.key] : "غير متاحة الآن"}</span></span>
        </>;
        const row = "flex min-h-24 items-center gap-4 rounded-2xl border border-border bg-card p-2 pe-4";
        return (
          <li key={service.key}>{service.item
            ? <Link prefetch={false} href={service.href} data-service={service.key} className={`${row} h-full transition hover:border-primary`}>{inside}<ArrowLeft className="size-5 shrink-0 text-primary dark:text-secondary" aria-hidden="true" /></Link>
            : <div data-service-unavailable={service.key} className={`${row} h-full bg-section`}>{inside}</div>}</li>
        );
      })}
    </ul>
  );
}
