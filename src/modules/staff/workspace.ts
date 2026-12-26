import { z } from 'zod';
import { line, unique } from '../../core/store-api/fields.js';

// What a staff member arranges for themselves in the console. One person's own, so there is no
// version: the last save wins.

export const WORKSPACE_LIMITS = { favourites: 12, hidden: 40, views: 12 };
const MAX_LISTS = 40;

const favourite = z.object({
  label: line(1, 30),
  href: z
    .string()
    .max(500)
    .regex(/^\/admin(?:[/?#][^\p{Cc}\s]*)?$/u),
});
const view = z.object({
  name: line(1, 60),
  /** A query string. */
  search: z
    .string()
    .max(500)
    .regex(/^[^\p{Cc}]*$/u),
});
const listName = z.string().regex(/^[A-Za-z0-9_/-]{1,60}$/);

/** Only the parts that change. What is over a limit is WORKSPACE_FULL, not a wrong field. */
export const workspaceSchema = z.object({
  favourites: z.array(favourite).max(100).optional(),
  hidden: z.array(line(1, 60)).max(200).refine(unique).optional(),
  views: z.record(listName, z.array(view).max(100)).optional(),
});
export type WorkspaceChange = z.output<typeof workspaceSchema>;
export type Workspace = Required<WorkspaceChange>;

/** A new person has nothing yet; what can't be read any more is nothing either. */
export function workspaceOf(stored: unknown): Workspace {
  const saved = workspaceSchema.safeParse(stored).data ?? {};
  return {
    favourites: saved.favourites ?? [],
    hidden: saved.hidden ?? [],
    views: saved.views ?? {},
  };
}

export function withChanges(
  before: Workspace,
  change: WorkspaceChange,
): Workspace {
  return {
    favourites: change.favourites ?? before.favourites,
    hidden: change.hidden ?? before.hidden,
    views: { ...before.views, ...change.views },
  };
}

export const isWithinLimits = ({ favourites, hidden, views }: Workspace) =>
  favourites.length <= WORKSPACE_LIMITS.favourites &&
  hidden.length <= WORKSPACE_LIMITS.hidden &&
  Object.keys(views).length <= MAX_LISTS &&
  Object.values(views).every((list) => list.length <= WORKSPACE_LIMITS.views);
