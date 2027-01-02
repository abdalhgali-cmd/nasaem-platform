import Image from "next/image";
import Link from "next/link";
import { cn } from "@/lib/utils";

const LOGO_CLASS =
  "h-13 max-h-[60px] w-auto shrink-0 rounded-lg dark:bg-white dark:p-1 sm:h-14";

const LOGO_ALT = "نسائم الحرمين للسفر والسياحة";

export function Logo({
  className,
  urls,
}: {
  className?: string;
  /** Staff-uploaded replacements from the back-office (see
   * src/lib/site-assets.ts); falls back to the bundled defaults below when
   * not set. Served from the backend, so plain <img> — next/image's
   * optimizer only handles local files or hosts listed in remotePatterns. */
  urls?: { light?: string; dark?: string };
}) {
  return (
    <Link
      href="/"
      className={cn(
        "group flex items-center rounded-full outline-none",
        className
      )}
      aria-label={`${LOGO_ALT} — الصفحة الرئيسية`}
    >
      {/* The agency's own file, never recoloured: on the dark theme it sits
          on white instead. */}
      {urls?.light ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={urls.light} alt={LOGO_ALT} className={cn(LOGO_CLASS, urls.dark && "dark:hidden")} />
      ) : (
        <Image src="/brand/logo.png" alt={LOGO_ALT} width={1200} height={439} sizes="200px" priority className={cn(LOGO_CLASS, urls?.dark && "dark:hidden")} />
      )}
      {urls?.dark ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={urls.dark} alt={LOGO_ALT} className={cn(LOGO_CLASS, "hidden dark:block")} />
      ) : null}
    </Link>
  );
}
