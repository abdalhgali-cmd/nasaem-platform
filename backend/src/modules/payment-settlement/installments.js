// Pay-in-instalments providers (Tabby, Tamara): prepared, NOT enabled.
//
// Owner brief 2026-12-13: prepare the interface and optional settings, but
// never collect real money nor present either as an approved integration
// until there is a signed agreement, an official integration and passing
// tests. Neither exists, so no option is offered, whatever the environment
// says, and starting one is refused. Turning a provider on is a code change
// reviewed with its contract and its sandbox tests, not a setting.

export const INSTALLMENT_PROVIDERS = Object.freeze([
  Object.freeze({ key: "TABBY", name: "تابي" }),
  Object.freeze({ key: "TAMARA", name: "تمارا" }),
]);

const NOT_ENABLED_REASON = "الدفع بالتقسيط غير مفعّل: لا يوجد اتفاق وتكامل رسمي معتمد بعد.";

/** What a payment screen may offer: every provider, none available. */
export function installmentOptions() {
  return INSTALLMENT_PROVIDERS.map((provider) => ({ ...provider, available: false, reason: NOT_ENABLED_REASON }));
}

/** Refused until a real integration replaces this stub. */
export async function startInstallmentCheckout() {
  return { error: "INSTALLMENT_NOT_ENABLED", message: NOT_ENABLED_REASON };
}
