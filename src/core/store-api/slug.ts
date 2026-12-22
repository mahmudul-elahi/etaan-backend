import { z } from 'zod';

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Lowercase words and dashes: "oxford-shirt". */
export const isSlug = (value: string) =>
  value.length <= 120 && SLUG.test(value);

/** One to three slugs: "men", "men/shirts". */
export const isCategoryPath = (value: string) => {
  const segments = value.split('/');
  return segments.length <= 3 && segments.every(isSlug);
};

export const slugSchema = z.string().refine(isSlug);
export const categoryPathSchema = z.string().refine(isCategoryPath);
