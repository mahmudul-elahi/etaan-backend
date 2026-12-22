import { isStoreUrl } from '@src/core/store-api/store-controller.decorator.js';

describe('isStoreUrl', () => {
  it.each(['/api/cart', '/api/admin/orders?page=1', '/api/nothing', '/api/v'])(
    '%s is the storefront API',
    (url) => expect(isStoreUrl(url)).toBe(true),
  );

  it.each([
    '/api/v1/auth/otp/send',
    '/api/v1',
    '/api/health',
    '/api/health/storage',
    '/api/health?x=1',
    '/docs-json',
    '/apis/cart',
  ])('%s is not', (url) => expect(isStoreUrl(url)).toBe(false));
});
