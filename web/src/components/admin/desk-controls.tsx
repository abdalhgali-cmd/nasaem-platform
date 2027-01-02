"use client";

import { Search, X } from "lucide-react";

export function deskText(value: string) {
  return value.toLowerCase().replace(/[أإآ]/g, "ا").replace(/[ً-ْـ]/g, "")
    .replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) % 16))
    .replace(/\s+/g, " ").trim();
}

export function deskMatches(value: string, fields: (string | null | undefined)[]) {
  const term = deskText(value);
  if (!term) return true;
  const digits = /^[+() 0-9-]+$/.test(term) ? term.replace(/[^0-9]/g, "") : "";
  return fields.some(field => {
    if (!field) return false;
    const text = deskText(field);
    return text.includes(term) || (digits && text.replace(/[+() -]/g, "").includes(digits));
  });
}

export function DeskSearch({ label, value, change }: {
  label: string; value: string; change: (next: string) => void;
}) {
  return <div className="relative min-w-0 flex-1">
    <Search aria-hidden="true" className="absolute start-3 top-3.5 size-4 text-muted-foreground" />
    <input aria-label={label} placeholder={label} value={value} onChange={event => change(event.target.value)}
      className="h-11 w-full rounded-xl border border-border bg-background ps-10 pe-11 text-sm" />
    {value && <button type="button" aria-label="مسح البحث" onClick={() => change("")}
      className="absolute end-0 top-0 grid size-11 place-items-center rounded-xl hover:bg-muted"><X className="size-4" /></button>}
  </div>;
}

type Choice = { key: string; label: string; count?: number };
export function DeskChoices({ label, options, value, change }: {
  label: string; options: Choice[]; value: string; change: (next: string) => void;
}) {
  return <div role="group" aria-label={label} className="flex flex-wrap gap-2">
    {options.map(option => <button type="button" key={option.key} aria-pressed={value === option.key}
      className="nh-choice inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-bold hover:border-primary"
      onClick={() => change(option.key)}>
      {option.label}
      {option.count !== undefined && <span className="rounded-lg bg-muted px-2 py-0.5 text-xs tabular-nums text-foreground">{option.count}</span>}
    </button>)}
  </div>;
}
