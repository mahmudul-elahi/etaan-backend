import { z } from 'zod';
import { addDays, daysBetween, dhakaDay } from '../../core/time/dhaka-day.js';

const PRESETS = { today: 1, '7d': 7, '30d': 30 };
const MAX_DAYS = 366;

export const overviewQuerySchema = z
  .object({
    range: z.enum(['today', '7d', '30d', 'custom']).default('7d'),
    /** Only with range=custom. */
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
  })
  .refine(
    ({ range, from, to }) =>
      range !== 'custom' ||
      (from && to && from <= to && daysBetween(from, to) <= MAX_DAYS),
    { path: ['to'] },
  );
export type OverviewQuery = z.output<typeof overviewQuerySchema>;

/** The calendar days in Bangladesh that a range covers. */
export function overviewPeriod({ range, from, to }: OverviewQuery, now: Date) {
  if (range === 'custom' && from && to)
    return { from, to, days: daysBetween(from, to) };
  const days = PRESETS[range === 'custom' ? '7d' : range];
  const today = dhakaDay(now);
  return { from: addDays(today, 1 - days), to: today, days };
}
