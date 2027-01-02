import Link from "next/link";
import { ArrowLeft, Plane, Ship } from "lucide-react";
import { Container } from "@/components/container";
import { getPublicCatalog } from "@/lib/services";
import { withPublished } from "@/lib/service-finder";

export default async function TicketsPage({ searchParams }: { searchParams: Promise<{ modes?: string | string[] }> }) {
  const params = await searchParams;
  const modes = typeof params.modes === "string" ? params.modes.split(",") : null;
  const services = withPublished(await getPublicCatalog());
  const choices = [
    { mode: "AIR", key: "flight", label: "طيران", href: "/flights", Icon: Plane },
    { mode: "SEA", key: "ferry", label: "بحر", href: "/ferries", Icon: Ship },
  ].filter((choice) => !modes || modes.includes(choice.mode));
  return <section className="py-10"><Container className="max-w-2xl">
    <h1 className="mb-6 text-3xl font-extrabold text-navy">حجز تذكرة</h1>
    <h2 className="mb-4 text-xl font-bold">اختر وسيلة السفر</h2>
    <div className="grid gap-3">{choices.length ? null : <p>لا توجد وسيلة سفر متاحة الآن.</p>}{choices.map(({ key, label, href, Icon }) => {
      const available = services.some((service) => service.key === key && service.item);
      const content = <><Icon className="size-8 shrink-0" aria-hidden="true" /><span className="flex-1"><b className="block text-lg">{label}</b><span className="text-sm text-muted-foreground">{available ? "متابعة الحجز" : "غير متاحة الآن"}</span></span><ArrowLeft className="size-5" aria-hidden="true" /></>;
      const cls = "flex min-h-20 items-center gap-4 rounded-2xl border border-border bg-card p-4 text-navy";
      return available ? <Link className={cls} key={key} href={href}>{content}</Link> : <div className={cls} key={key} aria-disabled="true">{content}</div>;
    })}</div>
  </Container></section>;
}
