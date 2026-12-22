import { createHmac } from 'node:crypto';
import {
  productTags,
  signedHeaders,
} from '@src/modules/storefront-cache/storefront-cache.js';

describe('storefront cache refresh', () => {
  it('signs the time and the exact body', () => {
    const body = '{"tags":["nav"]}';
    const headers = signedHeaders('secret', body, 1_800_000_000_999);
    const expected = createHmac('sha256', 'secret')
      .update(`1800000000.${body}`)
      .digest('hex');
    expect(headers).toMatchObject({
      'x-timestamp': '1800000000',
      'x-signature': `sha256=${expected}`,
    });
  });

  it('refreshes the old address too when a product moves', () => {
    const tags = productTags({ id: 'prd_1', slug: 'new' }, 'old');
    expect(tags).toEqual(
      expect.arrayContaining(['product-slug:new', 'product-slug:old']),
    );
  });
});
