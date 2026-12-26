import { z } from 'zod';
import {
  email,
  id,
  line,
  multiline,
  unique,
  version,
} from '../../core/store-api/fields.js';
import {
  optional,
  paging,
  search,
  sortBy,
} from '../../core/store-api/list-query.js';
import { bdPhone, personName } from '../store-auth/store-auth.schemas.js';

export const MAX_TAGS = 10;
export const GROUPS = ['new', 'regular', 'best', 'risky'] as const;
export type Group = (typeof GROUPS)[number];

const tags = z
  .array(line(1, 20))
  .max(MAX_TAGS)
  .refine((list) => unique(list.map((tag) => tag.toLocaleLowerCase())));

const filters = {
  /** Part of a name or a phone number. */
  q: search,
  status: optional(z.enum(['blocked', 'refused'])),
  group: optional(z.enum(GROUPS)),
  tag: optional(line(1, 20)),
  sort: sortBy('lastOrder', 'orders', 'spent').default('-lastOrder'),
};
export const customerListSchema = z.object({ ...filters, ...paging });
export const customerExportSchema = z.object(filters);

export const customerCreateSchema = z.object({
  name: personName,
  phone: bdPhone,
  email: email.nullable(),
  tags,
});
export const customerUpdateSchema = z.object({
  name: personName,
  email: email.nullable(),
  tags,
  version,
});
export const customerNoteSchema = z.object({ text: multiline(1, 500) });
export const blockSchema = z
  .object({
    blocked: z.boolean(),
    reason: line(0, 200).nullish(),
    version,
  })
  .refine(({ blocked, reason }) => !blocked || !!reason, { path: ['reason'] });
export const joinPreviewSchema = z.object({ phone: bdPhone });
export const joinSchema = z.object({
  otherId: id,
  otherVersion: version,
  version,
});

export type CustomerFilters = z.output<typeof customerExportSchema>;
export type CustomerList = z.output<typeof customerListSchema>;
export type CustomerCreate = z.output<typeof customerCreateSchema>;
export type CustomerUpdate = z.output<typeof customerUpdateSchema>;
export type Block = z.output<typeof blockSchema>;
export type Join = z.output<typeof joinSchema>;
