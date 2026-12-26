import { z } from 'zod';

/** The JSON columns of a size guide, as the storefront gets them. */
export const sizeGuideRows = z.object({
  measurements: z.array(
    z.object({ point: z.string(), label: z.string(), howTo: z.string() }),
  ),
  sizes: z.array(
    z
      .object({ code: z.string(), cm: z.array(z.number()) })
      .transform(({ code, cm }) => ({ code, label: code, cm })),
  ),
});

/**
 * The guide as the shop shows it: without the sizes staff haven't measured yet (a 0 stands for
 * that). Null when nothing is left.
 */
export function measuredRows(guide: { measurements: unknown; sizes: unknown }) {
  const { measurements, sizes } = sizeGuideRows.parse(guide);
  const measured = sizes.filter(
    ({ cm }) =>
      cm.length === measurements.length && cm.every((value) => value > 0),
  );
  return measurements.length > 0 && measured.length > 0
    ? { measurements, sizes: measured }
    : null;
}
