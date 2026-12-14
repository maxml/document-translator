import { NextResponse } from 'next/server';

// Runs before the page is rendered: no session cookie, no page and no script.
export function proxy(request) {
  if (!request.cookies.get('session')) {
    return NextResponse.redirect(new URL('/sign-in', request.url), 307);
  }
  return NextResponse.next();
}

export const config = { matcher: ['/jobs/:path*'] };
