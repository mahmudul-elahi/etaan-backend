import { z } from 'zod';
import { id, line, moment, version } from '../../core/store-api/fields.js';
import { optional, paging } from '../../core/store-api/list-query.js';
import { TaskAbout } from '../../generated/prisma/enums.js';

const fields = {
  text: line(1, 200),
  dueAt: moment.nullable(),
  personId: id,
};
export const taskListSchema = z
  .object({
    /** Left out: all open ones about a thing, or else mine. */
    view: optional(z.enum(['mine', 'team', 'done'])),
    kind: optional(z.enum(TaskAbout)),
    id: optional(id),
    ...paging,
  })
  .refine(({ kind, id: about }) => !kind === !about, { path: ['id'] });
export const taskCreateSchema = z.object({
  ...fields,
  about: z.object({ kind: z.enum(TaskAbout), id }).nullable(),
});
export const taskUpdateSchema = z.object({ ...fields, version });
export const taskDoneSchema = z.object({ done: z.boolean() });

export type TaskList = z.output<typeof taskListSchema>;
export type TaskCreate = z.output<typeof taskCreateSchema>;
export type TaskUpdate = z.output<typeof taskUpdateSchema>;
