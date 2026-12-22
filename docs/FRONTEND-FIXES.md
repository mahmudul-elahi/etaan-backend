# Frontend: what is left to fix or decide

Checked on 22 December 2026 against `etaan-frontend` at `f30d2eb` and its
`docs/BACKEND-HANDOFF.md`. The storefront's own browser tests were run against this backend, with
the shared key on. Paths are in `etaan-frontend`.

**First do [FRONTEND-NO-API-FOLDER.md](FRONTEND-NO-API-FOLDER.md)**, which removes the website's `/api`
folders. The list below assumes it is done.

The backend follows the handoff; there are no known differences. The shared key, the visitor's
address, the user agent, the size filter, codes asked for again, bulk "Change category" and photo
uploads all work together.

## Bugs

Both also happen with the storefront's own mock.

1. **A bulk action's message can go missing.** Publish every product of a filtered list (say
   `?status=archived`): the list is then empty, `ProductsTable` disappears, and "2 products updated."
   goes with it, because the message is kept in `src/hooks/admin/products/use-product-bulk.ts`. The
   products are updated. The mock hides this behind its delay: set `MOCK_LATENCY_MIN_MS=0` and
   `MOCK_LATENCY_MAX_MS=1`, and `admin-products-bulk.spec.ts` fails about every second time. Keep the
   message outside the table, or show it as a toast.
2. **Refreshing a content page logs an error.** After `POST /revalidate` with `page:about`, the
   next visit to `/about` logs `NEXT_STATIC_GEN_BAILOUT` for `/[page]`. The page still answers 200.
   `src/app/(shop)/[page]/page.tsx` reads `params` outside `<Suspense>`; decision D-270 fixed the same
   thing for `/p/[slug]` and `/c/[...slug]`.

## Needed for the VPS

The website and the backend will run on one VPS instead of Vercel. Some checks in the website only
work on Vercel: the code looks at `VERCEL_ENV`, which isn't set on a VPS.

3. **There is no bot check.** BotID only ran on Vercel. A check that works on any server, such as
   Cloudflare Turnstile, needs work on both sides: the widget on the website for sending a sign-in
   code, starting a checkout, the checkout code, placing an order and staff sign-in (with
   `https://challenges.cloudflare.com` in `script-src` and `frame-src` in `src/config/next/csp.ts` and
   in the admin's own policy), and the check of its answer in the backend. Until then the backend's
   limits per address, bag and account, and its daily SMS budget, are the protection.
4. **The checks of the settings are off.** `src/config/env-rules.ts` calls it production only when
   `VERCEL_ENV` is `production`. On the VPS the site also starts with `MOCK_BACKEND=true`, which shows
   the demo pages and demo staff logins, or without the shared key. Use a setting of
   your own, such as `APP_ENV=production`, there and wherever the demo is switched on
   (`src/lib/demo/is-demo-enabled.ts`).
5. **The visitor's address can be faked** when nginx adds to `X-Forwarded-For` instead of replacing it:
   `src/lib/rate-limit/client-ip.ts`, used for the staff allowlist, trusts the first address in it. The
   nginx settings in FRONTEND-NO-API-FOLDER.md replace it. With Cloudflare in front, nginx first has
   to restore the real address (`real_ip_header`).

Website settings, when it runs directly on the VPS (not in Docker):

```bash
MOCK_BACKEND=false
BACKEND_API_URL=http://127.0.0.1:4600/api
SHOP_HOST=<your domain>
NEXT_PUBLIC_SITE_URL=https://<your domain>
STOREFRONT_API_KEY=<the same as in the backend>
REVALIDATE_SECRET=<the same as in the backend, and not the key above>
```

The backend listens only on `127.0.0.1:4600`; it needs no address of its own in nginx. Start it before
`npm run build`, because the build reads its pages from it. In the backend, set `STOREFRONT_URL` to
`https://<your domain>`.

## Before launch

6. **Placeholder content:** help and policy texts, size guides and product pictures are samples.
7. **No screens yet** for staff accounts, the home page, content pages, announcements, delivery fees,
   checkout rules, flash sales, colours or size guides, nor for a product's details, care and model
   information. Staff are managed with `npm run staff` in the backend; the rest changes in the
   database.
