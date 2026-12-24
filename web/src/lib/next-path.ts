/** Where sign-in returns to: a page of this site only (?next=/umrah), else the account. */
export function safeNext(search = typeof window === "undefined" ? "" : window.location.search): string {
  const next = new URLSearchParams(search).get("next") || "";
  return /^\/(?![/\\])[^\s\\]*$/.test(next) && !next.startsWith("/admin") ? next : "/account";
}
