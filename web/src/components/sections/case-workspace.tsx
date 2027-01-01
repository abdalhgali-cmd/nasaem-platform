"use client";
/* eslint-disable react-hooks/set-state-in-effect -- NotesTab's initial data loading synchronizes with the API (same pattern as activity-log-manager.tsx). */

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  FileText,
  Loader2,
  ArrowRight,
  Maximize2,
  Minimize2,
  RefreshCw,
  Search,
  Send,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ShiftHandoff } from "@/components/admin/shift-handoff";
import { API_URL } from "@/lib/api-url";
import { CaseWorkflowPanel, PAYMENT_LABEL } from "@/components/sections/case-workflow-panel";
import { EgyptCasePanel } from "@/components/admin/egypt/egypt-case-panel";
import { FlightCase } from "@/components/admin/operations/flight-case";
import { TicketCasesPanel } from "@/components/admin/operations/ticket-cases-panel";
import { ApplicationCasePanel } from "@/components/admin/operations/application-case-panel";
import { SavedFilters, readFiltersFromUrl, useSearchKey, writeUrl } from "@/components/admin/saved-filters";
import { RequestConversations } from "@/components/admin/support-inbox";
import { UmrahCasePanel, type UmrahCase } from "@/components/admin/umrah/umrah-case-panel";

// Smart Case Operations — Release C (employee case workspace), with the
// Release E queues/tasks/SLA, Release F provider section and Release G
// warnings rendered in the same place. One screen per case, because an
// employee working a case should not have to reconstruct its state from
// four separate admin pages.
//
// Every number shown here comes from the same server-side readiness engine
// the customer portal and the queue summary use, so staff and customer can
// never be looking at different truths.

type QueueKey =
  | "MISSING_DOCUMENTS"
  | "NEEDS_REVIEW"
  | "WAITING_CUSTOMER"
  | "WAITING_PAYMENT"
  | "READY_FOR_PROCESSING"
  | "WAITING_PROVIDER"
  | "AWAITING_EXECUTION"
  | "IN_EXECUTION"
  | "RESULTS_READY"
  | "COMPLETED";

const QUEUE_LABEL: Record<QueueKey, string> = {
  MISSING_DOCUMENTS: "ناقصة المستندات",
  NEEDS_REVIEW: "بحاجة لمراجعة",
  WAITING_CUSTOMER: "بانتظار العميل",
  WAITING_PAYMENT: "بانتظار الدفع",
  READY_FOR_PROCESSING: "جاهزة للتسعير/المعالجة",
  WAITING_PROVIDER: "لدى الجهة",
  AWAITING_EXECUTION: "مدفوعة، بانتظار التنفيذ",
  IN_EXECUTION: "قيد التنفيذ",
  RESULTS_READY: "الملفات النهائية منشورة",
  COMPLETED: "مكتملة",
};

const QUEUE_ORDER: QueueKey[] = [
  "NEEDS_REVIEW",
  "MISSING_DOCUMENTS",
  "WAITING_CUSTOMER",
  "WAITING_PAYMENT",
  "READY_FOR_PROCESSING",
  "WAITING_PROVIDER",
  "AWAITING_EXECUTION",
  "IN_EXECUTION",
  "RESULTS_READY",
];

const SLA_LABEL: Record<string, string> = {
  ON_TIME: "ضمن الموعد",
  DUE_TODAY: "تستحق اليوم",
  OVERDUE: "متأخرة",
};

const SLA_CLASS: Record<string, string> = {
  ON_TIME: "bg-emerald-500/10 text-emerald-700",
  DUE_TODAY: "bg-amber-500/10 text-amber-700",
  OVERDUE: "bg-red-500/10 text-red-700",
};

// What each queue asks of the employee now, and where in the case it is done.
const CASE_TABS = ["overview", "egypt", "umrah", "application", "tickets", "flight", "workflow", "money", "travelers", "documents", "tasks", "provider", "chat", "notes", "activity"] as const;
type CaseTab = (typeof CASE_TABS)[number];
const QUEUE_STEP: Record<QueueKey, { text: string; tab: CaseTab }> = {
  NEEDS_REVIEW: { text: "راجع المستندات المرفوعة", tab: "documents" },
  MISSING_DOCUMENTS: { text: "اطلب المستندات الناقصة من العميل", tab: "documents" },
  WAITING_CUSTOMER: { text: "بانتظار رد العميل. لا إجراء عليك الآن", tab: "overview" },
  WAITING_PAYMENT: { text: "بانتظار تحويل العميل أو مراجعة إيصاله", tab: "money" },
  READY_FOR_PROCESSING: { text: "حدّد السعر أو ابدأ المعالجة", tab: "money" },
  WAITING_PROVIDER: { text: "تابع الجهة المنفّذة", tab: "provider" },
  AWAITING_EXECUTION: { text: "ابدأ التنفيذ: السداد مؤكد", tab: "workflow" },
  IN_EXECUTION: { text: "ارفع الملفات النهائية فور صدورها", tab: "workflow" },
  RESULTS_READY: { text: "تأكد من اكتمال الملفات ثم أغلق الطلب", tab: "workflow" },
  COMPLETED: { text: "الطلب مكتمل", tab: "activity" },
};
const FILTERS = { queue: "ALL", owner: "ALL", service: "ALL", payment: "ALL", from: "", to: "", search: "" };

const DOCUMENT_STATUS_LABEL: Record<string, string> = {
  PENDING: "قيد المراجعة",
  ACCEPTED: "مقبول",
  REJECTED: "مرفوض",
};

type Readiness = {
  documentsComplete: boolean;
  answersComplete: boolean;
  paymentReady: boolean;
  documentsUnderReview: boolean;
  awaitingProvider: boolean;
  overall: string;
  queue: QueueKey;
  sla: string | null;
};

type Traveler = {
  id: string;
  fullName: string | null;
  passportNo: string | null;
  nationality: string | null;
  isPrimary: boolean;
};

type CaseDocument = {
  id: string;
  label: string;
  status: string;
  reviewNote: string | null;
  travelerId: string | null;
  requirementId: string | null;
  supersededAt: string | null;
  classification?: string;
  createdAt: string;
};

type CaseTask = {
  id: string;
  type: string;
  title: string;
  status: string;
  dueAt: string | null;
};

type ProviderSubmission = {
  id: string;
  status: string;
  channel: string;
  submittedAt: string | null;
  externalReference: string | null;
  failureReason?: string | null;
  supplier?: { name: string } | null;
};

type AvailableProvider = {
  id: string;
  name: string;
  type: string;
  submissionChannel: "EMAIL" | "MANUAL_PORTAL" | "API" | "OFFLINE";
  expectedProcessingDays: number | null;
};

type ProviderPackageDocument = {
  id: string;
  label: string;
  fileName: string;
  status: string;
  eligibleByDefault: boolean;
  excludedReason: string | null;
};

type CaseRow = {
  id: string;
  name: string;
  phone: string;
  message: string;
  status: string;
  paymentStatus: string;
  executionStartedAt?: string | null;
  createdAt: string;
  dueAt: string | null;
  serviceRef: { name: string } | null;
  visaType: { name: string; country: string } | null;
  assignedUser: { id: string; fullName: string } | null;
  expedites?: { id: string; stage: string; status: string; note: string | null; requestedAt: string; handledNote: string | null }[];
  travelers: Traveler[];
  documents: CaseDocument[];
  tasks: CaseTask[];
  providerSubmissions: ProviderSubmission[];
  readiness: Readiness;
  progress?: { serviceKind?: string; serviceKindLabel?: string; pricingMode?: string } | null;
  /** Umrah only (backend umrah-staff-queue.js): the next staff step; lower rank = sooner. */
  umrahQueue?: { nextAction: string; rank: number; preferredTravelDate?: string | null } | null;
  intakeData?: {
    application?: { kind: string } | null;
    umrahContacts?: { guarantorPhone?: string; guarantorPhoneMissing?: boolean; extraContact?: { name?: string; phone?: string } } | null;
    /** Umrah: the customer's preferred travel date (provisional, not a booking). */
    umrahTravel?: { preferredDate?: string; preferredDateMissing?: boolean } | null;
  } | null;
};

// What a request is for (backend deriveServiceKind) — the Umrah and Egypt
// security-approval queues are the ones staff asked to see on their own.
const SERVICE_KIND_FILTER_OPTIONS: { value: string; label: string }[] = [
  { value: "ALL", label: "كل الخدمات" },
  { value: "UMRAH", label: "العمرة" },
  { value: "EGYPT_CLEARANCE", label: "الموافقة الأمنية لمصر" },
];
const SERVICE_KIND_CHIP: Record<string, string> = {
  UMRAH: "العمرة",
  EGYPT_CLEARANCE: "موافقة أمنية لمصر",
};
const PAYMENT_CHIP_CLASS: Record<string, string> = {
  AWAITING_TRANSFER: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  UNDER_REVIEW: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300",
  CONFIRMED: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
};

type Warning = {
  contactRequestId?: string;
  code: string;
  message: string;
  documentId?: string | null;
  entered?: string;
  extracted?: string;
};

type StaffUser = { id: string; fullName: string; role: string };

type TimelineEntry = {
  id: string;
  action: string;
  createdAt: string;
  user: { id: string; fullName: string } | null;
};

// The audit trail records machine actions; staff read Arabic. An action
// with no entry here falls back to its raw name rather than being hidden —
// a timeline that silently drops events it doesn't recognise is worse than
// one that occasionally shows a code.
const ACTION_LABEL: Record<string, string> = {
  CONTACT_REQUEST_RECEIVED: "استلام الطلب",
  CONTACT_REQUEST_STATUS_CHANGED: "تغيير حالة الطلب",
  CONTACT_REQUEST_ASSIGNED: "إسناد الطلب لموظف",
  CONTACT_REQUEST_UNASSIGNED: "إلغاء إسناد الطلب",
  CONTACT_REQUEST_DOCUMENT_UPLOADED: "رفع مستند",
  CONTACT_REQUEST_DOCUMENT_REVIEWED: "مراجعة مستند",
  CONTACT_REQUEST_INVOICE_SET: "تحديد السعر",
  CONTACT_REQUEST_INVOICE_APPROVED: "موافقة العميل على السعر",
  CONTACT_REQUEST_INVOICE_REJECTED: "رفض العميل للسعر",
  CONTACT_REQUEST_OFFER_ADDED: "إضافة عرض",
  CONTACT_REQUEST_OFFER_SELECTED: "اختيار العميل لعرض",
  CONTACT_REQUEST_TRANSFER_MARKED_SENT: "إعلان العميل عن التحويل",
  CONTACT_REQUEST_PAYMENT_RECEIPT_UPLOADED: "رفع إشعار الدفع",
  CONTACT_REQUEST_PAYMENT_CONFIRMED: "تأكيد الدفع",
  CONTACT_REQUEST_PAYMENT_REJECTED: "رفض إيصال الدفع",
  CONTACT_REQUEST_EXECUTION_STARTED: "بدء التنفيذ",
  CONTACT_REQUEST_AUTO_COMPLETED: "إغلاق تلقائي بعد التسليم",
  TASK_CREATED: "إنشاء مهمة",
  TASK_COMPLETED: "إنهاء مهمة",
  PROVIDER_SUBMISSION_CREATED: "تجهيز إرسال للجهة",
  PROVIDER_SUBMITTED: "إرسال الحالة للجهة",
  CASE_NOTE_ADDED: "إضافة ملاحظة داخلية",
};

type CaseNoteEntry = {
  id: string;
  body: string;
  createdAt: string;
  author: { id: string; fullName: string } | null;
};

function formatDate(value: string | null) {
  if (!value) return "—";
  return new Date(value).toLocaleString("ar-SD", { dateStyle: "short", timeStyle: "short", calendar: "gregory" });
}

async function readJson(res: Response) {
  const payload = await res.json().catch(() => null);
  if (!res.ok || payload?.success === false) {
    throw new Error(payload?.message || "تعذر تنفيذ العملية");
  }
  return payload;
}

export function CaseWorkspace({ initialRequestId = null, initialTab = null }: { initialRequestId?: string | null; initialTab?: string | null }) {
  const [cases, setCases] = React.useState<CaseRow[]>([]);
  const [summary, setSummary] = React.useState<{
    queues: Record<string, number>;
    open: number;
    completed: number;
    unassigned: number;
    overdue: number;
  } | null>(null);
  const [staff, setStaff] = React.useState<StaffUser[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState("");
  const [filters, setFilters] = React.useState<Record<string, string>>(FILTERS);
  const [ready, setReady] = React.useState(false);
  const { queue: queueFilter, owner: ownerFilter, service: serviceKindFilter, payment: paymentFilter, from: fromDate, to: toDate, search } = filters;
  const [term, setTerm] = React.useState("");
  const searchBox = React.useRef<HTMLInputElement>(null);
  useSearchKey(searchBox);
  // Whole width for the open case; the employee's choice is remembered.
  const [wide, setWide] = React.useState(false);
  const listTop = React.useRef(0);
  const [page, setPage] = React.useState(1);
  const [pagination, setPagination] = React.useState({ total: 0, totalPages: 1, truncated: false });
  const [selectedId, setSelectedId] = React.useState<string | null>(initialRequestId);
  // A request opened from a link (notification, ?requestId=) that is not in
  // the loaded list (older than the first page, or outside the filters) is
  // fetched on its own, so the link always opens that exact request.
  const [linkedCase, setLinkedCase] = React.useState<CaseRow | null>(null);
  const [linkedError, setLinkedError] = React.useState("");

  // The list is loaded by the effect itself rather than by a callback the
  // effect invokes — setState reached synchronously from an effect body
  // causes the cascading render React warns about. `reloadToken` is how a
  // user-initiated refresh (or an action inside a case) asks for a reload.
  const [reloadToken, setReloadToken] = React.useState(0);

  const change = (patch: Record<string, string>) => {
    setFilters((current) => ({ ...current, ...patch }));
    if (Object.keys(patch).some((key) => key !== "queue")) { setPage(1); setLoading(true); }
  };
  React.useEffect(() => {
    // The address and this browser's choice, read once after the page is drawn.
    const start = readFiltersFromUrl(FILTERS);
    setFilters(start);
    setTerm(start.search);
    try { setWide(window.localStorage.getItem("nasaem-admin-case-wide") === "1"); } catch { /* the default is fine */ }
    setReady(true);
  }, []);
  React.useEffect(() => { if (ready) writeUrl({ ...filters, requestId: selectedId ?? "" }, FILTERS); }, [ready, filters, selectedId]);
  React.useEffect(() => {
    const next = term.trim();
    if (next === search) return;
    const timer = window.setTimeout(() => { setFilters((current) => ({ ...current, search: next })); setPage(1); setLoading(true); }, 400);
    return () => window.clearTimeout(timer);
  }, [term, search]);
  function open(id: string | null) {
    if (id && !selectedId) listTop.current = window.scrollY;
    setSelectedId(id);
    // Back to the list: the same place in it.
    if (!id) requestAnimationFrame(() => window.scrollTo({ top: listTop.current, behavior: "instant" }));
    else if (window.matchMedia("(max-width: 1023px)").matches) window.scrollTo({ top: 0, behavior: "instant" });
  }

  const refresh = React.useCallback(() => {
    setLoading(true);
    setReloadToken((token) => token + 1);
  }, []);

  React.useEffect(() => {
    if (!ready) return;
    let cancelled = false;

    (async () => {
      try {
        const params = new URLSearchParams({ limit: "50", page: String(page) });
        if (search) params.set("search", search);
        // Rank the complete matching set on the server before pagination.
        if (serviceKindFilter === "UMRAH") params.set("sort", "queue");
        if (ownerFilter !== "ALL") params.set("assignedUserId", ownerFilter);
        if (serviceKindFilter !== "ALL") params.set("serviceKind", serviceKindFilter);
        if (paymentFilter !== "ALL") params.set("paymentStatus", paymentFilter);
        if (fromDate) params.set("createdFrom", fromDate);
        if (toDate) params.set("createdTo", toDate);

        const [listRes, summaryRes] = await Promise.all([
          fetch(`${API_URL}/contact-requests?${params.toString()}`, { credentials: "include" }),
          fetch(`${API_URL}/contact-requests/queue-summary`, { credentials: "include" }),
        ]);
        const listPayload = await readJson(listRes);
        const summaryPayload = await readJson(summaryRes);
        if (cancelled) return;
        setCases(listPayload.data ?? []);
        setPagination({ total: listPayload.meta?.total ?? 0, totalPages: listPayload.meta?.totalPages ?? 1, truncated: Boolean(listPayload.meta?.truncated) });
        setSummary(summaryPayload.data ?? null);
        setError("");
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "تعذر تحميل الحالات");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [ready, search, ownerFilter, serviceKindFilter, paymentFilter, fromDate, toDate, reloadToken, page]);

  // Loaded once, and separately from the case list: the staff roster changes
  // far less often than the queues, and a failure to load it must only cost
  // the assignment dropdown, not the whole workspace.
  React.useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${API_URL}/users?limit=100`, { credentials: "include" });
        const payload = await readJson(res);
        setStaff(payload.data ?? []);
      } catch {
        setStaff([]);
      }
    })();
  }, []);

  const visible = React.useMemo(() => queueFilter === "ALL" ? cases : cases.filter((row) => row.readiness?.queue === queueFilter), [cases, queueFilter]);

  const listed = visible.find((row) => row.id === selectedId) ?? null;
  // The open case always comes from its own endpoint: lists mask passport
  // numbers, the case's details show them to staff. The list row never
  // stands in for the details (its masked values would be shown or edited).
  const needsLinkedFetch = Boolean(selectedId) && !loading;

  React.useEffect(() => {
    if (!needsLinkedFetch || !selectedId) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_URL}/contact-requests/${encodeURIComponent(selectedId)}`, { credentials: "include" });
        const payload = await readJson(res);
        if (cancelled) return;
        setLinkedCase(payload.data as CaseRow);
        setLinkedError("");
      } catch (err) {
        if (!cancelled) {
          setLinkedCase(null);
          setLinkedError(err instanceof Error ? err.message : "تعذر فتح الطلب");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [needsLinkedFetch, selectedId, reloadToken]);

  const linked = linkedCase?.id === selectedId ? linkedCase : null;
  const selected = linked;

  return (
    <main className="min-h-screen bg-section py-5 sm:py-6">
      <div className="mx-auto max-w-[110rem] px-4 sm:px-6 lg:px-8">
        <div className="nh-desk-panel flex flex-wrap items-center justify-between gap-3 bg-card">
          <div>
            <h1 className="text-2xl font-black text-foreground sm:text-3xl">مساحة عمل الحالات</h1>
            {selectedId ? null : <p className="mt-1 max-w-2xl text-sm leading-7 text-muted-foreground">كل ما يخص الحالة في شاشة واحدة: الجاهزية، المسافرون، المستندات، المهام، والجهة المنفّذة.</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {selectedId ? <Button type="button" variant="outline" size="sm" onClick={() => open(null)} data-testid="case-back"><ArrowRight className="size-4" />رجوع إلى القائمة</Button> : null}
            {selectedId ? <Button type="button" variant="outline" size="sm" className="max-lg:hidden" aria-pressed={wide} onClick={() => setWide((now) => { try { window.localStorage.setItem("nasaem-admin-case-wide", now ? "0" : "1"); } catch { /* not kept */ } return !now; })}>{wide ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}{wide ? "إظهار القائمة" : "توسيع الملف"}</Button> : null}
            <Button type="button" variant="outline" size="sm" onClick={refresh} disabled={loading}><RefreshCw className={loading ? "size-4 animate-spin" : "size-4"} />تحديث</Button>
          </div>
        </div>

        {error ? (
          <div className="mt-6 rounded-2xl border border-destructive/20 bg-destructive/5 p-4 text-sm font-bold text-destructive">
            {error}
          </div>
        ) : null}

        {selectedId ? null : <QueueSummaryCards
          summary={summary}
          active={queueFilter as "ALL" | QueueKey}
          onSelect={(key) => change({ queue: queueFilter === key ? "ALL" : key })}
        />}
        <div className="mt-3">{selectedId ? null : <SavedFilters page="cases" filters={filters} defaults={FILTERS} onApply={(next) => { setFilters(next); setTerm(""); setPage(1); setLoading(true); }} />}</div>

        <section className={`mt-4 grid gap-4 ${selectedId && wide ? "" : "lg:grid-cols-[minmax(0,21rem)_minmax(0,1fr)]"}`}>
          <div className={`min-w-0 self-start rounded-2xl border border-border bg-card p-4 ${selectedId ? (wide ? "hidden" : "max-lg:hidden") : ""}`}>
            <label className="relative mb-3 block"><span className="sr-only">بحث بالاسم أو الهاتف أو رقم الطلب</span>
              <Search className="pointer-events-none absolute start-3 top-3 size-4 text-muted-foreground" aria-hidden="true" />
              <input ref={searchBox} aria-label="اسم أو هاتف أو رقم الطلب" type="search" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="اسم أو هاتف أو رقم الطلب" aria-keyshortcuts="/" className="h-10 w-full rounded-lg border border-border bg-background ps-9 pe-9 text-sm outline-none focus:border-primary" />
              <kbd aria-hidden="true" className="absolute end-2 top-2 grid size-6 place-items-center rounded border border-border text-xs text-muted-foreground max-lg:hidden">/</kbd></label>
            {/* Wraps on a phone: the heading and both filters never force sideways scrolling. */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="w-full text-sm font-black sm:w-auto">الحالات ({visible.length} من {pagination.total})</h2>
              <select
                value={serviceKindFilter}
                onChange={(e) => { change({ service: e.target.value }); }}
                aria-label="تصفية حسب الخدمة"
                data-testid="case-service-filter"
                className="h-10 min-w-0 flex-1 rounded-lg border border-border bg-background px-2 text-sm font-semibold outline-none sm:flex-none"
              >
                {SERVICE_KIND_FILTER_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <select
                value={ownerFilter}
                onChange={(e) => { change({ owner: e.target.value }); }}
                aria-label="تصفية حسب الموظف"
                className="h-10 min-w-0 flex-1 rounded-lg border border-border bg-background px-2 text-sm font-semibold outline-none sm:flex-none"
              >
                <option value="ALL">كل الموظفين</option>
                <option value="unassigned">بلا موظف</option>
                {staff.map((user) => (
                  <option key={user.id} value={user.id}>
                    {user.fullName}
                  </option>
                ))}
              </select>
            </div>
            <div className="mt-2 grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-2">
              <select
                value={paymentFilter}
                onChange={(e) => { change({ payment: e.target.value }); }}
                aria-label="تصفية حسب حالة الدفع"
                data-testid="case-payment-filter"
                className="col-span-2 h-10 rounded-lg border border-border bg-background px-2 text-sm font-semibold outline-none sm:col-span-1 lg:col-span-2"
              >
                <option value="ALL">كل حالات الدفع</option>
                {Object.entries(PAYMENT_LABEL).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              <label className="flex flex-col gap-1 text-[11px] font-bold text-muted-foreground">
                من تاريخ
                <input type="date" value={fromDate} onChange={(e) => { change({ from: e.target.value }); }} data-testid="case-from-date" className="h-9 w-full min-w-0 rounded-lg border border-border bg-background px-2 text-xs font-semibold text-foreground outline-none" />
              </label>
              <label className="flex flex-col gap-1 text-[11px] font-bold text-muted-foreground">
                إلى تاريخ
                <input type="date" value={toDate} onChange={(e) => { change({ to: e.target.value }); }} data-testid="case-to-date" className="h-9 w-full min-w-0 rounded-lg border border-border bg-background px-2 text-xs font-semibold text-foreground outline-none" />
              </label>
            </div>

            {queueFilter !== "ALL" ? <p role="status" className="mt-3 text-xs text-muted-foreground">تصنيف الجاهزية يرشّح الصفحة الحالية؛ تنقّل بين الصفحات لرؤية بقية الحالات. العدادات أعلاه تشمل جميع الطلبات.</p> : null}
            {pagination.truncated ? <p role="alert" className="mt-3 text-xs font-bold text-destructive">قائمة الأولوية مؤقتة أثناء تجهيز الفهرس؛ قد توجد طلبات أخرى خارج النتائج.</p> : null}
            <ul className="mt-3 flex max-h-[70vh] flex-col gap-2 overflow-y-auto" aria-busy={loading}>
              {loading && cases.length === 0 ? (
                <li className="py-8 text-center text-sm text-muted-foreground">جاري التحميل…</li>
              ) : null}
              {!loading && visible.length === 0 ? (
                <li className="py-8 text-center text-sm font-semibold text-emerald-700">لا توجد حالات في هذا القسم.</li>
              ) : null}
              {visible.map((row) => (
                <li key={row.id}>
                  <button
                    type="button"
                    aria-current={selectedId === row.id ? "true" : undefined}
                    onClick={() => open(row.id)}
                    className={`w-full rounded-xl border p-3 text-start transition ${
                      selectedId === row.id ? "border-primary bg-primary/5" : "border-border/70 hover:bg-muted/50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-foreground">{row.name}</span>
                      {row.readiness?.sla ? (
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-black ${SLA_CLASS[row.readiness.sla]}`}>
                          {SLA_LABEL[row.readiness.sla]}
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {row.serviceRef?.name || row.visaType?.name || "استفسار عام"}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
                      {row.progress?.serviceKind && SERVICE_KIND_CHIP[row.progress.serviceKind] ? (
                        <span className="rounded-full bg-primary/10 px-2 py-0.5 font-bold text-primary">
                          {SERVICE_KIND_CHIP[row.progress.serviceKind]}
                        </span>
                      ) : null}
                      <span className="rounded-full bg-muted px-2 py-0.5 font-bold text-muted-foreground">
                        {QUEUE_LABEL[row.readiness?.queue] ?? "—"}
                      </span>
                      {PAYMENT_CHIP_CLASS[row.paymentStatus] ? (
                        <span className={`rounded-full px-2 py-0.5 font-bold ${PAYMENT_CHIP_CLASS[row.paymentStatus]}`} data-testid="case-payment-chip">
                          {PAYMENT_LABEL[row.paymentStatus]}
                        </span>
                      ) : null}
                      <span className="text-muted-foreground">
                        {row.assignedUser?.fullName ?? "بلا موظف"}
                      </span>
                    </div>
                    {row.umrahQueue || QUEUE_STEP[row.readiness?.queue] ? (
                      <p className="mt-2 text-xs font-bold text-foreground" data-testid="case-next-action">
                        الخطوة التالية: {row.umrahQueue?.nextAction ?? QUEUE_STEP[row.readiness.queue].text}
                      </p>
                    ) : null}
                    {row.umrahQueue?.preferredTravelDate ? (
                      <p className="mt-1 text-[11px] text-muted-foreground" data-testid="case-preferred-travel-date">
                        السفر المفضل (مبدئي): <span dir="ltr">{row.umrahQueue.preferredTravelDate}</span>
                      </p>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
            <nav aria-label="صفحات الحالات" className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <Button type="button" variant="outline" size="sm" disabled={loading || page <= 1} onClick={() => { setLoading(true); setPage((p) => p - 1); }}>السابق</Button>
              <span role="status" className="text-xs text-muted-foreground">الصفحة {page} من {pagination.totalPages}</span>
              <Button type="button" variant="outline" size="sm" disabled={loading || page >= pagination.totalPages} onClick={() => { setLoading(true); setPage((p) => p + 1); }}>التالي</Button>
            </nav>
          </div>

          {selected ? (
            <div className="min-w-0">
              {linked && !listed ? (
                <p className="mb-3 rounded-2xl border border-primary/20 bg-primary/5 p-3 text-xs font-bold text-primary" data-testid="case-linked-note">
                  فُتح هذا الطلب من رابط مباشر، وهو خارج القائمة أو التصفية الحالية.
                </p>
              ) : null}
              <CaseDetail key={selected.id} caseRow={selected} staff={staff} onChanged={refresh} initialTab={selected.id === initialRequestId ? initialTab : null} />
            </div>
          ) : selectedId && linkedError && !loading ? (
            <div className="flex items-center justify-center rounded-3xl border border-destructive/20 bg-destructive/5 p-10 text-sm font-bold text-destructive" data-testid="case-linked-error">
              {linkedError}
            </div>
          ) : selectedId ? (
            <div className="flex items-center justify-center rounded-3xl border border-border bg-card p-10 text-sm text-muted-foreground" data-testid="case-detail-loading">
              جارٍ تحميل تفاصيل الطلب...
            </div>
          ) : (
            <div className="flex min-h-40 items-center justify-center self-start rounded-2xl border border-dashed border-border bg-card p-10 text-sm text-muted-foreground max-lg:hidden">
              اختر حالة من القائمة لعرض تفاصيلها.
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

function QueueSummaryCards({
  summary,
  active,
  onSelect,
}: {
  summary: { queues: Record<string, number>; open: number; completed: number; unassigned: number; overdue: number } | null;
  active: "ALL" | QueueKey;
  onSelect: (key: QueueKey) => void;
}) {
  return (
    <>
      <section className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: "حالات مفتوحة", value: summary?.open },
          { label: "بلا موظف", value: summary?.unassigned },
          { label: "متأخرة", value: summary?.overdue },
          { label: "مكتملة", value: summary?.completed },
        ].map((card) => (
          <div key={card.label} className="nh-desk-card rounded-2xl border border-border bg-card p-4 shadow-sm">
            <p className="text-xs font-bold text-muted-foreground">{card.label}</p>
            <p className="mt-1 text-3xl font-black text-foreground">{card.value ?? <span className="text-sm font-bold text-muted-foreground">غير متاح</span>}</p>
          </div>
        ))}
      </section>

      {/* Counts cover the organization; the classification filters the current page. */}
      <section className="mt-3 flex flex-wrap gap-2">
        {QUEUE_ORDER.map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={active === key}
            onClick={() => onSelect(key)}
            className={`min-h-10 rounded-full border px-3 text-sm font-bold transition ${
              active === key ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground hover:bg-muted"
            }`}
          >
            {QUEUE_LABEL[key]} ({summary?.queues?.[key] ?? (summary ? 0 : "—")})
          </button>
        ))}
      </section>
    </>
  );
}

function CaseDetail({
  caseRow,
  staff,
  onChanged,
  initialTab = null,
}: {
  caseRow: CaseRow;
  staff: StaffUser[];
  onChanged: () => void;
  initialTab?: string | null;
}) {
  // Egypt security-approval requests get their own workspace tab (the same
  // panel as the back-office «الموافقة الأمنية لمصر» view).
  const isEgypt = caseRow.progress?.serviceKind === "EGYPT_CLEARANCE";
  // Umrah requests get an «العمرة» tab: the server's stage, steps, next step,
  // guarantor and per-pilgrim documents/final files in one place.
  const isUmrah = caseRow.progress?.serviceKind === "UMRAH";
  // Services with a server-described form (country visas, family visit …).
  const isApplication = Boolean(caseRow.intakeData?.application);
  // A paid ferry or flight ticket may be changed or cancelled.
  const isFlight = caseRow.progress?.serviceKind === "FLIGHT";
  const isTicket = ["FERRY", "FLIGHT"].includes(caseRow.progress?.serviceKind ?? "") && caseRow.paymentStatus === "CONFIRMED";
  // Any section can be linked to (?tab=money); one this service lacks opens the overview.
  const own: Partial<Record<CaseTab, boolean>> = { egypt: isEgypt, umrah: isUmrah, application: isApplication, tickets: isTicket, flight: isFlight };
  const [tab, setTab] = React.useState<CaseTab>(() => (CASE_TABS.includes(initialTab as CaseTab) && own[initialTab as CaseTab] !== false ? initialTab as CaseTab : "overview"));
  // The address follows the open section, so a refresh stays where the employee is.
  React.useEffect(() => {
    const url = new URL(window.location.href);
    if (tab === "overview") url.searchParams.delete("tab"); else url.searchParams.set("tab", tab);
    window.history.replaceState(window.history.state, "", url);
  }, [tab]);
  const [warnings, setWarnings] = React.useState<Warning[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [actionError, setActionError] = React.useState("");

  // Warnings are per case and advisory, so they are fetched with the case
  // detail rather than loaded for every row in the list.
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_URL}/contact-requests/${caseRow.id}/warnings`, { credentials: "include" });
        const payload = await readJson(res);
        if (!cancelled) setWarnings(payload.data ?? []);
      } catch {
        if (!cancelled) setWarnings([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [caseRow.id]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setActionError("");
    try {
      await action();
      onChanged();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "تعذر تنفيذ العملية");
    } finally {
      setBusy(false);
    }
  }

  const tabs: { key: CaseTab; label: string }[] = [
    { key: "overview", label: "نظرة عامة" },
    ...(isEgypt ? [{ key: "egypt" as const, label: "الموافقة الأمنية" }] : []),
    ...(isUmrah ? [{ key: "umrah" as const, label: "العمرة" }] : []),
    ...(isApplication ? [{ key: "application" as const, label: "بيانات الخدمة" }] : []),
    ...(isFlight ? [{ key: "flight" as const, label: "حجز الطيران" }] : []),
    { key: "travelers", label: `المسافرون (${caseRow.travelers.length})` },
    { key: "documents", label: `المستندات (${caseRow.documents.filter((d) => !d.supersededAt).length})` },
    { key: "money", label: "السعر والدفع" },
    { key: "workflow", label: "سير العمل" },
    ...(isTicket ? [{ key: "tickets" as const, label: "بعد الحجز" }] : []),
    { key: "tasks", label: `المهام (${caseRow.tasks.length})` },
    { key: "chat", label: "محادثة العميل" },
    { key: "notes", label: "ملاحظات داخلية" },
    { key: "provider", label: "الجهة المنفّذة" },
    { key: "activity", label: "السجل" },
  ];

  const step = QUEUE_STEP[caseRow.readiness?.queue];
  return (
    <div className="min-w-0 rounded-2xl border border-border bg-card p-3 [overflow-wrap:anywhere] sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#10274b] px-4 py-3 text-white">
        <div>
          <p className="text-xs font-bold text-[#ffcf62]">ملف الطلب</p>
          <p className="font-bold">{caseRow.serviceRef?.name || caseRow.visaType?.name || caseRow.progress?.serviceKindLabel || "طلب خدمة"}</p>
        </div>
        <div className="text-sm">
          <p>المسؤول: {caseRow.assignedUser?.fullName || "بلا موظف"}</p>
          <p>الدفع: {PAYMENT_LABEL[caseRow.paymentStatus] || "غير محدد"}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-black text-foreground">{caseRow.name}</h2>
          <p className="mt-1 text-sm text-muted-foreground" dir="ltr">
            {caseRow.phone}
          </p>
          {caseRow.intakeData?.umrahContacts?.guarantorPhone ? (
            <p className="mt-1 text-sm text-muted-foreground" data-testid="case-guarantor-phone">
              هاتف الضامن: <span dir="ltr">{caseRow.intakeData.umrahContacts.guarantorPhone}</span>
            </p>
          ) : null}
          {caseRow.intakeData?.umrahContacts?.guarantorPhoneMissing ? (
            <p className="mt-1 text-sm font-bold text-amber-700" data-testid="case-guarantor-phone-missing">
              رقم هاتف الضامن لم يُرسل (تطبيق قديم) — اطلبه من العميل.
            </p>
          ) : null}
          {caseRow.intakeData?.umrahTravel?.preferredDate ? (
            <p className="mt-1 text-sm text-muted-foreground" data-testid="case-umrah-travel-date">
              تاريخ السفر المفضل (مبدئي، ليس حجزًا): <span dir="ltr">{caseRow.intakeData.umrahTravel.preferredDate}</span>
            </p>
          ) : null}
          {caseRow.intakeData?.umrahTravel?.preferredDateMissing ? (
            <p className="mt-1 text-sm font-bold text-amber-700" data-testid="case-umrah-travel-date-missing">
              تاريخ السفر المفضل لم يُرسل (تطبيق قديم) — اطلبه من العميل.
            </p>
          ) : null}
          {caseRow.intakeData?.umrahContacts?.extraContact?.phone ? (
            <p className="mt-1 text-sm text-muted-foreground">
              جهة اتصال إضافية: {caseRow.intakeData.umrahContacts.extraContact.name ? `${caseRow.intakeData.umrahContacts.extraContact.name} — ` : ""}
              <span dir="ltr">{caseRow.intakeData.umrahContacts.extraContact.phone}</span>
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-muted px-3 py-1 text-xs font-bold text-muted-foreground">
            {QUEUE_LABEL[caseRow.readiness?.queue] ?? "—"}
          </span>
          {caseRow.readiness?.sla ? (
            <span className={`rounded-full px-3 py-1 text-xs font-black ${SLA_CLASS[caseRow.readiness.sla]}`}>
              {SLA_LABEL[caseRow.readiness.sla]}
            </span>
          ) : null}
        </div>
      </div>

      {step ? (
        <div className="nh-desk-panel mt-4 flex flex-wrap items-center justify-between gap-3 bg-muted" data-testid="case-step">
          <p><span className="block text-xs font-bold text-muted-foreground">الخطوة التالية</span><b className="text-lg">{caseRow.umrahQueue?.nextAction ?? step.text}</b>
            <span className="block text-sm text-muted-foreground">المسؤول: {caseRow.assignedUser?.fullName ?? "بلا موظف"}{caseRow.dueAt ? ` · الموعد: ${formatDate(caseRow.dueAt)}` : ""}</span></p>
          {tab !== step.tab ? <Button type="button" onClick={() => setTab(step.tab)}>افتح القسم</Button> : null}
        </div>
      ) : null}

      {warnings.length > 0 ? (
        <div className="mt-4 rounded-2xl border border-amber-500/30 bg-amber-500/5 p-3">
          <p className="flex items-center gap-2 text-sm font-black text-amber-700">
            <AlertTriangle className="size-4" />
            تنبيهات ({warnings.length})
          </p>
          <ul className="mt-2 flex flex-col gap-1 text-xs text-amber-800">
            {warnings.map((warning, index) => (
              <li key={`${warning.code}-${index}`}>
                {warning.message}
                {warning.code === "POSSIBLE_DUPLICATE_APPLICATION" && warning.contactRequestId && (
                  <a className="ms-2 font-bold underline" href={"/admin/cases?requestId=" + encodeURIComponent(warning.contactRequestId)}>فتح الطلب الآخر</a>
                )}
                {warning.entered && warning.extracted ? (
                  <span className="text-muted-foreground" dir="ltr">
                    {" "}
                    ({warning.entered} ≠ {warning.extracted})
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] text-amber-700/80">
            هذه تنبيهات للمراجعة فقط، ولا توقف الحالة تلقائيًا.
          </p>
        </div>
      ) : null}

      {actionError ? (
        <div className="mt-4 rounded-xl border border-destructive/20 bg-destructive/5 p-3 text-sm font-bold text-destructive">
          {actionError}
        </div>
      ) : null}

      <label className="mt-4 grid gap-2 text-sm font-bold lg:hidden">انتقل إلى قسم
        <select value={tab} className="h-11 min-w-0 rounded-xl border border-border bg-background px-3"
          onChange={event => setTab(event.target.value as CaseTab)}>
          {tabs.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
        </select>
      </label>
      <div className="mt-3 flex gap-2 overflow-x-auto border-b border-border pb-3 lg:flex-wrap" role="group" aria-label="أقسام الملف">
        {tabs.map((item) => (
          <button
            key={item.key}
            type="button"
            aria-pressed={tab === item.key}
            onClick={() => setTab(item.key)}
            className={`nh-choice min-h-11 shrink-0 whitespace-nowrap rounded-xl border border-border px-3 text-sm font-bold transition ${
              tab === item.key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="mt-4">
        {tab === "overview" && caseRow.status !== "CLOSED" && <ShiftHandoff key={caseRow.id} requestId={caseRow.id} onChanged={onChanged} />}
        {tab === "overview" ? <OverviewTab caseRow={caseRow} staff={staff} busy={busy} run={run} /> : null}
        {tab === "umrah" && isUmrah ? <UmrahCasePanel caseRow={caseRow as unknown as UmrahCase} onOpenTab={setTab} /> : null}
        {tab === "egypt" && isEgypt ? <EgyptCasePanel caseId={caseRow.id} travelers={caseRow.travelers} onChanged={onChanged} /> : null}
        {tab === "application" && isApplication ? <ApplicationCasePanel caseId={caseRow.id} canSetState={Boolean(caseRow.executionStartedAt)} onChanged={onChanged} /> : null}
        {tab === "flight" && isFlight ? <FlightCase caseId={caseRow.id} onChanged={onChanged} /> : null}
        {tab === "tickets" && isTicket ? <TicketCasesPanel requestId={caseRow.id} onChanged={onChanged} /> : null}
        {tab === "workflow" ? <CaseWorkflowPanel caseId={caseRow.id} onChanged={onChanged} /> : null}
        {tab === "money" ? <CaseWorkflowPanel key="money" only="money" caseId={caseRow.id} onChanged={onChanged} /> : null}
        {tab === "chat" ? <RequestConversations requestId={caseRow.id} /> : null}
        {tab === "travelers" ? <TravelersTab caseRow={caseRow} /> : null}
        {tab === "documents" ? <DocumentsTab caseRow={caseRow} busy={busy} run={run} /> : null}
        {tab === "tasks" ? <TasksTab caseRow={caseRow} busy={busy} run={run} /> : null}
        {tab === "provider" ? <ProviderTab caseRow={caseRow} busy={busy} run={run} /> : null}
        {tab === "notes" ? <NotesTab caseId={caseRow.id} /> : null}
        {tab === "activity" ? <ActivityTab caseId={caseRow.id} /> : null}
      </div>
    </div>
  );
}

function ReadinessRow({ done, label }: { done: boolean; label: string }) {
  return (
    <li className="flex items-center gap-2 text-sm">
      {done ? (
        <CheckCircle2 className="size-4 text-emerald-600" />
      ) : (
        <ClipboardList className="size-4 text-amber-600" />
      )}
      <span className={done ? "text-muted-foreground" : "font-semibold text-foreground"}>{label}</span>
    </li>
  );
}

// «تسريع الطلب» asked by the customer, free: what was done is recorded.
function ExpediteNotice({ expedite, busy, onHandle }: { expedite: { requestedAt: string; note: string | null }; busy: boolean; onHandle: (note: string) => Promise<void> }) {
  const [note, setNote] = React.useState("");
  return (
    <form className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 md:col-span-2" data-testid="expedite-notice" onSubmit={(e) => { e.preventDefault(); void onHandle(note.trim()); }}>
      <p className="font-black">طلب العميل تسريع هذه المرحلة — {new Date(expedite.requestedAt).toLocaleString("ar-EG-u-nu-latn", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</p>
      {expedite.note ? <p className="mt-1">{expedite.note}</p> : null}
      <p className="mt-1 text-xs">أولوية داخلية مجانية، وليست الإجراء الطارئ المدفوع لمصر ولا السريع لأوغندا.</p>
      <div className="mt-2 flex flex-wrap gap-2"><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} aria-label="ما تم بشأن طلب التسريع" placeholder="ما الذي تم؟" className="h-9 min-w-56 flex-1 rounded-lg border border-amber-300 bg-white px-3 text-sm" /><button type="submit" disabled={busy || note.trim().length < 3} className="h-9 rounded-lg bg-primary px-3 text-xs font-bold text-primary-foreground disabled:opacity-50">تمت المتابعة</button></div>
    </form>
  );
}

function OverviewTab({
  caseRow,
  staff,
  busy,
  run,
}: {
  caseRow: CaseRow;
  staff: StaffUser[];
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
}) {
  const readiness = caseRow.readiness;
  // Moving a request from one employee to another asks why (audited).
  const [move, setMove] = React.useState<string | null>(null);
  const [reason, setReason] = React.useState("");
  const assign = (assignedUserId: string | null, why?: string) => run(async () => {
    await readJson(await fetch(`${API_URL}/contact-requests/${caseRow.id}/assign`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ assignedUserId, ...(why ? { reason: why } : {}) }),
    }));
  });
  const expedite = caseRow.expedites?.find((e) => e.status === "OPEN");

  return (
    <div className="grid gap-4 md:grid-cols-2">
      {expedite ? <ExpediteNotice expedite={expedite} busy={busy} onHandle={(note) => run(async () => {
        await readJson(await fetch(`${API_URL}/contact-requests/${caseRow.id}/expedites/${expedite.id}/handle`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ note }) }));
      })} /> : null}
      <div className="rounded-2xl border border-border/70 p-4">
        <h3 className="text-sm font-black">الجاهزية</h3>
        <ul className="mt-2 flex flex-col gap-2">
          <ReadinessRow done={readiness?.documentsComplete} label="المستندات المطلوبة مكتملة" />
          <ReadinessRow done={readiness?.answersComplete} label="البيانات المطلوبة مكتملة" />
          <ReadinessRow done={readiness?.paymentReady} label="الدفع مكتمل أو غير مطلوب" />
          <ReadinessRow done={!readiness?.documentsUnderReview} label="لا توجد مستندات قيد المراجعة" />
        </ul>
        <p className="mt-3 text-xs text-muted-foreground">
          {readiness?.overall === "READY_FOR_PROCESSING"
            ? "الحالة جاهزة للتنفيذ."
            : "الحالة غير جاهزة للتنفيذ بعد."}
        </p>
      </div>

      <div className="rounded-2xl border border-border/70 p-4">
        <h3 className="text-sm font-black">الإسناد</h3>
        <p className="mt-2 text-sm text-muted-foreground">
          {caseRow.assignedUser?.fullName ?? "لم تُسند هذه الحالة لأي موظف بعد."}
        </p>
        <select
          aria-label="الموظف المسؤول"
          value={caseRow.assignedUser?.id ?? ""}
          disabled={busy}
          onChange={(e) => {
            const assignedUserId = e.target.value || null;
            const current = caseRow.assignedUser;
            if (current && assignedUserId && current.id !== assignedUserId) return setMove(assignedUserId);
            void assign(assignedUserId);
          }}
          className="mt-3 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm font-semibold outline-none"
        >
          <option value="">بلا موظف</option>
          {staff.map((user) => (
            <option key={user.id} value={user.id}>
              {user.fullName}
            </option>
          ))}
        </select>
        {move ? (
          <form className="mt-3 grid gap-2 rounded-lg border border-border p-3" data-testid="reassign-reason" onSubmit={(e) => { e.preventDefault(); void assign(move, reason.trim()); setMove(null); setReason(""); }}>
            <label className="grid gap-1 text-xs font-bold">سبب النقل إلى {staff.find((u) => u.id === move)?.fullName}<input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} className="h-10 rounded-lg border border-border bg-background px-3 text-sm font-normal" /></label>
            <div className="flex gap-2"><button type="submit" disabled={busy || reason.trim().length < 3} className="h-9 rounded-lg bg-primary px-3 text-xs font-bold text-primary-foreground disabled:opacity-50">نقل الطلب</button><button type="button" className="h-9 px-3 text-xs font-bold" onClick={() => { setMove(null); setReason(""); }}>إلغاء</button></div>
          </form>
        ) : null}

        <dl className="mt-4 grid grid-cols-2 gap-2 text-xs">
          <dt className="text-muted-foreground">الخدمة</dt>
          <dd className="font-semibold">{caseRow.serviceRef?.name || caseRow.visaType?.name || "—"}</dd>
          <dt className="text-muted-foreground">تاريخ الإنشاء</dt>
          <dd className="font-semibold">{formatDate(caseRow.createdAt)}</dd>
          <dt className="text-muted-foreground">الموعد المتوقع</dt>
          <dd className="font-semibold">{formatDate(caseRow.dueAt)}</dd>
        </dl>
      </div>

      <div className="rounded-2xl border border-border/70 p-4 md:col-span-2">
        <h3 className="text-sm font-black">طلب العميل</h3>
        <p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">{caseRow.message}</p>
      </div>
    </div>
  );
}

function TravelersTab({ caseRow }: { caseRow: CaseRow }) {
  if (caseRow.travelers.length === 0) {
    return <p className="text-sm text-muted-foreground">لا يوجد مسافرون مسجّلون في هذه الحالة.</p>;
  }

  return (
    <ul className="flex flex-col gap-2">
      {caseRow.travelers.map((traveler) => (
        <li key={traveler.id} className="rounded-xl border border-border/70 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-bold">
              {traveler.fullName || "بدون اسم"}
              {traveler.isPrimary ? (
                <span className="ms-2 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-black text-primary">
                  المسافر الرئيسي
                </span>
              ) : null}
            </span>
            <span className="text-xs text-muted-foreground" dir="ltr">
              {traveler.passportNo || "—"}
            </span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{traveler.nationality || "الجنسية غير محددة"}</p>
        </li>
      ))}
    </ul>
  );
}

function DocumentsTab({
  caseRow,
  busy,
  run,
}: {
  caseRow: CaseRow;
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
}) {
  const [noteByDocument, setNoteByDocument] = React.useState<Record<string, string>>({});
  // After execution started, changing a decided document is a manager-only
  // correction (server: documentCorrectionRefusal). Hidden until the role is
  // known.
  const [viewerRole, setViewerRole] = React.useState<string | null>(null);
  React.useEffect(() => {
    let active = true;
    fetch(`${API_URL}/auth/me`, { credentials: "include" })
      .then((response) => response.json())
      .then((payload) => { if (active) setViewerRole(payload?.data?.role ?? null); })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);
  const canReview = (document: { status: string }) =>
    document.status === "PENDING" || !caseRow.executionStartedAt || viewerRole === "ADMIN" || viewerRole === "SUPER_ADMIN";

  // Grouped per traveler, because that is how a passport-per-person case is
  // actually reviewed. Documents with no traveler (or on a case with none)
  // fall into a final "general" group rather than disappearing.
  const groups: { id: string | null; name: string; documents: CaseDocument[] }[] = [];
  for (const traveler of caseRow.travelers) {
    groups.push({
      id: traveler.id,
      name: traveler.fullName || "مسافر بدون اسم",
      documents: caseRow.documents.filter((d) => d.travelerId === traveler.id),
    });
  }
  const ungrouped = caseRow.documents.filter((d) => !d.travelerId || !caseRow.travelers.some((t) => t.id === d.travelerId));
  if (ungrouped.length > 0) groups.push({ id: null, name: "مستندات عامة", documents: ungrouped });

  async function review(documentId: string, status: "ACCEPTED" | "REJECTED") {
    const reviewNote = (noteByDocument[documentId] || "").trim();
    const document = caseRow.documents.find((item) => item.id === documentId);
    if (caseRow.executionStartedAt && document?.status !== "PENDING" && reviewNote.length < 5) {
      throw new Error("اكتب سبب تصحيح القرار (5 أحرف على الأقل).");
    }
    // A rejection the customer can't act on is a wasted round trip, so the
    // reason is required here rather than optional.
    if (status === "REJECTED" && reviewNote.trim().length === 0) {
      throw new Error("يرجى كتابة سبب الرفض ليتمكن العميل من التصحيح");
    }
    const res = await fetch(`${API_URL}/contact-requests/${caseRow.id}/documents/${documentId}/status`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status, reviewNote }),
    });
    await readJson(res);
  }

  if (caseRow.documents.length === 0) {
    return <p className="text-sm text-muted-foreground">لم يرفع العميل أي مستندات بعد.</p>;
  }

  return (
    <div className="flex flex-col gap-4">
      {groups.map((group) => (
        <div key={group.id ?? "general"} className="rounded-2xl border border-border/70 p-3">
          <h3 className="text-sm font-black">{group.name}</h3>
          {group.documents.length === 0 ? (
            <p className="mt-2 text-xs text-muted-foreground">لا توجد مستندات لهذا المسافر.</p>
          ) : (
            <ul className="mt-2 flex flex-col gap-2">
              {group.documents.map((document) => (
                <li
                  key={document.id}
                  className={`rounded-xl border p-3 text-xs ${
                    document.supersededAt ? "border-border/50 bg-muted/30 opacity-70" : "border-border/70"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold">{document.label}</span>
                    <span className="rounded-full bg-muted px-2 py-0.5 font-bold text-muted-foreground">
                      {document.supersededAt
                        ? "نسخة سابقة"
                        : (DOCUMENT_STATUS_LABEL[document.status] ?? document.status)}
                    </span>
                  </div>
                  <p className="mt-1 text-muted-foreground">{formatDate(document.createdAt)}</p>
                  {document.reviewNote ? (
                    <p className="mt-1 text-muted-foreground">ملاحظة المراجعة: {document.reviewNote}</p>
                  ) : null}

                  {/* A superseded version is history — it is shown for the
                      audit trail but can no longer be reviewed. */}
                  {!document.supersededAt ? (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <a
                        href={`${API_URL}/contact-requests/${caseRow.id}/documents/${document.id}/file`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 font-bold text-muted-foreground transition hover:bg-muted"
                      >
                        <FileText className="size-3.5" />
                        فتح الملف
                      </a>
                      {/* Review only while the request is open; a payment
                          receipt is decided in «سير العمل» (payment). */}
                      {caseRow.status !== "CLOSED" && document.classification !== "FINANCIAL_DOCUMENT" && canReview(document) ? (
                        <>
                      <input
                        type="text"
                        value={noteByDocument[document.id] ?? ""}
                        onChange={(e) =>
                          setNoteByDocument((current) => ({ ...current, [document.id]: e.target.value }))
                        }
                        aria-label={caseRow.executionStartedAt && document.status !== "PENDING" ? "سبب تصحيح القرار (5 أحرف على الأقل)" : "سبب الرفض (مطلوب عند الرفض)"}
                        placeholder={caseRow.executionStartedAt && document.status !== "PENDING" ? "سبب تصحيح القرار (5 أحرف على الأقل)" : "سبب الرفض (مطلوب عند الرفض)"}
                        maxLength={500}
                        className="h-8 min-w-48 flex-1 rounded-lg border border-border bg-background px-2 outline-none"
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void run(() => review(document.id, "ACCEPTED"))}
                      >
                        قبول
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void run(() => review(document.id, "REJECTED"))}
                      >
                        رفض
                      </Button>
                        </>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </div>
  );
}

function TasksTab({
  caseRow,
  busy,
  run,
}: {
  caseRow: CaseRow;
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
}) {
  const [title, setTitle] = React.useState("");

  return (
    <div className="flex flex-col gap-4">
      {caseRow.tasks.length === 0 ? (
        <p className="text-sm text-muted-foreground">لا توجد مهام مفتوحة على هذه الحالة.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {caseRow.tasks.map((task) => (
            <li key={task.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 p-3">
              <div>
                <p className="text-sm font-semibold">{task.title}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {task.dueAt ? `تستحق ${formatDate(task.dueAt)}` : "بدون موعد محدد"}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const res = await fetch(
                      `${API_URL}/contact-requests/${caseRow.id}/tasks/${task.id}/complete`,
                      { method: "PATCH", credentials: "include" }
                    );
                    await readJson(res);
                  })
                }
              >
                إنهاء
              </Button>
            </li>
          ))}
        </ul>
      )}

      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (title.trim().length < 2) return;
          void run(async () => {
            const res = await fetch(`${API_URL}/contact-requests/${caseRow.id}/tasks`, {
              method: "POST",
              credentials: "include",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ title, type: "OTHER" }),
            });
            await readJson(res);
            setTitle("");
          });
        }}
      >
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="مهمة جديدة، مثال: الاتصال بالعميل"
          className="h-10 flex-1 rounded-lg border border-border bg-background px-3 text-sm outline-none"
        />
        <Button type="submit" size="sm" disabled={busy}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <ClipboardList className="size-4" />}
          إضافة
        </Button>
      </form>
    </div>
  );
}

function ProviderTab({
  caseRow,
  busy,
  run,
}: {
  caseRow: CaseRow;
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
}) {
  const [providers, setProviders] = React.useState<AvailableProvider[]>([]);
  const [documents, setDocuments] = React.useState<ProviderPackageDocument[]>([]);
  const [providerId, setProviderId] = React.useState("");
  const [selectedDocuments, setSelectedDocuments] = React.useState<string[]>([]);
  const [notes, setNotes] = React.useState("");
  const [referenceBySubmission, setReferenceBySubmission] = React.useState<Record<string, string>>({});
  const [loadingSetup, setLoadingSetup] = React.useState(true);
  const [setupError, setSetupError] = React.useState("");

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [providersRes, packageRes] = await Promise.all([
          fetch(`${API_URL}/contact-requests/${caseRow.id}/providers`, { credentials: "include" }),
          fetch(`${API_URL}/contact-requests/${caseRow.id}/provider-package`, { credentials: "include" }),
        ]);
        const providersPayload = await readJson(providersRes);
        const packagePayload = await readJson(packageRes);
        if (cancelled) return;
        const available = providersPayload.data ?? [];
        const packageDocuments = packagePayload.data?.documents ?? [];
        setProviders(available);
        setProviderId(available[0]?.id ?? "");
        setDocuments(packageDocuments);
        setSelectedDocuments(packagePayload.data?.defaultSelectedDocumentIds ?? []);
      } catch (err) {
        if (!cancelled) setSetupError(err instanceof Error ? err.message : "تعذر تجهيز ملف الإرسال");
      } finally {
        if (!cancelled) setLoadingSetup(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [caseRow.id]);

  const statusLabel: Record<string, string> = {
    IN_PROGRESS: "جارٍ التجهيز",
    SUBMITTED: "تم الإرسال",
    FAILED: "فشل الإرسال",
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-2xl border border-border/70 p-4">
        <h3 className="text-sm font-black">إرسال الحالة إلى الجهة</h3>
        {loadingSetup ? <p className="mt-3 text-sm text-muted-foreground">جاري تجهيز ملف الإرسال…</p> : null}
        {setupError ? <p className="mt-3 text-sm font-bold text-destructive">{setupError}</p> : null}
        {!loadingSetup && !setupError && providers.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">لا توجد جهة نشطة ومهيأة للإرسال. يضيفها المدير من قسم الموردين.</p>
        ) : null}
        {!loadingSetup && providers.length > 0 ? (
          <form
            className="mt-3 flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!providerId) return;
              void run(async () => {
                const res = await fetch(`${API_URL}/contact-requests/${caseRow.id}/provider-submissions`, {
                  method: "POST",
                  credentials: "include",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ supplierId: providerId, documentIds: selectedDocuments, notes }),
                });
                await readJson(res);
                setNotes("");
              });
            }}
          >
            <label className="text-xs font-bold text-muted-foreground">
              الجهة المنفّذة
              <select
                value={providerId}
                onChange={(event) => setProviderId(event.target.value)}
                className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm font-semibold outline-none"
              >
                {providers.map((provider) => (
                  <option key={provider.id} value={provider.id}>
                    {provider.name} · {provider.submissionChannel === "EMAIL" ? "بريد" : "بوابة/يدوي"}
                  </option>
                ))}
              </select>
            </label>

            <fieldset>
              <legend className="text-xs font-bold text-muted-foreground">المستندات المرسلة</legend>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {documents.map((document) => (
                  <label key={document.id} className="flex items-start gap-2 rounded-lg border border-border/70 p-2 text-xs">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={selectedDocuments.includes(document.id)}
                      disabled={!document.eligibleByDefault}
                      onChange={(event) =>
                        setSelectedDocuments((current) =>
                          event.target.checked
                            ? [...current, document.id]
                            : current.filter((id) => id !== document.id)
                        )
                      }
                    />
                    <span>
                      <span className="font-bold">{document.label}</span>
                      <span className="mt-0.5 block text-muted-foreground">
                        {document.eligibleByDefault ? document.fileName : document.excludedReason}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <textarea
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="ملاحظة للجهة (اختياري)"
              maxLength={2000}
              className="min-h-20 rounded-lg border border-border bg-background p-3 text-sm outline-none"
            />
            <Button type="submit" size="sm" className="w-fit" disabled={busy || selectedDocuments.length === 0}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
              تجهيز وإرسال
            </Button>
          </form>
        ) : null}
      </div>

      <div className="rounded-2xl border border-border/70 p-4">
        <h3 className="text-sm font-black">سجل الإرسال</h3>
        {caseRow.providerSubmissions.length === 0 ? (
          <div className="py-6 text-center text-sm text-muted-foreground">
            <Send className="mx-auto size-5" />
            <p className="mt-2">لم تُرسل هذه الحالة إلى أي جهة منفّذة بعد.</p>
          </div>
        ) : (
          <ul className="mt-3 flex flex-col gap-2">
            {caseRow.providerSubmissions.map((submission) => (
              <li key={submission.id} className="rounded-xl border border-border/70 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-semibold">
                    {submission.supplier?.name || (submission.channel === "EMAIL" ? "إرسال بالبريد" : "تسليم يدوي / بوابة")}
                  </span>
                  <span className="rounded-full bg-muted px-2 py-0.5 font-bold text-muted-foreground">
                    {statusLabel[submission.status] ?? submission.status}
                  </span>
                </div>
                <p className="mt-1 text-muted-foreground">أُرسلت: {formatDate(submission.submittedAt)}</p>
                {submission.externalReference ? <p className="mt-1 font-mono text-muted-foreground" dir="ltr">{submission.externalReference}</p> : null}
                {submission.failureReason ? <p className="mt-1 font-bold text-destructive">{submission.failureReason}</p> : null}
                {submission.status === "IN_PROGRESS" ? (
                  <form
                    className="mt-3 flex flex-wrap gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void run(async () => {
                        const res = await fetch(`${API_URL}/contact-requests/${caseRow.id}/provider-submissions/${submission.id}`, {
                          method: "PATCH",
                          credentials: "include",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ externalReference: referenceBySubmission[submission.id] ?? "" }),
                        });
                        await readJson(res);
                      });
                    }}
                  >
                    <input
                      value={referenceBySubmission[submission.id] ?? ""}
                      onChange={(event) => setReferenceBySubmission((current) => ({ ...current, [submission.id]: event.target.value }))}
                      placeholder="رقم المعاملة أو المرجع"
                      maxLength={200}
                      className="h-9 min-w-52 flex-1 rounded-lg border border-border bg-background px-3 outline-none"
                      dir="ltr"
                    />
                    <Button type="submit" size="sm" variant="outline" disabled={busy}>تأكيد الإرسال</Button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function NotesTab({ caseId }: { caseId: string }) {
  const [notes, setNotes] = React.useState<CaseNoteEntry[] | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [draft, setDraft] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");

  const load = React.useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/contact-requests/${caseId}/notes`, { credentials: "include" });
      const payload = await readJson(res);
      setNotes(payload.data ?? []);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [caseId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  async function submit() {
    if (draft.trim().length < 2) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`${API_URL}/contact-requests/${caseId}/notes`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: draft.trim() }),
      });
      await readJson(res);
      setDraft("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر إضافة الملاحظة");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="rounded-xl border border-dashed border-amber-400 bg-amber-50 p-3 text-sm font-semibold text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
        ملاحظات داخلية للفريق فقط — لا تظهر للعميل أبدًا، ولا يمكن تعديلها أو حذفها بعد الإضافة.
      </p>
      <div className="flex flex-col gap-2 rounded-xl border border-dashed border-amber-400 p-3">
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={3}
          placeholder="اكتب ملاحظة عن هذه الحالة..."
          className="w-full resize-none rounded-lg border bg-background p-2 text-sm"
        />
        <div className="flex items-center justify-between gap-2">
          {error ? <span className="text-xs font-bold text-destructive">{error}</span> : <span />}
          <Button type="button" size="sm" onClick={() => void submit()} disabled={busy || draft.trim().length < 2}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
            إضافة ملاحظة
          </Button>
        </div>
      </div>

      {failed ? <p className="text-sm text-muted-foreground">تعذّر تحميل الملاحظات.</p> : null}
      {!failed && notes === null ? <p className="text-sm text-muted-foreground">جاري تحميل الملاحظات…</p> : null}
      {!failed && notes && notes.length === 0 ? (
        <p className="text-sm text-muted-foreground">لا توجد ملاحظات على هذه الحالة بعد.</p>
      ) : null}

      {notes && notes.length > 0 ? (
        <ol className="flex flex-col gap-2">
          {notes.map((note) => (
            <li key={note.id} className="rounded-xl border border-border/70 p-3 text-sm">
              <p className="whitespace-pre-wrap">{note.body}</p>
              <p className="mt-2 text-xs text-muted-foreground">
                {note.author?.fullName ? `${note.author.fullName} · ` : ""}
                {formatDate(note.createdAt)}
              </p>
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

function ActivityTab({ caseId }: { caseId: string }) {
  const [entries, setEntries] = React.useState<TimelineEntry[] | null>(null);
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_URL}/contact-requests/${caseId}/timeline`, { credentials: "include" });
        const payload = await readJson(res);
        if (!cancelled) setEntries(payload.data ?? []);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [caseId]);

  if (failed) return <p className="text-sm text-muted-foreground">تعذّر تحميل سجل الحالة.</p>;
  if (entries === null) return <p className="text-sm text-muted-foreground">جاري تحميل السجل…</p>;
  if (entries.length === 0) return <p className="text-sm text-muted-foreground">لا توجد أحداث مسجّلة على هذه الحالة.</p>;

  return (
    <ol className="flex flex-col gap-2">
      {entries.map((entry) => (
        <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 p-3 text-xs">
          <span className="text-sm font-semibold">{ACTION_LABEL[entry.action] ?? entry.action}</span>
          <span className="text-muted-foreground">
            {entry.user?.fullName ? `${entry.user.fullName} · ` : ""}
            {formatDate(entry.createdAt)}
          </span>
        </li>
      ))}
    </ol>
  );
}
