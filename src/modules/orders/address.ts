import { z } from 'zod';
import { DIVISIONS, isDistrictOf } from '../../core/geo/districts.js';
import { bdPhone, personName } from '../store-auth/store-auth.schemas.js';

/** One line of free text. */
export const line = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .regex(/^[^\p{Cc}]*$/u);

/** Where a parcel goes and who gets it. */
export const addressSchema = z
  .object({
    name: personName,
    phone: bdPhone,
    email: z
      .email()
      .max(254)
      .transform((email) => email.toLowerCase())
      .nullable(),
    divisionCode: z.enum(DIVISIONS),
    districtCode: z.string().max(40),
    area: line(2, 100),
    street: line(3, 200),
    note: line(0, 200),
  })
  .refine(
    ({ divisionCode, districtCode }) =>
      isDistrictOf(districtCode, divisionCode),
    { path: ['districtCode'] },
  );

export type Address = z.output<typeof addressSchema>;
