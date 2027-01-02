import { BellRing, CheckCircle2, Ship } from "lucide-react";

// The booked sailing as it stands now (backend ferries/ferry-booking.js
// ferryView): times move with the sailing, and «booked» is only what the
// carrier has confirmed.
export type FerryTrip = {
  vessel: string | null; operator: string | null; origin: string; destination: string; date: string; arriveBy: string | null; departureTime: string | null; arrivalTime: string | null;
  status: string; statusText: string; notes: string | null; classLabel: string | null; supplierBooked: boolean; supplierReference?: string | null; groupTicket: boolean;
  passengers: { id: string; name: string; category: "adult" | "child" | "infant" | null }[];
  messages: { id: string; title: string; body: string; at: string }[];
};

export function FerryTripCard({ trip }: { trip: FerryTrip }) {
  const stopped = trip.status === "CANCELLED" || trip.status === "POSTPONED";
  return (
    <div className="rounded-lg border border-border bg-background p-3 text-xs" data-testid="ferry-trip" data-status={trip.status}>
      <p className="flex flex-wrap items-center justify-between gap-2 text-sm font-bold"><span className="flex items-center gap-2"><Ship className="size-4 text-primary" />{trip.vessel} — {trip.classLabel}</span>
        <span className={`rounded-full px-2 py-0.5 text-xs ${stopped ? "bg-amber-500/15 text-amber-900 dark:text-amber-200" : "bg-primary/10 text-primary dark:text-secondary"}`}>{trip.statusText}</span></p>
      <p className="mt-2 font-semibold">من {trip.origin} إلى {trip.destination} — <bdi dir="ltr">{trip.date}</bdi></p>
      <p className="mt-1 text-muted-foreground">{[trip.arriveBy && `الحضور ${trip.arriveBy}`, trip.departureTime && `الإبحار ${trip.departureTime}`, trip.arrivalTime && `الوصول ${trip.arrivalTime}`, trip.operator && `شركة ${trip.operator}`].filter(Boolean).join(" · ")}</p>
      {trip.notes ? <p className="mt-1 text-muted-foreground">{trip.notes}</p> : null}
      <p className={`mt-2 flex items-center gap-1 font-semibold ${trip.supplierBooked ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}`}>{trip.supplierBooked ? <><CheckCircle2 className="size-4" />أكدت شركة النقل الحجز</> : "لم يتأكد الحجز لدى شركة النقل بعد."}</p>
      {trip.messages.length ? <ul className="mt-3 grid gap-2">{trip.messages.map((m) => <li key={m.id} className="rounded-lg bg-amber-500/10 p-2"><p className="flex items-center gap-1 font-bold"><BellRing className="size-4" />{m.title}<bdi dir="ltr" className="font-normal text-muted-foreground">{m.at.slice(0, 10)}</bdi></p><p className="mt-1 whitespace-pre-line">{m.body}</p></li>)}</ul> : null}
    </div>
  );
}
