import { Injectable } from '@nestjs/common';
import type { Identifier } from '../../core/identifier/identifier.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import {
  pageArgs,
  paginated,
  type Paginated,
} from '../../core/pagination/pagination.js';
import type { ListUsersQuery } from './dto/user.schemas.js';
import { Role, type User } from './user.types.js';

const publicFields = {
  id: true,
  email: true,
  phone: true,
  role: true,
  createdAt: true,
} as const;

const byIdentifier = (
  identifier: Identifier,
): { email: string } | { phone: string } =>
  identifier.type === 'email'
    ? { email: identifier.value }
    : { phone: identifier.value };

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  findById(id: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { id }, select: publicFields });
  }

  /** A page of users, newest first by default. */
  async list({
    role,
    search,
    sortBy,
    sortOrder,
    ...page
  }: ListUsersQuery): Promise<Paginated<User>> {
    const where: Prisma.UserWhereInput = {
      ...(role && { role }),
      ...(search && {
        OR: [
          { email: { contains: search, mode: 'insensitive' } },
          { phone: { contains: search } },
        ],
      }),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: publicFields,
        // id last, so pages don't shuffle between equal values.
        orderBy: [
          // Email and phone are optional: users without one come last either way.
          sortBy === 'createdAt'
            ? { createdAt: sortOrder }
            : { [sortBy]: { sort: sortOrder, nulls: 'last' } },
          { id: sortOrder },
        ],
        ...pageArgs(page),
      }),
      this.prisma.user.count({ where }),
    ]);
    return paginated(items, total, page);
  }

  /**
   * The user with this email or phone, created (as a USER) if there is none yet:
   * signing in with a code for the first time is the registration.
   */
  async findOrCreate(identifier: Identifier): Promise<User> {
    const where = byIdentifier(identifier);
    const existing = await this.prisma.user.findUnique({
      where,
      select: publicFields,
    });
    if (existing) return existing;
    try {
      return await this.prisma.user.create({
        data: where,
        select: publicFields,
      });
    } catch (error) {
      // Two sign-ins for the same new identifier raced: the other one created it.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return this.prisma.user.findUniqueOrThrow({
          where,
          select: publicFields,
        });
      }
      throw error;
    }
  }

  /** Makes the identifier's account an admin, creating it if needed. */
  async ensureAdmin(identifier: Identifier): Promise<void> {
    const where = byIdentifier(identifier);
    await this.prisma.user.upsert({
      where,
      update: { role: Role.ADMIN },
      create: { ...where, role: Role.ADMIN },
    });
  }
}
