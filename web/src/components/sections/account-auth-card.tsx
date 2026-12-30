"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, Loader2, Lock, Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { customerApi, CustomerApiError } from "@/lib/customer-api";
import { saveCustomerToken } from "@/lib/customer-session";
import { adoptGuestDrafts } from "@/lib/typed-draft";
import { safeNext } from "@/lib/next-path";
import { GoogleLoginButton } from "./google-login-button";

const inputClass =
  "h-13 rounded-xl border-[1.5px] border-[#9aa0b4] bg-background px-4 text-base outline-none transition focus:border-primary focus:ring-3 focus:ring-primary/20 dark:border-border";
const fieldIcon = "pointer-events-none absolute start-4 top-4.5 size-6.5 text-primary dark:text-secondary";

type AuthResult = { token?: string; customer?: unknown };

export function AccountAuthCard({ mode }: { mode: "login" | "register" }) {
  const router = useRouter();
  const [fullName, setFullName] = React.useState("");
  const [phone, setPhone] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [identifier, setIdentifier] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [shown, setShown] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [existingAccount, setExistingAccount] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);
  // One request at a time: a second tap never sends a second registration.
  const inFlight = React.useRef(false);

  // The page to return to (a request being filled in), kept between sign-in and registration.
  const [next, setNext] = React.useState("/account");
  // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time read of the query string on mount.
  React.useEffect(() => { setNext(safeNext()); }, []);
  const keepNext = next === "/account" ? "" : `?next=${encodeURIComponent(next)}`;

  // Coming from «الحساب موجود» or an ended session (?identifier= / ?expired=1).
  React.useEffect(() => {
    if (mode !== "login" || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const known = params.get("identifier");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time read of the query string on mount.
    if (known) setIdentifier(known);
    if (params.get("expired") === "1") setNotice("انتهت جلستك، يرجى تسجيل الدخول مرة أخرى.");
  }, [mode]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setError(null);
    setExistingAccount(false);
    setSubmitting(true);
    let signedIn = false;
    try {
      const result =
        mode === "register"
          ? await customerApi<AuthResult>("/customer-auth/register", {
              method: "POST",
              body: { fullName, phone, email: email || undefined, password },
            })
          : await customerApi<AuthResult>("/customer-auth/login", {
              method: "POST",
              body: { identifier, password },
            });
      // The account exists and the server opened its session: keep the token
      // (the cross-site cookie may be blocked) and go straight to the account.
      saveCustomerToken(result?.token);
      adoptGuestDrafts();
      signedIn = true;
      router.replace(safeNext());
      router.refresh();
    } catch (err) {
      if (err instanceof CustomerApiError && err.status === 409 && mode === "register") {
        setExistingAccount(/الهاتف/.test(err.message));
      }
      setError(err instanceof CustomerApiError ? err.message : "حدث خطأ غير متوقع، حاول مرة أخرى");
    } finally {
      // Stay disabled while navigating to the account after success.
      if (!signedIn) {
        inFlight.current = false;
        setSubmitting(false);
      }
    }
  }

  return (
    <div className="mx-auto w-full max-w-md">
      {notice ? (
        <div className="mb-5 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-sm text-foreground" role="status">
          {notice}
        </div>
      ) : null}
      {error ? (
        <div className="mb-5 rounded-xl border border-red-500/30 bg-red-500/5 px-4 py-3 text-sm text-red-600 dark:text-red-400" role="alert" data-testid="auth-error">
          {error}
          {existingAccount ? (
            <Link
              href={`/account/login?identifier=${encodeURIComponent(phone)}`}
              className="mt-2 block font-semibold text-primary hover:underline"
              data-testid="existing-account-login"
            >
              تسجيل الدخول بهذا الرقم
            </Link>
          ) : null}
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        <h1 className="mb-1 text-center text-3xl font-extrabold text-primary dark:text-navy">{mode === "register" ? "إنشاء حساب" : "تسجيل الدخول"}</h1>

        {mode === "register" ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="fullName" className="text-sm font-semibold text-foreground">
              الاسم الكامل
            </label>
            <input
              id="fullName"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className={inputClass}
              placeholder="الاسم الكامل"
            />
          </div>
        ) : null}

        {mode === "register" ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="phone" className="text-sm font-semibold text-foreground">
              رقم الهاتف
            </label>
            <input
              id="phone"
              type="tel"
              dir="ltr"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className={inputClass}
              placeholder="+249 9XX XXX XXX"
            />
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="identifier" className="sr-only">رقم الهاتف أو البريد الإلكتروني</label>
            <div className="relative">
            <Phone className={fieldIcon} aria-hidden="true" />
            <input
              id="identifier"
              dir="auto"
              autoComplete="username"
              required
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              className={`${inputClass} h-15.5 w-full pr-14 pl-4 text-right`}
              placeholder="رقم الهاتف أو البريد الإلكتروني"
            />
            </div>
          </div>
        )}

        {mode === "register" ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="email" className="text-sm font-semibold text-foreground">
              البريد الإلكتروني (اختياري)
            </label>
            <input
              id="email"
              type="email"
              dir="ltr"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={inputClass}
              placeholder="name@example.com"
            />
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <label htmlFor="password" className={mode === "login" ? "sr-only" : "text-sm font-semibold text-foreground"}>كلمة المرور</label>
          <div className="relative">
            <Lock className={fieldIcon} aria-hidden="true" />
            <input
              id="password"
              type={shown ? "text" : "password"}
              autoComplete={mode === "register" ? "new-password" : "current-password"}
              required
              minLength={mode === "register" ? 8 : undefined}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={`${inputClass} h-15.5 w-full px-14`}
              placeholder={mode === "register" ? "8 أحرف على الأقل" : "كلمة المرور"}
            />
            <button type="button" aria-pressed={shown} aria-label="إظهار الأحرف المكتوبة" onClick={() => setShown((value) => !value)} className="absolute end-1.5 top-1.5 grid size-12 place-items-center rounded-xl text-muted-foreground hover:text-primary">{shown ? <EyeOff className="size-6" aria-hidden="true" /> : <Eye className="size-6" aria-hidden="true" />}</button>
          </div>
          {mode === "login" ? (
            <Link href="/account/forgot-password" className="inline-flex min-h-12 items-center self-start text-sm font-semibold text-primary hover:underline dark:text-secondary">
              نسيت كلمة المرور؟
            </Link>
          ) : null}
        </div>

        <Button type="submit" size="lg" className="min-h-15 w-full rounded-xl text-xl font-bold" disabled={submitting}>
          {submitting ? <Loader2 className="size-4 animate-spin" /> : null}
          {submitting ? "جارٍ المعالجة..." : mode === "register" ? "إنشاء الحساب" : "تسجيل الدخول"}
        </Button>

        <GoogleLoginButton />
        <p className="text-center text-sm text-muted-foreground">
          {mode === "register" ? (
            <>
              لديك حساب بالفعل؟{" "}
              <Link href={`/account/login${keepNext}`} className="font-semibold text-primary hover:underline">
                تسجيل الدخول
              </Link>
            </>
          ) : (
            <>
              ليس لديك حساب؟{" "}
              <Link href={`/account/register${keepNext}`} className="font-semibold text-primary hover:underline">
                إنشاء حساب جديد
              </Link>
            </>
          )}
        </p>
        <p className="text-center text-sm"><Link href={next === "/account" ? "/" : next} className="inline-flex min-h-12 items-center font-semibold text-primary underline-offset-4 hover:underline dark:text-secondary">{next === "/account" ? "المتابعة كزائر" : "العودة إلى الطلب كزائر"}</Link></p>
      </form>
    </div>
  );
}
