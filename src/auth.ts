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
    async session({ session, token }) {
      if (session.user?.email) {
        const user = await findUserByEmail(session.user.email);
        if (user) {
          session.user.role = user.role;
          session.user.id = user._id.toString();
        }
      }
      return session;
    },
  },
});
