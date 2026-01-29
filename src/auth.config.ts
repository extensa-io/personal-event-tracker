import type { NextAuthConfig } from 'next-auth';
import Google from 'next-auth/providers/google';
import { UserRole } from '@/server/models/user';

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

      if (isApiRoute) {
        return true;
      }

      if (isAuthPage) {
        if (isLoggedIn) {
          return Response.redirect(new URL('/', nextUrl));
        }
        return true;
      }

      // Admin routes require admin role
      if (isAdminRoute) {
        if (!isLoggedIn) {
          return false;
        }
        if (auth?.user?.role !== UserRole.Admin) {
          return Response.redirect(new URL('/', nextUrl));
        }
        return true;
      }

      return isLoggedIn;
    },
  },
};
