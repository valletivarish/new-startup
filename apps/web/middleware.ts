import { NextResponse, type NextRequest } from 'next/server';

/**
 * Someone who is not signed in goes straight to sign-in, before any of the app is drawn. Without this the app's
 * frame appeared, then an error, then sign-in. Only the presence of the session cookie is read here: whether it is
 * still good is the server's call, and an expired one is handled in lib/api.ts.
 */
export function middleware(request: NextRequest) {
  if (request.cookies.getAll().some((c) => c.name.endsWith('session_token'))) return NextResponse.next();
  const login = new URL('/login', request.url);
  login.searchParams.set('next', request.nextUrl.pathname + request.nextUrl.search);
  return NextResponse.redirect(login);
}

// The signed-in app's pages (the same list as the noindex header in next.config.ts, less the ones that work signed out).
export const config = {
  matcher: ['/(jobs|assistants|campaigns|people|contacts|calls|reports|products|settings|agents|admin)/:path*', '/(jobs|assistants|campaigns|people|contacts|calls|reports|products|settings|agents|admin)'],
};
