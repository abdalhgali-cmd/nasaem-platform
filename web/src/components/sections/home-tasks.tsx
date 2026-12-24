"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { customerApi } from "@/lib/customer-api";
import { readCustomerToken } from "@/lib/customer-session";
import { formatRequestUpdatedAt, requestTurn } from "@/lib/request-list-view";
import { listTypedDrafts, type TypedDraftInfo } from "@/lib/typed-draft";

type Row = { id: string; visaType?: { name: string } | null; serviceRef?: { name: string } | null; service?: string | { name?: string } | null; latestUpdateAt?: string; updatedAt?: string; createdAt?: string };
const nameOf = (request: Row) => request.visaType?.name || request.serviceRef?.name || (typeof request.service === "string" ? request.service : request.service?.name) || "طلبك";
const ORDER = { action: 0, ready: 1, waiting: 2, done: 3 } as Record<string, number>;

// What waits for a returning customer, above everything promotional and only
// when it is true: an unfinished request in this browser, or an open request
// of the signed-in account with whose turn it is.
export function HomeTasks() {
  const [drafts, setDrafts] = React.useState<TypedDraftInfo[]>([]);
  const [requests, setRequests] = React.useState<Row[]>([]);
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser storage is read once on mount.
    setDrafts(listTypedDrafts().slice(0, 2));
    if (!readCustomerToken()) return;
    let active = true;
    customerApi<Row[]>("/customer/requests?limit=20").then((rows) => { if (active && Array.isArray(rows)) setRequests(rows); }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  const open = requests.map((request) => ({ request, turn: requestTurn(request) })).filter(({ turn }) => turn.kind !== "done").sort((a, b) => ORDER[a.turn.kind] - ORDER[b.turn.kind]).slice(0, 2);
  if (!open.length && !drafts.length) return null;
  const card = "flex items-center gap-3 rounded-2xl bg-card p-4 transition hover:shadow-md";
  return (
    <div className="grid gap-3" data-testid="home-tasks">
      {open.map(({ request, turn }) => (
        <Link key={request.id} href="/account" className={`${card} ${turn.kind === "action" ? "border-2 border-accent" : "border border-border"}`} data-kind={turn.kind}>
          <span className="grid flex-1"><span className="text-xs font-bold text-[#8a6420] dark:text-accent">{turn.kind === "action" ? `مطلوب منك — ${nameOf(request)}` : nameOf(request)}</span><b className="text-navy">{turn.title}</b>
            {turn.kind === "waiting" ? <span className="text-xs text-muted-foreground">{[turn.detail, formatRequestUpdatedAt(request.latestUpdateAt || request.updatedAt || request.createdAt)].filter(Boolean).join(" · آخر تحديث ")}</span> : null}</span>
          <ArrowLeft className="size-5 shrink-0 text-primary dark:text-secondary" aria-hidden="true" />
        </Link>
      ))}
      {drafts.map((draft) => (
        <Link key={draft.key} href={draft.href} className={`${card} border-2 border-dashed border-[#9db2c8]`} data-kind="draft">
          <span className="grid flex-1"><span className="text-xs font-bold text-primary dark:text-secondary">لم يُرسل بعد</span><b className="text-navy">أكمل طلب {draft.name}</b>{draft.stepTitle ? <span className="text-xs text-muted-foreground">بقيت: {draft.stepTitle}</span> : null}</span>
          <ArrowLeft className="size-5 shrink-0 text-primary dark:text-secondary" aria-hidden="true" />
        </Link>
      ))}
    </div>
  );
}
