"use client";

// Exchange rates and dated service prices. Setting a price starts a new one
// and closes the old one; paid orders keep what they were paid at. Codes come
// from the server, with no amount until finance enters one.

import * as React from "react";
import { Banknote, Coins, Loader2 } from "lucide-react";
import { adminRequest } from "@/lib/admin-api";
import { btn, Card, cx, Notice } from "@/components/admin/operations/ops-ui";
import { CURRENCY_CODES } from "@/components/admin/received-amount";

type Price = { id: string; variant: string; kind: "PRICE" | "PROMO"; amount: string; currency: string; minAge: number | null; maxAge: number | null; validFrom: string; validTo: string | null; inForce: boolean; supplierCost?: string | null; supplierCurrency?: string | null; terms: Record<string, unknown> | null };
type Code = { code: string; label: string; unit: "PER_TRAVELER" | "PER_REQUEST"; variants: Record<string, string> | null; byAge: boolean; hasTerms: boolean; termFields?: { key: string; label: string }[]; defaultCurrency?: string; note?: string; fallback?: { amount: string; currency: string }; prices: Price[]; ageGaps: [number, number | null][] };
type Rates = Record<string, { rate: number | null; active: boolean; updatedAt: string | null }>;

const NAMES: Record<string, string> = { USD: "الدولار الأمريكي", SAR: "الريال السعودي", EGP: "الجنيه المصري", AED: "الدرهم الإماراتي", OMR: "الريال العماني", QAR: "الريال القطري" };
const field = "h-10 rounded-lg border border-border bg-background px-3 text-sm";
const day = (value: string | null) => (value ? value.slice(0, 10) : null);
const failure = (error: unknown) => (error instanceof Error ? error.message : "تعذر إتمام العملية");

export function ServicePricesManager() {
  const [notice, setNotice] = React.useState<{ tone: "error" | "success"; text: string } | null>(null);
  const [codes, setCodes] = React.useState<Code[] | null>(null);
  const load = React.useCallback(() => adminRequest<{ data: Code[] }>("/service-prices").then((p) => setCodes(p.data)).catch((e) => setNotice({ tone: "error", text: failure(e) })), []);
  React.useEffect(() => { void load(); }, [load]);
  const done = (text: string) => { setNotice({ tone: "success", text }); void load(); };
  const fail = (error: unknown) => setNotice({ tone: "error", text: failure(error) });
  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-7 sm:px-6 lg:px-10">
      {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
      <ExchangeRates done={done} fail={fail} />
      {codes === null ? <Loader2 className="size-5 animate-spin" aria-label="جارٍ التحميل" /> : codes.length === 0 ? <p className="text-sm text-muted-foreground">لا توجد بنود أسعار بعد.</p> : codes.map((code) => <PriceCode key={code.code} code={code} done={done} fail={fail} />)}
    </div>
  );
}

function ExchangeRates({ done, fail }: { done: (text: string) => void; fail: (error: unknown) => void }) {
  const [rates, setRates] = React.useState<Rates | null>(null);
  const load = React.useCallback(() => adminRequest<{ data: Rates }>("/flights/admin/rates/status").then((p) => setRates(p.data)).catch(() => setRates(null)), []);
  React.useEffect(() => { void load(); }, [load]);
  if (!rates) return null;
  async function save(code: string, raw: string) {
    try {
      await adminRequest("/flights/admin/rates", { method: "PATCH", body: JSON.stringify({ [code]: raw.trim() === "" ? null : Number(raw) }) });
      await load();
      done(raw.trim() === "" ? `أُوقف سعر صرف ${NAMES[code] ?? code}.` : `حُفظ سعر صرف ${NAMES[code] ?? code}.`);
    } catch (error) {
      fail(error);
    }
  }
  return (
    <Card title="أسعار الصرف مقابل الجنيه السوداني" icon={<Coins className="size-4" aria-hidden="true" />}>
      <div className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3" data-testid="exchange-rates">
        {Object.entries(rates).map(([code, value]) => (
          <form key={`${code}-${value.rate}`} className="rounded-xl border border-border p-3" onSubmit={(e) => { e.preventDefault(); void save(code, String(new FormData(e.currentTarget).get("rate") || "")); }}>
            <label className="text-sm font-bold">{NAMES[code] ?? code} <bdi className="text-muted-foreground">{code}</bdi>
              <input name="rate" inputMode="decimal" dir="ltr" defaultValue={value.rate ?? ""} placeholder="غير محدد" className={cx(field, "mt-1 block w-full")} />
            </label>
            <div className="mt-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>{value.active ? `آخر تحديث ${day(value.updatedAt) ?? "—"}` : "الدفع بمقابلها بالجنيه متوقف"}</span>
              <button type="submit" className={cx(btn.base, btn.secondary, btn.sm)}>حفظ</button>
            </div>
          </form>
        ))}
        <p className="text-xs text-muted-foreground sm:col-span-2 lg:col-span-3">إذا تغيّر السعر قبل الدفع يُطلب من العميل تأكيد المبلغ الجديد. من أرسل إشعار تحويل يبقى مبلغه كما هو.</p>
      </div>
    </Card>
  );
}

function PriceCode({ code, done, fail }: { code: Code; done: (text: string) => void; fail: (error: unknown) => void }) {
  const [promo, setPromo] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const showsCost = code.prices.some((p) => p.supplierCost !== undefined) || code.prices.length === 0;
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = event.currentTarget;
    const form = new FormData(target);
    const text = (key: string) => String(form.get(key) || "").trim() || undefined;
    const number = (key: string) => (text(key) === undefined ? undefined : Number(text(key)));
    const terms = Object.fromEntries((code.termFields ?? []).map(({ key }) => [key, number(`term-${key}`)]).filter(([, v]) => v !== undefined));
    setBusy(true);
    try {
      await adminRequest("/service-prices", { method: "POST", body: JSON.stringify({
        code: code.code, variant: text("variant"), kind: promo ? "PROMO" : "PRICE", amount: text("amount"), currency: text("currency"),
        minAge: number("minAge"), maxAge: number("maxAge"), supplierCost: text("supplierCost"), ...(code.hasTerms ? { terms } : {}), validFrom: text("validFrom"), validTo: text("validTo"),
      }) });
      target.reset();
      setPromo(false);
      done(`حُفظ سعر «${code.label}». الطلبات المدفوعة لا تتغيّر.`);
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }
  async function end(price: Price) {
    try {
      await adminRequest(`/service-prices/${price.id}/end`, { method: "POST", body: "{}" });
      done("أُنهي السعر.");
    } catch (error) {
      fail(error);
    }
  }
  return (
    <Card title={code.label} icon={<Banknote className="size-4" aria-hidden="true" />} aside={<span className="text-xs text-muted-foreground">{code.unit === "PER_TRAVELER" ? "لكل مسافر" : "للطلب"}</span>}>
      <div className="p-5" data-testid={`price-${code.code}`}>
        {code.note ? <p className="mb-3 text-sm text-muted-foreground">{code.note}</p> : null}
        {code.prices.length === 0 && code.fallback ? <p className="text-sm" data-testid="price-fallback">السعر المعتمد حاليًا: <bdi className="font-bold">{Number(code.fallback.amount).toLocaleString("en-US")} {code.fallback.currency}</bdi>. أدخل سعرًا جديدًا لتغييره.</p> : code.prices.length === 0 ? <p className="text-sm font-bold text-[var(--nh-warning-ink)]">لا سعر محدد. الخدمة تعمل «السعر بعد المراجعة».</p> : (
          <ul className="divide-y divide-border text-sm">
            {code.prices.map((price) => (
              <li key={price.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  {price.kind === "PROMO" ? <b className="text-[var(--nh-gold-700)]">عرض · </b> : null}
                  {code.variants?.[price.variant] ? `${code.variants[price.variant]} · ` : ""}
                  {code.byAge ? `من ${price.minAge ?? 0} ${price.maxAge === null ? "فأكثر" : `إلى ${price.maxAge}`} سنة · ` : ""}
                  <bdi className="font-bold">{Number(price.amount).toLocaleString("en-US")} {price.currency}</bdi>
                  {(code.termFields ?? []).map(({ key, label }) => (price.terms?.[key] !== undefined ? ` · ${label}: ${String(price.terms[key])}` : ""))}
                  {price.supplierCost ? <span className="text-muted-foreground"> · التكلفة <bdi>{Number(price.supplierCost).toLocaleString("en-US")} {price.supplierCurrency}</bdi></span> : null}
                  {!price.inForce ? ` · يبدأ ${day(price.validFrom)}` : ""}{price.validTo ? ` · ينتهي ${day(price.validTo)}` : ""}
                </span>
                <button type="button" className={cx(btn.base, btn.ghost, btn.sm)} onClick={() => void end(price)}>إنهاء</button>
              </li>
            ))}
          </ul>
        )}
        {code.ageGaps.length && code.prices.length ? <p className="mt-2 text-sm font-bold text-[var(--nh-warning-ink)]">أعمار بلا سعر: {code.ageGaps.map(([from, to]) => (to === null ? `${from} فأكثر` : `${from}–${to}`)).join("، ")}. طلباتها «السعر بعد المراجعة».</p> : null}
        <form onSubmit={save} className="mt-4 flex flex-wrap items-end gap-3 text-xs font-bold">
          {code.variants ? <label>النوع<select name="variant" required className={cx(field, "mt-1 block")}>{Object.entries(code.variants).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label> : null}
          {code.byAge ? <><label>من عمر<input name="minAge" type="number" min={0} max={120} required className={cx(field, "mt-1 block w-24")} /></label><label>إلى عمر<input name="maxAge" type="number" min={0} max={120} placeholder="فأكثر" className={cx(field, "mt-1 block w-24")} /></label></> : null}
          <label>السعر<input name="amount" required inputMode="decimal" dir="ltr" pattern="\d+(\.\d{1,2})?" className={cx(field, "mt-1 block w-32")} /></label>
          <label>العملة<select name="currency" defaultValue={code.defaultCurrency ?? "USD"} className={cx(field, "mt-1 block")}>{CURRENCY_CODES.map((c) => <option key={c}>{c}</option>)}</select></label>
          {(code.termFields ?? []).map(({ key, label }) => <label key={key}>{label}<input name={`term-${key}`} type="number" min={1} required className={cx(field, "mt-1 block w-28")} /></label>)}
          {showsCost ? <label>تكلفة المورد (داخلي)<input name="supplierCost" inputMode="decimal" dir="ltr" pattern="\d+(\.\d{1,2})?" className={cx(field, "mt-1 block w-32")} /></label> : null}
          <label>يبدأ (اختياري)<input name="validFrom" type="date" className={cx(field, "mt-1 block")} /></label>
          <label className="flex h-10 items-center gap-2"><input type="checkbox" checked={promo} onChange={(e) => setPromo(e.target.checked)} />عرض مؤقت</label>
          <label>ينتهي{promo ? "" : " (اختياري)"}<input name="validTo" type="date" required={promo} className={cx(field, "mt-1 block")} /></label>
          <button type="submit" disabled={busy} className={cx(btn.base, btn.primary, btn.md)}>حفظ السعر</button>
        </form>
      </div>
    </Card>
  );
}
