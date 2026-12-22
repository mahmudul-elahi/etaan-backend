# Frontend: remove the `/api` folders

For `etaan-frontend`, checked against `f30d2eb`. Paths are in that project.

The backend now does everything `src/app/api` and `src/app/admin/api` did: cookies, sign-in renewal,
checking where a request comes from, limits, photo uploads, the CSV download. Both folders can go.

**The addresses in the browser stay the same.** `/api/...` and `/admin/api/...` are passed on to the
backend instead of being answered by Next.js, so hooks, services, links and cookie names don't change:

| The browser calls   | The backend gets    |
| ------------------- | ------------------- |
| `/api/cart`         | `/api/cart`         |
| `/admin/api/orders` | `/api/admin/orders` |

Don't call the backend's own address from the browser: its cookies would then belong to another site,
and signing in would not work.

Pages rendered on the server don't change either: they keep using `BACKEND_API_URL` with
`STOREFRONT_API_KEY`.

These steps were tried on a copy of the website: it builds, passes lint and types, and its browser
tests for the shop and the admin pass against the backend, directly and behind nginx. The exceptions
are under [Tests](#6-tests).

**Before you start:** the backend you use must have this change too. If `/api/time` in the browser
answers 403 `Unknown caller.`, it is still the old one.

## 1. Delete

```bash
git rm -r src/app/api src/app/admin/api src/lib/api-handlers src/lib/api-proxy \
  src/types/api-handlers src/types/api-proxy

git rm src/config/auth/cookies.ts src/config/security/bot-protected-routes.ts \
  src/constants/security/rate-limits.ts src/lib/admin/admin-cookies.ts \
  src/lib/admin/products/csv-safe.ts src/lib/admin/products/products-csv.ts \
  src/lib/admin/staff-headers.ts src/lib/auth/auth-forward-headers.ts \
  src/lib/auth/backend-auth-headers.ts src/lib/auth/clear-auth-cookies.ts \
  src/lib/auth/oauth-login-url.ts src/lib/auth/oauth-redirect-origin.ts \
  src/lib/auth/oauth-redirect-uri.ts src/lib/auth/oauth-tx-cookie.ts \
  src/lib/auth/read-auth-cookies.ts src/lib/auth/set-auth-cookies.ts \
  src/lib/cache/catalog-tags.ts src/lib/cart/empty-cart.ts src/lib/catalog/moved-category.ts \
  src/lib/rate-limit/noop-limiter.ts src/lib/rate-limit/rate-limiter.ts \
  src/lib/rate-limit/upstash-limiter.ts src/lib/security/bot-check.ts \
  src/lib/security/is-same-origin.ts src/types/admin/category-call.ts \
  src/types/admin/order-call.ts src/types/api/auth-backend.ts src/types/cache/catalog-tags.ts \
  src/types/security/bot-check.ts src/types/security/rate-limit.ts

npm uninstall botid @upstash/ratelimit papaparse @types/papaparse
```

Keep these, which look related but are still used: `src/lib/rate-limit/client-ip.ts`,
`src/lib/security/verify-signature.ts`, `src/lib/cache/refresh-tags.ts`,
`src/lib/cache/is-immediate-tag.ts`, `src/validations/api/revalidate-schema.ts`, and the package
`@upstash/redis` (the mock store).

## 2. Pass the calls on: `next.config.ts`

Add this next to `redirects()`:

```ts
  // The browser's calls go to the backend on our own address, so its cookies are ours. In production
  // nginx does this before Next.js is asked; these lines do it for `next dev` and `next start`.
  async rewrites() {
    const backend = env.BACKEND_API_URL;
    if (!backend) return [];
    return [
      { source: "/admin/api/:path*", destination: `${backend}/admin/:path*` },
      { source: "/api/:path*", destination: `${backend}/:path*` },
    ];
  },
```

BotID only worked on Vercel, together with the deleted handlers. Remove its import, and change the
last line to:

```ts
export default nextConfig;
```

In `src/instrumentation-client.ts`, remove `initBotId(...)`, its comment and the two imports it needs.
Keep `config({ jitless: true })`.

## 3. The one route that stays: `src/app/revalidate/route.ts`

When staff change a product, the backend tells the website to read its pages again. Only Next.js can
empty its own cache, so this route can't move. It is not under `/api` any more:

```ts
import type { NextRequest } from "next/server";

import { env } from "@/config/env";
import { isImmediateTag } from "@/lib/cache/is-immediate-tag";
import { refreshTags } from "@/lib/cache/refresh-tags";
import { verifySignature } from "@/lib/security/verify-signature";
import { revalidateRequestSchema } from "@/validations/api/revalidate-schema";

const MAX_BODY = 8_192;

const refuse = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status });

const parseJson = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

// Backend → website: "these pages changed, read them again" (D-153). The only route the website
// keeps, because only Next.js can empty its own cache. Signed with REVALIDATE_SECRET.
export async function POST(request: NextRequest) {
  const secret = env.REVALIDATE_SECRET;
  if (!secret) return refuse(404, "NOT_FOUND", "Not found.");
  const raw = await request.text();
  const signed =
    raw.length <= MAX_BODY &&
    verifySignature(
      secret,
      request.headers.get("x-timestamp"),
      raw,
      request.headers.get("x-signature"),
    );
  if (!signed) return refuse(401, "UNAUTHENTICATED", "Invalid signature.");
  const parsed = revalidateRequestSchema.safeParse(parseJson(raw));
  if (!parsed.success) {
    return refuse(422, "VALIDATION_FAILED", "Invalid request.");
  }
  // Content tags can't be expired at once (D-265).
  if (parsed.data.immediate && !parsed.data.tags.every(isImmediateTag)) {
    return refuse(
      422,
      "IMMEDIATE_NOT_ALLOWED",
      "Only price, stock and existence tags.",
    );
  }
  refreshTags(parsed.data.tags);
  return new Response(null, { status: 204 });
}
```

In `src/config/routes/route-patterns.ts`, add it to `ROOT_PATHS`; without this `proxy.ts` answers 404:

```ts
  "api",
  // The backend's signed cache refresh (src/app/revalidate).
  "revalidate",
```

Keep `"api"` there. The entry `"149e9513-…"` was BotID's and can go.

## 4. Fix: staff are signed out after 15 minutes

This bug was there before. A staff sign-in should renew itself, but the website asks at
`/api/admin/auth/refresh` instead of `/admin/api/auth/refresh`. The first click after 15 minutes
therefore ends on the sign-in page.

Save this as `refresh.diff` and run `git apply refresh.diff`, or make the same changes by hand:

```diff
diff --git a/src/lib/admin/http/staff-refresh-once.ts b/src/lib/admin/http/staff-refresh-once.ts
--- a/src/lib/admin/http/staff-refresh-once.ts
+++ b/src/lib/admin/http/staff-refresh-once.ts
@@ -16,7 +16,7 @@ async function run() {
     // Another tab renewed the session while we waited: its new cookies are ours too.
     const now = readStaffStamp();
     if (before !== null && now !== null && now > before) return true;
-    return callRefresh(REFRESH_RETRY_DELAYS_MS, "/admin/auth/refresh");
+    return callRefresh(REFRESH_RETRY_DELAYS_MS, "/admin/api");
   });
 }

diff --git a/src/lib/http/refresh/refresh-call.ts b/src/lib/http/refresh/refresh-call.ts
--- a/src/lib/http/refresh/refresh-call.ts
+++ b/src/lib/http/refresh/refresh-call.ts
@@ -4,12 +4,12 @@ import { requestInterceptor } from "@/lib/http/request-interceptor";
 import { waitUnlessAborted } from "@/lib/http/retry-policy";

 // Its own instance, without the response interceptor: the refresh call is never bucketed.
-const refreshHttp = createHttpClient("/api");
+const refreshHttp = createHttpClient(undefined);
 refreshHttp.interceptors.request.use(requestInterceptor);

-const statusOf = async (path: string) => {
+const statusOf = async (path: string, baseURL: string) => {
   try {
-    return (await refreshHttp.post(path)).status;
+    return (await refreshHttp.post(path, undefined, { baseURL })).status;
   } catch {
     return 0;
   }
@@ -17,13 +17,13 @@ const statusOf = async (path: string) => {

 // POST /api/auth/refresh (§12.6): 2xx → true. 401/403 (refresh token invalid or expired) → false
 // at once, no retry. Network errors and 5xx retry after 0.5, 1 and 2 s, then give up.
-// The admin host uses the same call for staff sessions (path /admin/auth/refresh, plan 16 §3).
+// The admin host uses the same call for staff sessions (baseURL "/admin/api", plan 16 §3).
 export async function callRefresh(
   delays: readonly number[] = REFRESH_RETRY_DELAYS_MS,
-  path = "/auth/refresh",
+  baseURL = "/api",
 ): Promise<boolean> {
   for (let attempt = 0; ; attempt += 1) {
-    const status = await statusOf(path);
+    const status = await statusOf("/auth/refresh", baseURL);
     if (status >= 200 && status < 300) return true;
     const retriable = status === 0 || status >= 500;
     const delay = delays[attempt];
```

## 5. Settings

Website, `.env.local`:

```bash
MOCK_BACKEND=false
BACKEND_API_URL=<the backend's address, ending in /api>
STOREFRONT_API_KEY=<the same as in the backend>
REVALIDATE_SECRET=<the same as in the backend, another value than the key>
SHOP_HOST=localhost:3000
NEXT_PUBLIC_SITE_URL=http://localhost:3000
```

- **`STOREFRONT_API_KEY` is needed everywhere now,** also in development. It is how the backend tells
  the website's server from a browser; without it on the backend nobody can sign in. It must never
  reach the browser, so no `NEXT_PUBLIC_`.
- **Use port 3000 in development.** The backend accepts changes only from addresses it knows. For any
  other address, add it to `STOREFRONT_ORIGINS` in the backend, or every button answers 403.
- **Moved to the backend's `.env`:** `ORDERS_OPEN`, and the limits for codes (`OTP_*`) and requests,
  with values of its own. The website's `ORDERS_OPEN`, `OTP_DAILY_BUDGET`, `OTP_GLOBAL_PER_HOUR`,
  `OTP_EMAIL_DAILY_BUDGET` and `OTP_EMAIL_GLOBAL_PER_HOUR` do nothing any more; remove them from
  `src/config/env-fields.ts`, with their rules and the production rule for Upstash in
  `src/config/env-rules.ts`.
- **`ADMIN_IP_ALLOWLIST` is needed in both:** the website checks it for pages, the backend for calls.

### Mocks

With `MOCK_BACKEND=true` pages still show, but every call from the browser (bag, sign-in, search, the
admin) fails: the mock was behind the deleted routes. Develop against a backend: the test server, or
the backend on your own PC (its README, "Storefront API").

## 6. Tests

`next build` checks the types of the tests too, so it fails until the tests of the deleted code are
gone:

```bash
git rm tests/unit/auth/oauth-redirect-origin.test.ts \
  tests/unit/security/{account,checkout,newsletter,revalidate}-handler*.test.ts \
  tests/unit/security/auth-{action-handlers,otp-verify-handler,session-handlers}.test.ts \
  tests/unit/security/oauth-{callback,start}-handler.test.ts \
  tests/unit/security/refresh-redirect-handler.test.ts \
  tests/unit/security/{orders-paused,otp-global-limits,upstash-outage}.test.ts
```

Six more files are only partly about deleted code. Remove those imports and tests, keep the rest:
`tests/unit/admin/products-list-helpers.test.ts`, `tests/unit/auth/oauth-helpers.test.ts`,
`tests/unit/cache/catalog-tags.test.ts`, `tests/unit/data/api-proxy-helpers.test.ts`,
`tests/unit/data/backend-headers.test.ts`, `tests/unit/security/signature-origin.test.ts`.

The browser tests (`npm run test:e2e`) and Lighthouse start the website with the mock, also in
`.github/workflows`. They need a backend now:

- Start it with an empty, seeded database for each run, and with `STAFF_DEV_CODE`.
- `/demo/mailbox` and the staff demo panel are the mock's. Read sign-in codes from the backend's log,
  and use `STAFF_DEV_CODE` as the staff's second step (`tests/helpers/demo-mailbox-e2e.ts`,
  `otp-api-e2e.ts`, `admin-e2e.ts`).
- Tests tagged `@dev-only` use the mock's `x-mock-fault`, and `created-items.spec.ts` its stub server.
- `revalidate.spec.ts` and `created-items.spec.ts` call `/api/revalidate`; it is `/revalidate` now.
- `api-proxy.spec.ts` and `admin-isolation.spec.ts` expect 404 for `/api/orders` and
  `/api/admin/auth/me`. The backend answers 401.
- The backend's limits are on: at most 5 staff sign-ins per email in 15 minutes, for example. Clear its
  Redis between runs.

## 7. On the server: nginx

One address for both. The website runs on port 3000, the backend on 4600:

```nginx
client_max_body_size 5m;   # product photos

proxy_http_version 1.1;
proxy_set_header Host $http_host;
proxy_set_header X-Forwarded-For $remote_addr;
proxy_set_header X-Forwarded-Proto $scheme;

location /api/v1/    { return 404; }   # not part of the shop
location /api/admin/ { return 404; }   # the admin uses /admin/api/
location /api/       { proxy_pass http://127.0.0.1:4600; }
location /admin/api/ { proxy_pass http://127.0.0.1:4600/api/admin/; }
location /           { proxy_pass http://127.0.0.1:3000; }
```

Keep the `rewrites()` from step 2 there too: the website's server uses them for `next/image` and for
checking whether a page exists.

In the backend's `.env`: `STOREFRONT_URL=https://<your domain>`, both secrets, and
`TRUST_PROXY=loopback,uniquelocal`.

## What does not exist

- **Google and Facebook sign-in.** The backend has no `/api/auth/oauth/...`. Leave
  `OAUTH_GOOGLE_ENABLED` and `OAUTH_FACEBOOK_ENABLED` off, or the buttons lead to a 404.
- **A check for bots.** The backend limits how often one address may ask. BotID has no replacement yet.

## Check at the end

1. `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` pass, and
   `ls src/app/api src/app/admin/api` finds nothing.
2. Sign in as a customer, reload `/account`, sign out. In the browser's tools, `at` and `rt` are
   `HttpOnly`, and no answer under Network contains a token.
3. Put something in the bag and place an order.
4. Sign in as staff, delete the cookie `__Secure-adm_at`, then switch the theme: you stay signed in.
5. Upload a product photo and download the product list.
6. Change a product's price in the admin: the shop shows it after a few seconds. The backend needs
   `STOREFRONT_URL` for this, and it must be able to reach that address, so not when the website runs on
   your PC and the backend on the test server.
