"use client";

import * as React from "react";

export const CURRENCY_CODES = ["SDG", "SAR", "USD", "EGP", "AED", "OMR"] as const;
export type Received = { amount: string; currency: string };

/** What finance read on the bank statement; compared by the server with what was owed. */
export function ReceivedAmountFields({ value, onChange, idPrefix }: { value: Received; onChange: (value: Received) => void; idPrefix: string }) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="flex flex-col gap-1 text-xs font-bold" htmlFor={`${idPrefix}-received`}>
        المبلغ المستلم في كشف البنك
        <input id={`${idPrefix}-received`} data-testid="received-amount" inputMode="decimal" dir="ltr" value={value.amount} onChange={(e) => onChange({ ...value, amount: e.target.value.replace(/[^\d.]/g, "") })}
          className="h-10 w-40 rounded-lg border border-border bg-background px-3 text-sm font-normal" />
      </label>
      <label className="flex flex-col gap-1 text-xs font-bold" htmlFor={`${idPrefix}-currency`}>
        العملة
        <select id={`${idPrefix}-currency`} data-testid="received-currency" value={value.currency} onChange={(e) => onChange({ ...value, currency: e.target.value })} className="h-10 rounded-lg border border-border bg-background px-2 text-sm font-normal">
          {[...new Set([value.currency, ...CURRENCY_CODES])].filter(Boolean).map((code) => <option key={code}>{code}</option>)}
        </select>
      </label>
    </div>
  );
}

export const receivedProblem = (value: Received) => (Number(value.amount) > 0 ? null : "أدخل المبلغ المستلم كما يظهر في كشف البنك.");

// What the server read from the receipt's picture (backend receipt-reading.js).
// A help to the reviewer: it never says the money arrived.
export type ReceiptReading = { status: string; reference?: string | null; amount?: string | null; currency?: string | null; amountCheck?: "MATCH" | "DIFFERENT" | "UNREAD" } | null;

export function ReceiptReadingNote({ reading, reference }: { reading?: ReceiptReading; reference?: string | null }) {
  if (!reading) return null;
  const warn = "text-[var(--nh-warning-ink)]";
  const shown = reading.amount ? <bdi dir="ltr">{Number(reading.amount).toLocaleString("en-US")} {reading.currency ?? ""}</bdi> : null;
  return (
    <p className="mt-1 text-xs text-muted-foreground" data-testid="receipt-reading" data-check={reading.amountCheck ?? reading.status}>
      {reading.status === "PENDING" ? "تُقرأ صورة الإشعار الآن…"
        : reading.status !== "READ" ? "لم تُقرأ صورة الإشعار آليًا؛ راجعها بنفسك."
          : <>
            {reading.amountCheck === "MATCH" ? <>المبلغ في الصورة {shown} يطابق المطلوب.</> : reading.amountCheck === "DIFFERENT" ? <b className={warn}>المبلغ في الصورة {shown} يختلف عن المطلوب.</b> : "لم يظهر المبلغ بوضوح في الصورة."}
            {reading.reference && reference && reading.reference !== reference ? <b className={warn}> الرقم المرجعي في الصورة <bdi dir="ltr">{reading.reference}</bdi> يختلف عن المكتوب.</b> : null}
            {" "}القراءة للمساعدة فقط ولا تثبت وصول المبلغ.
          </>}
    </p>
  );
}
