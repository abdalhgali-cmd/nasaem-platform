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
