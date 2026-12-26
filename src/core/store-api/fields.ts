import { z } from 'zod';
import { dhakaDay } from '../time/dhaka-day.js';

// Pieces the storefront API's schemas are made of.

/** One line of free text. */
export const line = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .regex(/^[^\p{Cc}]*$/u);

/** Free text; new lines are fine, other control characters aren't. */
export const multiline = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .regex(/^(?:[^\p{Cc}]|\n)*$/u);

/** The version staff saw. An older one is refused, never merged. */
export const version = z.int().positive();

export const versionSchema = z.object({ version });

export const MAX_AMOUNT = 1_000_000_000;

/** Whole taka in poisha, 0 included. */
export const amount = z.int().nonnegative().max(MAX_AMOUNT).multipleOf(100);
/** Whole taka in poisha, more than nothing. */
export const someAmount = amount.min(100);

/** An id as this API hands them out. */
export const id = z.string().regex(/^[A-Za-z0-9_-]{1,120}$/);

/** A Bangladesh day, "2026-12-26". */
export const day = z.iso.date();
/** Today or before: nobody has paid for something tomorrow. */
export const pastDay = day.refine((value) => value <= dhakaDay(new Date()));

/** A moment; stored in UTC. */
export const moment = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value));

export const email = z
  .email()
  .max(254)
  .transform((value) => value.toLowerCase());

/** Every entry once. */
export const unique = <T>(list: T[]) => new Set(list).size === list.length;
