import { Injectable } from '@nestjs/common';
import type { Identifier } from '../../core/identifier/identifier.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { isUniqueViolation } from '../../core/database/unique-violation.js';
import { StoreError } from '../../core/store-api/store-error.js';
import type { User } from '../../generated/prisma/client.js';
import type { Profile } from './store-auth.schemas.js';

const contactInUse = () =>
  new StoreError(409, 'CONTACT_IN_USE', 'This contact cannot be added.');

const contactOf = (identifier: Identifier) =>
  identifier.type === 'phone'
    ? { where: { phone: identifier.value }, verified: { phoneVerified: true } }
    : { where: { email: identifier.value }, verified: { emailVerified: true } };

/** The customer as the storefront may see them. */
export const toStoreUser = (user: User) => ({
  id: user.id,
  firstName: user.firstName,
  lastName: user.lastName,
  name: `${user.firstName} ${user.lastName}`.trim(),
  email: user.email,
  phone: user.phone,
  emailVerified: user.emailVerified,
  phoneVerified: user.phoneVerified,
  profileComplete: Boolean(user.firstName && user.lastName),
  roles: ['customer'],
});

@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService) {}

  /** The account with this email / phone, now verified; a new one when there is none. */
  async signIn(
    identifier: Identifier,
  ): Promise<{ user: User; isNew: boolean }> {
    const { where, verified } = contactOf(identifier);
    const known = await this.prisma.user.findUnique({ where });
    if (!known) {
      try {
        const user = await this.prisma.user.create({
          data: { ...where, ...verified },
        });
        return { user, isNew: true };
      } catch (error) {
        // Another sign-in made the account a moment ago: use that one.
        if (!isUniqueViolation(error)) throw error;
      }
    }
    const user = await this.prisma.user.update({ where, data: verified });
    return { user, isNew: false };
  }

  updateProfile(id: string, profile: Profile): Promise<User> {
    return this.prisma.user.update({ where: { id }, data: profile });
  }

  /** Accounts are never merged: an address on any account can't be added to another. */
  async assertFree(identifier: Identifier): Promise<void> {
    const { where } = contactOf(identifier);
    if (await this.prisma.user.findUnique({ where })) throw contactInUse();
  }

  async addContact(id: string, identifier: Identifier): Promise<User> {
    const { where: contact, verified } = contactOf(identifier);
    try {
      return await this.prisma.user.update({
        where: { id },
        data: { ...contact, ...verified },
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw contactInUse();
      throw error;
    }
  }
}
