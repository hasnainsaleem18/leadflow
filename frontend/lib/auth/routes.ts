/** Which pages need a signed-in user. Pure, so the rules can be tested without a server. */

const PROTECTED_PREFIXES = ["/dashboard", "/onboarding", "/team", "/invite", "/forms", "/leads", "/board"];
const GUEST_ONLY = ["/sign-in", "/sign-up"];

function matches(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some((p) => matches(pathname, p));
}

export type RouteDecision = { action: "allow" } | { action: "redirect"; to: string };

export function decideRoute(pathname: string, signedIn: boolean): RouteDecision {
  if (!signedIn && isProtectedPath(pathname)) {
    return { action: "redirect", to: `/sign-in?next=${encodeURIComponent(pathname)}` };
  }
  if (signedIn && GUEST_ONLY.some((p) => matches(pathname, p))) {
    return { action: "redirect", to: "/dashboard" };
  }
  return { action: "allow" };
}
