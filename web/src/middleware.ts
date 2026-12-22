import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const PUBLIC_PATHS = ["/", "/login", "/register", "/pricing", "/reset-password"];
const DEMO_COOKIE = "ep_demo_auth";

export async function middleware(request: NextRequest) {
  // Demo mode: no Supabase — just check our demo auth cookie.
  // DEMO_AUTH_BYPASS is a SERVER-ONLY env var (no NEXT_PUBLIC_ prefix): the
  // bypass only works when it is explicitly set. A production deployment must
  // never set it — without it, demo mode cannot authenticate anyone.
  if (process.env.NEXT_PUBLIC_DEMO_MODE === "true" && process.env.DEMO_AUTH_BYPASS === "true") {
    const path = request.nextUrl.pathname;
    const isPublic = PUBLIC_PATHS.includes(path) || path.startsWith("/_next") || path.startsWith("/api");
    const authed = request.cookies.get(DEMO_COOKIE)?.value === "1";
    if (!authed && !isPublic) {
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.searchParams.set("next", path);
      return NextResponse.redirect(url);
    }
    return NextResponse.next();
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const path = request.nextUrl.pathname;
  const isPublic = PUBLIC_PATHS.includes(path) || path.startsWith("/_next") || path.startsWith("/api");

  if (!user && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("next", path);
    return NextResponse.redirect(url);
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
