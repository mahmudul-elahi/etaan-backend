import { Policy } from '@nestjs/authorization';
import { Role, type User } from '../../modules/users/user.types.js';

/** `@Can(AdminPolicy, 'access')` limits a route to admins. */
@Policy()
export class AdminPolicy {
  access(user: User | null) {
    return user?.role === Role.ADMIN;
  }
}
