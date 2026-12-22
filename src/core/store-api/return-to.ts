/** Only a path of the shop itself: never another site, so no link to us can lead away from it. */
export function safeReturnTo(value: unknown): string {
  if (typeof value !== 'string' || !/^\/(?!\/)/.test(value)) return '/';
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return '/';
  try {
    const { origin, pathname, search, hash } = new URL(value, 'http://shop');
    return origin === 'http://shop' ? `${pathname}${search}${hash}` : '/';
  } catch {
    return '/';
  }
}

/** Staff go to pages of the console only; its API isn't one. */
export function safeStaffReturnTo(value: unknown): string {
  const path = safeReturnTo(value);
  return /^\/admin(?:[/?#]|$)/.test(path) && !path.startsWith('/admin/api/')
    ? path
    : '/admin';
}

/** The sign-in page, which comes back to `returnTo` afterwards. */
export const customerLoginUrl = (returnTo: string, reason?: 'expired') =>
  `/login?${new URLSearchParams({ returnTo, ...(reason && { reason }) })}`;

export function staffLoginUrl(returnTo: string, reason?: 'expired') {
  const query = new URLSearchParams({
    ...(returnTo !== '/admin' && { returnTo }),
    ...(reason && { reason }),
  }).toString();
  return query ? `/admin/login?${query}` : '/admin/login';
}
