/** What is under /api without being for the storefront: the versioned API and the health checks. */
const NOT_STORE = /^\/api\/(v\d+|health)([/?]|$)/i;

/**
 * Whether a URL belongs to the storefront API, for code that only sees the request: everything
 * under /api but /api/v1 and /api/health, so an unknown path is answered in its contract too.
 */
export const isStoreUrl = (url: string) =>
  /^\/api\//i.test(url) && !NOT_STORE.test(url);

/** Whether this is the staff's part of it. */
export const isStaffUrl = (url: string) => /^\/api\/admin([/?]|$)/i.test(url);
