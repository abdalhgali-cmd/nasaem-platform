"use client";

import * as React from "react";
import Link from "next/link";
import { adminRequest } from "@/lib/admin-api";
import { btn, cx } from "@/components/admin/operations/ops-ui";

type GroupOption = { id: string; name: string; code: string; mode: "AIR" | "SEA" | null; status: string; departureAt: string | null };
const failure = (error: unknown) => (error instanceof Error ? error.message : "تعذر الحفظ");

/** The group a package request travels with; customers see it once its program is published. */
export function GroupAssign({ requestId, mode, initial, readOnly }: { requestId: string; mode: "AIR" | "SEA"; initial: string | null; readOnly: boolean }) {
  const [groups, setGroups] = React.useState<GroupOption[]>([]);
  const [current, setCurrent] = React.useState(initial);
  const [message, setMessage] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => { adminRequest<{ data: GroupOption[] }>("/umrah-groups").then((p) => setGroups(p.data)).catch((e) => setMessage(failure(e))); }, []);
  const options = groups.filter((g) => g.id === current || (g.status !== "COMPLETED" && (!g.mode || g.mode === mode)));
  const own = groups.find((g) => g.id === current);
  async function choose(next: string | null) {
    setBusy(true);
    setMessage("");
    try {
      if (next) await adminRequest(`/umrah-groups/${next}/requests`, { method: "POST", body: JSON.stringify({ requestId }) });
      else if (current) await adminRequest(`/umrah-groups/${current}/requests/${requestId}`, { method: "DELETE" });
      setCurrent(next);
      setMessage(next ? "أُضيف الطلب إلى الفوج." : "أُزيل الطلب من الفوج.");
    } catch (error) {
      setMessage(failure(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2 text-sm">
      {readOnly ? <p>{own ? own.name : "غير مضاف إلى فوج."}</p> : (
        <select aria-label="فوج الطلب" value={current ?? ""} disabled={busy} onChange={(e) => void choose(e.target.value || null)} className="h-10 w-full max-w-md rounded-lg border border-border bg-background px-2">
          <option value="">بلا فوج</option>
          {options.map((g) => <option key={g.id} value={g.id}>{g.name} — {g.departureAt ? new Date(g.departureAt).toLocaleDateString("en-CA", { timeZone: "Africa/Khartoum" }) : "بلا موعد"}</option>)}
        </select>
      )}
      {current ? <Link href={`/admin/umrah/groups?group=${encodeURIComponent(current)}`} className="font-bold text-primary hover:underline">فتح برنامج الفوج</Link> : null}
      {message ? <p role="status" className="text-xs text-muted-foreground">{message}</p> : null}
    </div>
  );
}

/** A staff note on one traveler's file; never shown to the customer. */
export function TravelerNote({ requestId, travelerId, name, initial }: { requestId: string; travelerId: string; name: string; initial: string }) {
  const [value, setValue] = React.useState(initial);
  const [saved, setSaved] = React.useState(initial);
  const [message, setMessage] = React.useState("");
  async function save() {
    try {
      await adminRequest(`/contact-requests/${requestId}/travelers/${travelerId}/note`, { method: "PATCH", body: JSON.stringify({ note: value }) });
      setSaved(value);
      setMessage("حُفظت الملاحظة.");
    } catch (error) {
      setMessage(failure(error));
    }
  }
  return (
    <div className="mt-2">
      <label className="text-xs font-bold">ملاحظة داخلية عن {name}
        <textarea rows={2} maxLength={1000} value={value} onChange={(e) => setValue(e.target.value)} className="mt-1 block w-full rounded-lg border border-border bg-background p-2 text-sm font-normal" />
      </label>
      {value !== saved ? <button type="button" className={cx(btn.base, btn.secondary, btn.sm, "mt-1")} onClick={() => void save()}>حفظ الملاحظة</button> : null}
      {message ? <span role="status" className="ms-2 text-xs text-muted-foreground">{message}</span> : null}
    </div>
  );
}
