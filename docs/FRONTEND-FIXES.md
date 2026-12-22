# Frontend: what is left to fix or decide

Checked on 22 December 2026 with `etaan-frontend` at `32c580d`: its own browser tests against this backend, then the
website and the backend together on a server behind nginx and Cloudflare. Paths are in `etaan-frontend`.

Ordering, tracking, customer sign-in, the staff console and photo uploads all work together. There are no
known differences in the API. Your fixes for the bulk message, the staff sign-out after 15 minutes and
`APP_ENV=production` are in; thank you.

## To do

1. **Skip the code page while two-step sign-in is off:** [FRONTEND-2FA.md](FRONTEND-2FA.md).
2. **The shop is still called "Brand".** `name` in `src/config/site/site.ts` shows in the header and on the staff
   sign-in page.

## To look into

3. **An error in the website's log,** seen twice, once on a PC and once on the server:
   `Route "/[page]": Next.js encountered uncached or runtime data during prerendering`
   (`NEXT_STATIC_GEN_BAILOUT`). Both times staff specs were running. The pages that were opened loaded, and it
   didn't come back when the same specs ran again. Opening unknown addresses doesn't cause it.
4. **The website's limits can be off without a sign of it.** `src/lib/rate-limit/upstash-limiter.ts` lets every
   request through when the store answers with an error, and logs nothing. That happened with a plain Redis
   behind an Upstash-compatible proxy: it refuses the line `#!lua flags=allow-key-locking` that
   `@upstash/ratelimit` puts at the start of its scripts. The server now removes that line, and the limits
   work. Please log the error in the `catch`, so that a next time is noticed.
5. **Cloudflare's statistics script is blocked** by the Content-Security-Policy
   (`https://static.cloudflareinsights.com/beacon.min.js`). It does no harm, but logs an error in the browser on
   the shop's pages. Either Web Analytics is switched off in Cloudflare, or `src/config/next/csp.ts` allows it.

## Before launch

6. **Placeholder content:** products, their pictures, help and policy texts and size guides are samples. Search
   engines are kept out with `SEARCH_INDEXING=false` until the real content is in.
7. **No screens yet** for staff accounts, the home page, content pages, announcements, delivery fees,
   checkout rules, flash sales, colours or size guides, nor for a product's details, care and model
   information. Staff are managed with `npm run staff` in the backend; the rest changes in the
   database.
