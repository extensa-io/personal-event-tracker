import { UserRole } from '@/server/models/user';

// next-auth v5 re-exports its JWT type from @auth/core, so the augmentation has
// to target that module — declaring it on 'next-auth/jwt' alone is not picked up.
declare module '@auth/core/jwt' {
  interface JWT {
    role?: UserRole;
    userId?: string;
  }
}

declare module 'next-auth' {
  interface Session {
    user: {
      email: string;
      name?: string | null;
      image?: string | null;
      role: UserRole;
      id: string;
    }
  }
}
