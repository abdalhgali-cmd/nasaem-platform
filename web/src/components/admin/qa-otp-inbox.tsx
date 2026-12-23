"use client";

// QA only (backend modules/qa-otp): where a tester reads the code of a
// reserved test number. On any other server the API answers 404 and this page
// says the inbox is not available.

import * as React from "react";
import { KeyRound, RefreshCw } from "lucide-react";
import { API_URL } from "@/lib/api-url";
import { btn, Card, cx, Notice } from "@/components/admin/operations/ops-ui";

type Row = { id: string; phone: string; code: string; expiresAt: string };

export function QaOtpInbox() {
  const [rows, setRows] = React.useState<Row[] | null>(null);
  const [message, setMessage] = React.useState("");
  const load = React.useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/qa/otp-inbox`, { credentials: "include", cache: "no-store" });
      const payload = await res.json().catch(() => null);
      if (res.status === 404) throw new Error("صندوق الرموز غير متاح على هذا الخادم. يعمل في بيئة QA فقط.");
      if (!res.ok) throw new Error(payload?.message || "تعذر تحميل الرموز");
      setRows(payload.data);
      setMessage("");
    } catch (error) {
      setRows(null);
      setMessage(error instanceof Error ? error.message : "تعذر تحميل الرموز");
    }
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- initial load from the API.
  React.useEffect(() => { void load(); }, [load]);

  return (
    <div className="mx-auto max-w-3xl px-4 py-7 sm:px-6" data-testid="qa-otp">
      <Card title="رموز أرقام الاختبار" icon={<KeyRound className="size-4" aria-hidden="true" />} aside={<button type="button" className={cx(btn.base, btn.secondary, btn.sm)} onClick={() => void load()}><RefreshCw aria-hidden="true" />تحديث</button>}>
        <div className="space-y-4 p-5">
          <p className="text-sm text-muted-foreground">استعمل رقماً من <bdi dir="ltr">0900000000</bdi> إلى <bdi dir="ltr">0900009999</bdi> في الموقع أو التطبيق، ثم اقرأ رمزه هنا. الرمز يعمل مرة واحدة ولمدة 10 دقائق، وكل اطلاع يُسجَّل.</p>
          {message ? <Notice tone="info">{message}</Notice> : null}
          {rows ? (rows.length ? (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {rows.map((row) => (
                <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-3" data-phone={row.phone}>
                  <bdi dir="ltr" className="text-sm">{row.phone}</bdi>
                  <bdi dir="ltr" className="font-mono text-xl font-black tracking-widest" data-testid="qa-code">{row.code}</bdi>
                  <span className="text-xs text-muted-foreground">حتى {new Date(row.expiresAt).toLocaleTimeString("ar", { hour: "2-digit", minute: "2-digit" })}</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-foreground">لا رموز سارية الآن. اطلب رمزاً ثم اضغط «تحديث».</p>) : null}
        </div>
      </Card>
    </div>
  );
}
