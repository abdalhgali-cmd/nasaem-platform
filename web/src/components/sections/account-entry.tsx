"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { UserRound } from "lucide-react";
import { readCustomerToken } from "@/lib/customer-session";

function useSignedIn(watch: string | null) {
  const [signedIn, setSignedIn] = React.useState<boolean | null>(null);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the session lives in this browser, read after the page is drawn.
  React.useEffect(() => { setSignedIn(Boolean(readCustomerToken())); }, [watch]);
  return signedIn;
}

/** The header's way in: sign-in for a guest, the account once signed in. */
export function AccountEntry() {
  const signedIn = useSignedIn(usePathname());
  return (
    <Link href={signedIn ? "/account" : "/account/login"} className="inline-flex min-h-12 items-center gap-2 rounded-xl border-[1.5px] border-primary px-3 text-sm font-bold text-primary transition hover:bg-primary/5 dark:text-secondary" data-testid="header-account">
      <UserRound className="size-5" aria-hidden="true" />{signedIn ? "حسابي" : "تسجيل الدخول"}
    </Link>
  );
}

/** On a form's first page: sign in and come back to the same request. */
export function SignInHint() {
  const pathname = usePathname();
  const signedIn = useSignedIn(pathname);
  const [query, setQuery] = React.useState("");
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the address is known in the browser only.
  React.useEffect(() => { setQuery(window.location.search); }, [pathname]);
  if (signedIn !== false) return null;
  return <p className="text-sm text-muted-foreground" data-testid="sign-in-hint">لديك حساب؟ <Link href={`/account/login?next=${encodeURIComponent(pathname + query)}`} className="inline-flex min-h-12 items-center font-bold text-primary underline underline-offset-4 dark:text-secondary">سجّل الدخول وعد إلى طلبك</Link> أو أكمل كزائر.</p>;
}
