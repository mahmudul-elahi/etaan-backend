import { z } from 'zod';
import {
  id,
  line,
  pastDay,
  someAmount,
  version,
} from '../../core/store-api/fields.js';
import {
  optional,
  paging,
  period,
  sortBy,
} from '../../core/store-api/list-query.js';

/** `category` is an id of the list "expense-kinds". */
const kindOf = { category: id, amount: someAmount, note: line(0, 200) };
const expenseFields = { date: pastDay, ...kindOf };
const repeatingFields = {
  ...kindOf,
  /** Every month has a 28th. */
  day: z.int().min(1).max(28),
  active: z.boolean(),
};

export const expenseListSchema = z.object({
  category: optional(id),
  ...period,
  sort: sortBy('date', 'category', 'amount'),
  ...paging,
});
export const expenseCreateSchema = z.object(expenseFields);
export const expenseUpdateSchema = z.object({ ...expenseFields, version });
export const repeatingCreateSchema = z.object(repeatingFields);
export const repeatingUpdateSchema = z.object({ ...repeatingFields, version });

export type ExpenseList = z.output<typeof expenseListSchema>;
export type ExpenseCreate = z.output<typeof expenseCreateSchema>;
export type ExpenseUpdate = z.output<typeof expenseUpdateSchema>;
export type RepeatingCreate = z.output<typeof repeatingCreateSchema>;
export type RepeatingUpdate = z.output<typeof repeatingUpdateSchema>;
