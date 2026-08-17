import NextAuth from 'next-auth';
import { authConfig } from './auth.config';
import { findUserByEmail, updateLastLogin, createUser } from '@/server/repositories/userRepository';
import { UserRole } from '@/server/models/user';

export const { handlers, signIn, signOut, auth } = NextAuth({
  ...authConfig,
  callbacks: {
    ...authConfig.callbacks,
    async signIn({ user }) {
      if (!user.email) {
        return false;
      }

      // Only allow @mongodb.com emails
      if (!user.email.endsWith('@mongodb.com')) {
        return '/auth/error?error=InvalidDomain';
      }

      const existingUser = await findUserByEmail(user.email);

      if (!existingUser) {
        // Auto-create with viewer role
        await createUser({
          email: user.email,
          name: user.name || user.email.split('@')[0],
          role: UserRole.Viewer,
          createdAt: new Date(),
          lastLoginAt: new Date()
        });
      } else {
        await updateLastLogin(user.email);
      }

      return true;
    },
    // Cache role + id on the JWT so the session callback has something to fall
    // back on. Without this, a Mongo outage leaves the session with no role at
    // all; with it, the user keeps their last-known role until the DB is back.
    async jwt({ token, trigger }) {
      if (token.email && (trigger === 'signIn' || trigger === 'signUp' || token.role === undefined)) {
        try {
          const user = await findUserByEmail(token.email);
          if (user) {
            token.role = user.role;
            token.userId = user._id.toString();
          }
        } catch (err) {
          console.error('[auth] jwt: failed to load user, leaving token as-is', err);
        }
      }
      return token;
    },
    async session({ session, token }) {
      // Seed from the token first so the session is always populated, then try
      // to refresh from the DB to pick up role changes without a re-login.
      if (token.role !== undefined) session.user.role = token.role;
      if (token.userId) session.user.id = token.userId;

      if (session.user?.email) {
        // A DB failure here used to throw straight out of the callback, which
        // NextAuth surfaces as JWTSessionError — taking down every page rather
        // than degrading. Serving the cached token values is the safe fallback:
        // the role is stale at worst, and permission checks still run per route.
        try {
          const user = await findUserByEmail(session.user.email);
          if (user) {
            session.user.role = user.role;
            session.user.id = user._id.toString();
          }
        } catch (err) {
          console.error('[auth] session: DB unavailable, using cached token role', err);
        }
      }
      return session;
    },
  },
});
