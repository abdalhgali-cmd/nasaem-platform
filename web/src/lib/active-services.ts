// All existing customer journeys are available. Public catalog activity
// still controls which services and package options can be requested.
export const ACTIVE_SERVICE_ROUTES = ["/umrah", "/visas/egypt-security-approval", "/flights", "/ferries", "/hotels", "/packages", "/visas", "/visas/saudi-family-visit"] as const;

export function isActiveServiceRoute(href: string) {
  const path = href.split(/[?#]/, 1)[0];
  return (ACTIVE_SERVICE_ROUTES as readonly string[]).includes(path) || /^\/services\/[a-z0-9-]+$/.test(path);
}
