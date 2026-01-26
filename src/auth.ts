import NextAuth from 'next-auth';
import { authConfig } from './auth.config';
import { findUserByEmail, updateLastLogin } from '@/server/repositories/userRepository';

export const { handlers, signIn, signOut, auth } = NextAuth({
  ...authConfig,
  callbacks: {
    ...authConfig.callbacks,
    async signIn({ user }) {
      if (!user.email) {
        return false;
      }

      const existingUser = await findUserByEmail(user.email);
      if (!existingUser) {
        return '/auth/error?error=AccessDenied';
      }

      await updateLastLogin(user.email);
      return true;
    },
    async session({ session }) {
      return session;
    },
  },
});
