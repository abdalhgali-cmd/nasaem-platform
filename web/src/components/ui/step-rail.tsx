"use client";

import * as React from "react";
import { Check, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { stepCountText } from "@/lib/step-rail";

export type FlowStep = { key: string; title: string };

// The slim line of steps on the right of every form: where you are, what is
// done (press to change it) and what comes next. Later steps are only described.
export function StepRail({ steps, current, done, onGo, disabled = false }: { steps: FlowStep[]; current: string; done?: ReadonlySet<string>; onGo: (key: string) => void; disabled?: boolean }) {
  const at = steps.findIndex((step) => step.key === current);
  return (
    <ol className="nx-rail" aria-label="خطوات الطلب">
      {steps.map((step, index) => {
        const state = step.key === current ? "current" : index < at || done?.has(step.key) ? "done" : "next";
        const said = { current: "الخطوة الحالية", done: "مكتملة، اضغط للتعديل", next: "لاحقًا" }[state];
        const inside = <><span className="nx-dot" aria-hidden="true">{state === "done" ? <Check className="size-3.5" strokeWidth={3} /> : null}</span><span className="nx-rail-name" aria-hidden="true">{step.title}</span></>;
        return (
          <li key={step.key} className="nx-rail-step" data-state={state} data-rail={step.key} aria-current={state === "current" ? "step" : undefined}>
            {state === "done"
              ? <button type="button" className="nx-rail-btn" disabled={disabled} onClick={() => onGo(step.key)} aria-label={`${step.title}، ${said}`}>{inside}</button>
              : <span className="nx-rail-btn">{inside}<span className="sr-only">{step.title}، {said}</span></span>}
          </li>
        );
      })}
    </ol>
  );
}

/** «الخطوة ٢ من ٥» and the page's own question. `focusKey`: the title is read out when it changes. */
export function StepHead({ steps, current, title, sub, hint, focusKey, testId }: { steps: FlowStep[]; current: string; title?: string; sub?: string; hint?: string; focusKey?: string; testId?: string }) {
  const index = Math.max(0, steps.findIndex((step) => step.key === current));
  const heading = React.useRef<HTMLHeadingElement>(null);
  const seen = React.useRef(focusKey);
  React.useEffect(() => {
    if (seen.current === focusKey) return;
    seen.current = focusKey;
    heading.current?.focus({ preventScroll: true });
    const flow = heading.current?.closest(".nx-flow");
    if (flow) window.scrollTo({ top: Math.max(0, flow.getBoundingClientRect().top + window.scrollY - 104), behavior: "instant" });
  }, [focusKey]);
  return (
    <header className="grid gap-1">
      <p className="text-xs font-bold text-[#8a6420] dark:text-accent" data-testid={testId}>{stepCountText(index, steps.length)}{sub ? <span className="font-semibold text-muted-foreground"> · {sub}</span> : null}</p>
      <h2 ref={heading} tabIndex={-1} className="text-xl font-extrabold leading-snug text-navy outline-none sm:text-2xl">{title || steps[index]?.title}</h2>
      {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
    </header>
  );
}

/** What the step refuses, then «رجوع» and the one action, always in reach. */
export function StepActions({ onBack, onNext, nextLabel = "التالي", type = "button", busy = false, disabled = false, problems = [], note, children }: { onBack?: () => void; onNext?: () => void; nextLabel?: React.ReactNode; type?: "button" | "submit"; busy?: boolean; disabled?: boolean; problems?: string[]; note?: React.ReactNode; children?: React.ReactNode }) {
  const box = React.useRef<HTMLUListElement>(null);
  const text = problems.join("|");
  React.useEffect(() => { if (text) box.current?.scrollIntoView({ block: "center" }); }, [text]);
  return (
    <>
      {problems.length ? <ul ref={box} role="alert" data-testid="step-problems" className="grid list-inside list-disc gap-1 rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm font-semibold text-destructive">{problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
      <div className="nx-sticky-actions grid gap-2">
        {children}
        <div className="flex gap-3">
          {onBack ? <Button type="button" variant="outline" size="lg" className="rounded-xl px-6" disabled={busy} onClick={onBack}>رجوع</Button> : null}
          <Button type={type} size="lg" className="min-w-0 flex-1 whitespace-normal rounded-xl px-4 text-base" disabled={disabled || busy} onClick={onNext}>{busy ? <Loader2 className="size-5 animate-spin" aria-hidden="true" /> : null}{nextLabel}</Button>
        </div>
        {note ? <p role="status" className="text-xs text-muted-foreground">{note}</p> : null}
      </div>
    </>
  );
}
