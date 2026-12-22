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
