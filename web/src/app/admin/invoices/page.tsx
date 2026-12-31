import Link from "next/link";
import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/admin-shell";
import { RefundsDue } from "@/components/admin/operations/ticket-cases-panel";
import { InvoicesManager } from "@/components/admin/invoices-manager";

export const metadata: Metadata = { title: "الفواتير والتسويات — مركز التحكم — نسائم الحرمين", description: "الفواتير الصادرة والتحويلات غير المطابقة." };

export default function AdminInvoicesPage() {
  return <AdminShell title="الفواتير والتسويات" description="التحويلات التي لا تطابق المطلوب، والفواتير الرسمية ونسخها المصححة."><div className="space-y-4">
    <nav aria-label="أقسام المالية" className="mx-auto max-w-[1560px] px-4 pt-5 sm:px-6 lg:px-8">
      <div className="nh-desk-panel flex flex-wrap gap-2 bg-card [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center [&_a]:rounded-xl [&_a]:px-4 [&_a]:text-sm [&_a]:font-bold">
        <Link className="bg-muted hover:underline" href="/admin/ledger">الدفتر المالي</Link>
        <Link className="bg-primary text-primary-foreground" href="/admin/payment-review">مراجعة الدفعات</Link>
        <a className="bg-muted hover:underline" href="#finance-settlements">التسويات</a>
        <a className="bg-muted hover:underline" href="#finance-invoices">الفواتير الصادرة</a>
      </div>
    </nav>
    <RefundsDue /><InvoicesManager />
  </div></AdminShell>;
}
