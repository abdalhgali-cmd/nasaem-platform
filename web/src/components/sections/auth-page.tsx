import { SitePhoto } from "@/components/site-photo";
import { AccountAuthCard } from "./account-auth-card";

// The approved sign-in: a travel photograph, and the form on a white sheet
// over it. On a wide screen the photograph stands beside the form.
export function AuthPage({ mode }: { mode: "login" | "register" }) {
  return (
    <section className="nx-auth" data-testid="auth-page">
      <div className="nx-auth-photo"><SitePhoto name="auth" eager sizes="(min-width: 1024px) 55vw, 100vw" /></div>
      <div className="nx-auth-sheet"><AccountAuthCard mode={mode} /></div>
    </section>
  );
}
