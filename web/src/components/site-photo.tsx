import { hasPhoto, photoSources } from "@/lib/photos";
import { serviceArt } from "@/lib/service-art";
import { cn } from "@/lib/utils";

/** One of the licensed photographs (docs/implementation/IMAGE_CREDITS.md), or nothing when there is none. */
export function SitePhoto({ name, sizes = "100vw", eager = false, className }: { name: string; sizes?: string; eager?: boolean; className?: string }) {
  if (!hasPhoto(name)) return null;
  const { src, srcset } = photoSources(name, "/photos");
  // Phones get the 720 px file whatever their density: at this size the larger
  // one looks the same and costs a slow connection more than a second. Inside
  // <picture> React also leaves the file out of the pages it only prefetches.
  return (
    <picture className="contents">
      <source media="(max-width: 640px)" srcSet={srcset.split(", ").slice(0, 2).join(", ")} sizes={sizes} />
      <img src={src} srcSet={srcset} sizes={sizes} alt="" width={720} height={480} decoding="async" className={cn("size-full object-cover", className)} {...(eager ? { fetchPriority: "high" as const } : { loading: "lazy" as const })} />
    </picture>
  );
}

/** The photograph above a request's first step. */
export function StepPhoto({ name }: { name: string }) {
  return hasPhoto(name) ? <div className="nx-page-photo"><SitePhoto name={name} eager sizes="(min-width: 640px) 832px, 100vw" /></div> : null;
}

/** One of our own drawings (service-art.js): a constant string, never input. */
export function ServiceArt({ name, size = 48 }: { name: string; size?: number }) {
  return <span aria-hidden="true" className="inline-grid shrink-0 place-items-center" dangerouslySetInnerHTML={{ __html: serviceArt(name, size) }} />;
}
