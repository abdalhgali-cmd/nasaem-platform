"use client";

import * as React from "react";
import { FileText, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { API_URL } from "@/lib/api-url";
import { customerAuthHeaders } from "@/lib/customer-api";

// The official invoice (PDF) of a confirmed payment, for every service: the
// signed-in account sends its bearer token, phone tracking its own cookie.
export function OfficialInvoiceButton({ requestId, invoice, channel }: { requestId: string; invoice?: { number: string; ready: boolean } | null; channel: "tracking" | "account" }) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  if (!invoice) return null;

  async function download() {
    setBusy(true);
    setError("");
    try {
      const base = channel === "account" ? "customer" : "tracking";
      const response = await fetch(`${API_URL}/${base}/requests/${encodeURIComponent(requestId)}/payment-receipt/file`, { credentials: "include", headers: channel === "account" ? customerAuthHeaders() : {} });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.message);
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `${invoice?.number}.pdf`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (failure) {
      setError((failure instanceof Error && failure.message) || "تعذّر تنزيل الفاتورة. أعد المحاولة بعد قليل.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3" data-testid="official-invoice">
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void download()}>
        {busy ? <Loader2 className="size-4 animate-spin" /> : <FileText className="size-4" />}
        تنزيل الفاتورة <bdi dir="ltr">{invoice.number}</bdi>
      </Button>
      {error ? <p className="mt-1 text-xs text-red-600 dark:text-red-400" role="alert">{error}</p> : null}
    </div>
  );
}
