"use client";

// «تسريع الطلب»: free, once per stage, no promised time (backend
// request-expedite). Not the paid Egypt emergency nor the Uganda express.
import * as React from "react";
import { Loader2, Rocket } from "lucide-react";
import { Button } from "@/components/ui/button";
import { API_URL } from "@/lib/api-url";
import { customerAuthHeaders } from "@/lib/customer-api";
import { customerErrorMessage } from "@/lib/network-error";

export type Expedite = { available: boolean; requestedAt: string | null; handledAt: string | null; text: string | null; note: string };

export function ExpediteRequest({ requestId, expedite, channel, onActionComplete }: { requestId: string; expedite?: Expedite | null; channel: "tracking" | "account"; onActionComplete: () => Promise<void> | void }) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  if (!expedite || (!expedite.available && !expedite.requestedAt)) return null;
  async function ask() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`${API_URL}/${channel === "tracking" ? "tracking" : "customer"}/requests/${encodeURIComponent(requestId)}/expedite`, { method: "POST", credentials: "include", headers: channel === "account" ? customerAuthHeaders({ "Content-Type": "application/json" }) : { "Content-Type": "application/json" }, body: "{}" });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.message || "تعذر إرسال الطلب");
      await onActionComplete();
    } catch (err) {
      setError(customerErrorMessage(err, "تعذر إرسال طلب التسريع"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mt-3 rounded-xl border border-border bg-muted/40 p-3 text-xs" data-testid={`expedite-${requestId}`}>
      {expedite.requestedAt ? <p role="status" className="flex items-center gap-2 font-bold"><Rocket className="size-4 text-primary" />{expedite.text}</p>
        : <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void ask()}>{busy ? <Loader2 className="size-4 animate-spin" /> : <Rocket className="size-4" />}تسريع الطلب (مجانًا)</Button>}
      <p className="mt-2 text-muted-foreground">{expedite.note}</p>
      {error ? <p role="alert" className="mt-1 text-red-600 dark:text-red-400">{error}</p> : null}
    </div>
  );
}
