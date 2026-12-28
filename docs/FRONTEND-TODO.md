# Etaan website: nothing left to change

**For:** the frontend developer. **From:** the Etaan backend. **Date:** 28 December 2026, third check.

Checked with website `8ab093c` and backend `cd841e1`. This replaces the earlier lists.

**The website and the backend match, and every point of our lists is done.** That includes the last two: the tab icon is
an "E", and a hidden page no longer shows "Open in the shop".

## Live since 28 December 2026, 16:31

- **Both new versions are on etaan.com.bd,** the backend first and then the website.
- **The fixed `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` is set,** and the static files of the version before are kept. From
  now on that is part of every website update.
- **Tabs that were open before the update keep working.** The fixed key is the one the version before already used, so all
  21 call ids stayed the same. We tried it with an open product page.

## Please leave as it is

- Google and Facebook sign-in stay off. The backend has no `/auth/oauth/…` calls yet.
- Keep the staff code page and the phone code screen. Both are switched off on the live site now, and may come back.

## For later

- The owner still has to send the logo. It replaces the text in `src/components/layout/header/Logo.tsx` and the tab icon.
- Cloudflare's statistics script is blocked by the Content-Security-Policy, so each live page logs one browser error.
- `src/lib/rate-limit/upstash-limiter.ts` logs nothing when Upstash fails. The live site doesn't use Upstash.

## What we checked

- **Staff calls:** all 140 calls that change something, sent through your own schemas to the backend. Both sides
  accepted every one.
- **Pages:** 195 addresses of the staff console and the shop, opened in a browser. No failed answer checks and no server
  errors.
- **This week's changes:** shop name, icon, labels without a barcode, a full bag, `refunds` and `returnedCost` on the
  screen and in the CSV, and open tabs during an update.
- **Your browser tests against the real backend:**

  | Tests                                   | Passed | Failed | Why they failed                                                  |
  | --------------------------------------- | ------ | ------ | ---------------------------------------------------------------- |
  | Shop, customer sign-in open             | 148    | 7      | need Google sign-in or Google Analytics                          |
  | Shop, customer sign-in closed (as live) | 129    | 26     | need the sign-in form, a phone code, Google sign-in or Analytics |
  | Staff console                           | 57     | 1      | needs the demo panel of your mocks                               |
  | Firefox, Safari, iPhone and Android     | 16     | 0      |                                                                  |

- **Your other tests, with your own test servers:** the 28 test files of the new staff pages (70 tests) and the tests on
  `next dev` (52 tests) pass.
- **Your own checks:** 956 unit tests, lint and the production build pass.
