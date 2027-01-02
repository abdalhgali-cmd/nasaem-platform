"use client";

import * as React from "react";
import { ArrowRight, BookUser, Check, Loader2 } from "lucide-react";
import Link from "next/link";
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
    <header className="grid gap-3">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" data-testid={testId}><span className="rounded-2xl bg-[#eceef4] px-5 py-1 font-bold text-primary dark:bg-section dark:text-navy">{stepCountText(index, steps.length)}</span>{sub ? <span className="font-semibold text-muted-foreground">{sub}</span> : null}</p>
      <h2 ref={heading} tabIndex={-1} className="text-2xl font-extrabold leading-snug text-primary outline-none sm:text-3xl dark:text-navy">{title || steps[index]?.title}</h2>
      {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
    </header>
  );
}

/** The approved cream note: one thing worth preparing now. */
export function StepTip({ children }: { children: React.ReactNode }) {
  return <p className="nx-tip"><span className="nx-tip-icon"><BookUser className="size-7" aria-hidden="true" /></span><b>{children}</b></p>;
}

/** What the step refuses, then the one action and «الخطوة السابقة», always in reach. */
export function StepActions({ onBack, onNext, onLater, nextLabel = "التالي", type = "button", busy = false, disabled = false, problems = [], note, children }: { onBack?: () => void; onNext?: () => void; onLater?: () => void; nextLabel?: React.ReactNode; type?: "button" | "submit"; busy?: boolean; disabled?: boolean; problems?: string[]; note?: React.ReactNode; children?: React.ReactNode }) {
  const box = React.useRef<HTMLUListElement>(null);
  const text = problems.join("|");
  React.useEffect(() => { if (text) box.current?.scrollIntoView({ block: "center" }); }, [text]);
  return (
    <>
      {problems.length ? <ul ref={box} role="alert" data-testid="step-problems" className="grid list-inside list-disc gap-1 rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm font-semibold text-destructive">{problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
      <div className="nx-sticky-actions grid gap-2">
        {children}
        <StepButtons onBack={onBack} onNext={onNext} onLater={onLater} nextLabel={nextLabel} type={type} busy={busy} disabled={disabled} />
        {note ? <p role="status" className="text-xs text-muted-foreground">{note}</p> : null}
      </div>
    </>
  );
}

/** The one action, then «حفظ ومتابعة لاحقًا» (the home page offers the draft again) and the step before. */
export function StepButtons({ onBack, onNext, onLater, nextLabel = "التالي", type = "button", busy = false, disabled = false }: { onBack?: () => void; onNext?: () => void; onLater?: () => void; nextLabel?: React.ReactNode; type?: "button" | "submit"; busy?: boolean; disabled?: boolean }) {
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-1">
      <Button type={type} size="lg" className="col-span-2 min-h-14 min-w-0 whitespace-normal rounded-xl px-4 text-lg font-bold" disabled={disabled || busy} onClick={onNext}>{busy ? <Loader2 className="size-5 animate-spin" aria-hidden="true" /> : <ArrowRight className="size-5" aria-hidden="true" />}{nextLabel}</Button>
      <Button asChild variant="ghost" size="lg" className={`${onBack ? "" : "col-span-2 "}min-h-12 min-w-0 rounded-xl px-2 text-base font-bold text-primary dark:text-navy`}><Link href="/" prefetch={false} onClick={onLater}>حفظ ومتابعة لاحقًا</Link></Button>
      {onBack ? <Button type="button" variant="ghost" size="lg" className="min-h-12 min-w-0 rounded-xl px-2 text-base font-bold text-primary dark:text-navy" disabled={busy} onClick={onBack}>الخطوة السابقة</Button> : null}
    </div>
  );
}
