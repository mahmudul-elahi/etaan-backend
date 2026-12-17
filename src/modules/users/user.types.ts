import type { User as UserRow } from '../../generated/prisma/client.js';
export { Role } from '../../generated/prisma/enums.js';

/** A user as the app sees it (no internal columns). */
export type User = Pick<
  UserRow,
  'id' | 'email' | 'phone' | 'role' | 'createdAt'
>;

declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: User;
  }
}
