// The shop's calendar days are Bangladesh days ("2026-12-22"), whatever the server's time zone.
// Bangladesh has no daylight saving time.

export const DAY = 24 * 3_600_000;
const OFFSET = 6 * 3_600_000;

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The day it is in Bangladesh at this moment. */
export const dhakaDay = (at: Date) => isoDay(at.getTime() + OFFSET);

/** When that day begins. */
export const startOfDhakaDay = (day: string) =>
  new Date(Date.parse(day) - OFFSET);

export const addDays = (day: string, days: number) =>
  isoDay(Date.parse(day) + days * DAY);

/** How many days from the first to the last, both included. */
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1;
