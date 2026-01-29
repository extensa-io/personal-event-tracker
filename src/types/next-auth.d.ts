import { UserRole } from '@/server/models/user';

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
