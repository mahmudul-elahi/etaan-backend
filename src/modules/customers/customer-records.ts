import { createHmac } from 'node:crypto';
import { env } from '../../core/config/env.validation.js';
import { newId } from '../../core/store-api/new-id.js';
import type { Customer, Prisma } from '../../generated/prisma/client.js';

type Tx = Prisma.TransactionClient;

/** What stays of a blocked number after its customer was erased. */
export const phoneHash = (phone: string) =>
  createHmac('sha256', env().OTP_SECRET)
    .update(`blocked-phone:${phone}`)
    .digest('hex');

/** Whether the shop takes no more orders from this number. */
export async function isBlocked(tx: Tx, phone: string): Promise<boolean> {
  const known = await tx.customerPhone.findUnique({
    where: { phone },
    select: { customer: { select: { blocked: true } } },
  });
  if (known) return known.customer.blocked;
  const kept = await tx.blockedPhone.count({
    where: { hash: phoneHash(phone) },
  });
  return kept > 0;
}

interface Person {
  phone: string;
  name: string;
  email: string | null;
}

/** Orders of one number at the same moment make one customer. */
export async function lockPhone(tx: Tx, phone: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`etaan:phone:${phone}`}))`;
}

/** The customer this number belongs to; made with their first order. */
export async function customerFor(tx: Tx, person: Person): Promise<Customer> {
  const { phone, name, email } = person;
  await lockPhone(tx, phone);
  const known = await tx.customerPhone.findUnique({
    where: { phone },
    include: { customer: true },
  });
  if (!known) return addCustomer(tx, person);
  const { customer } = known;
  // The name of the newest order, unless staff gave them one.
  return tx.customer.update({
    where: { id: customer.id },
    data: {
      ...(!customer.nameFixed && { name }),
      ...(email && { email }),
    },
  });
}

/** A number that was blocked before its customer was erased starts blocked again. */
export async function addCustomer(
  tx: Tx,
  { phone, name, email }: Person,
  extra: { nameFixed?: boolean; tags?: string[] } = {},
): Promise<Customer> {
  const { count } = await tx.blockedPhone.deleteMany({
    where: { hash: phoneHash(phone) },
  });
  return tx.customer.create({
    data: {
      id: newId('cus'),
      phone,
      name,
      email,
      ...extra,
      ...(count > 0 && {
        blocked: true,
        blockedReason: 'Blocked before their data was erased.',
      }),
      phones: { create: { phone } },
    },
  });
}

/** Parcels that came back undelivered. */
export const refusedParcels = (tx: Tx, customerId: string) =>
  tx.order.count({ where: { customerId, status: 'returned' } });
