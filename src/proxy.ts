import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';

const defaultLocale = 'bg';

const isProtectedRoute = createRouteMatcher([
  '/:locale/dashboard(.*)',
  '/dashboard(.*)',
  '/:locale/practice(.*)',
  '/:locale/mobile(.*)',
]);

const isAuthRoute = createRouteMatcher([
  '/sign-in(.*)',
  '/sign-up(.*)',
  '/register(.*)',
]);

const isPublicApi = createRouteMatcher([
  '/api/webhooks(.*)',
  '/api/health',
  '/api/cron(.*)',
  '/api/ai/webhook',
  '/api/ai/clean',
  '/api/invoices/(.*)/checkout',
]);

export default clerkMiddleware(async (auth, req) => {
  const { pathname } = req.nextUrl;

  if (pathname === '/' || pathname === '/login') {
    return;
  }

  if (isAuthRoute(req) || pathname.startsWith('/admin')) {
    return;
  }

  if (pathname.startsWith('/api')) {
    if (!isPublicApi(req)) {
      await auth.protect();
    }
    return;
  }

  if (pathname.startsWith('/en/') || pathname === '/en') {
    req.nextUrl.pathname = pathname.replace(/^\/en/, '/bg');
    return NextResponse.redirect(req.nextUrl);
  }

  const pathnameHasLocale = pathname.startsWith('/bg/') || pathname === '/bg';
  if (!pathnameHasLocale) {
    req.nextUrl.pathname = `/${defaultLocale}${pathname === '/' ? '' : pathname}`;
    return NextResponse.redirect(req.nextUrl);
  }

  if (isProtectedRoute(req)) {
    await auth.protect();
  }

  const requestHeaders = new Headers(req.headers);
  requestHeaders.set('x-officia-path', pathname);
  return NextResponse.next({ request: { headers: requestHeaders } });
});

export const config = {
  matcher: [
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    '/(api|trpc)(.*)',
  ],
};
