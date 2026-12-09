import type { NextAuthConfig } from 'next-auth';
import Google from 'next-auth/providers/google';

export const authConfig: NextAuthConfig = {
  trustHost: true,
  providers: [
    Google({
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
    }),
  ],
  pages: {
    signIn: '/auth/signin',
    error: '/auth/error',
  },
  callbacks: {
    authorized({ auth, request: { nextUrl } }) {
      const isLoggedIn = !!auth?.user;
      const isAuthPage = nextUrl.pathname.startsWith('/auth');
      const isApiRoute = nextUrl.pathname.startsWith('/api');
      const isAdminRoute = nextUrl.pathname.startsWith('/admin');
      const isPublicReport = /^\/reports\/[^/]+$/.test(nextUrl.pathname) && nextUrl.pathname !== '/reports/new';

      if (isApiRoute || isPublicReport || /^\/shared\/stats\/[a-f0-9]{64}$/.test(nextUrl.pathname)) {
        return true;
      }

      if (isAuthPage) {
        if (isLoggedIn) {
          return Response.redirect(new URL('/', nextUrl));
        }
        return true;
      }

      // Admin routes require authentication (role check happens in the page)
      if (isAdminRoute) {
        return isLoggedIn;
      }

      return isLoggedIn;
    },
  },
};
