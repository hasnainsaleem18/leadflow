import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { decideRoute } from "@/lib/auth/routes";
import { getSupabaseConfig } from "@/lib/supabase/config";

/** Refreshes the Supabase session cookie and gates signed-in pages. */
export async function proxy(request: NextRequest) {
  const config = getSupabaseConfig();
  const { pathname } = request.nextUrl;

  if (!config) {
    // Not configured: nobody can be signed in, so protected pages send people to sign-in,
    // which explains the problem.
    const decision = decideRoute(pathname, false);
    if (decision.action === "redirect") {
      return NextResponse.redirect(new URL(decision.to, request.url));
    }
    return NextResponse.next();
  }

  let response = NextResponse.next({ request });
  const supabase = createServerClient(config.url, config.anonKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (items) => {
        for (const { name, value } of items) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of items) response.cookies.set(name, value, options);
      },
    },
  });

  // getUser() asks Supabase to validate the token; getSession() would trust the cookie.
  let signedIn = false;
  try {
    const { data } = await supabase.auth.getUser();
    signedIn = data.user !== null;
  } catch {
    signedIn = false;
  }

  const decision = decideRoute(pathname, signedIn);
  if (decision.action === "redirect") {
    const redirect = NextResponse.redirect(new URL(decision.to, request.url));
    for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
    return redirect;
  }
  return response;
}

export const config = {
  matcher: ["/dashboard/:path*", "/onboarding", "/team/:path*", "/forms/:path*", "/leads/:path*", "/board/:path*", "/invite", "/sign-in", "/sign-up"],
};
