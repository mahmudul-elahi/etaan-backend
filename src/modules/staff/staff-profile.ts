import type { Staff } from '../../generated/prisma/client.js';
import type { Access } from './roles.service.js';

/** The staff member as the console may see them: no hash, no secret. */
export const toProfile = (staff: Staff, { permissions, roleName }: Access) => ({
  id: staff.id,
  name: staff.name,
  email: staff.email,
  role: staff.role,
  ...(roleName !== null && { roleName }),
  permissions,
  theme: staff.theme,
});

/** A staff member in the audit log. */
export const staffEntity = ({ id, name }: Pick<Staff, 'id' | 'name'>) => ({
  type: 'staff',
  id,
  label: name,
});
