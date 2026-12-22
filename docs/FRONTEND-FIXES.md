# Frontend: what is left to fix or decide

Checked on 22 December 2026 against the updated handoff (`plan.md`, next to this repository) and
`etaan-frontend` at `c089bca`. The code that goes with the updated handoff wasn't pushed yet, so
what it says about the storefront is taken from the handoff. Paths are in `etaan-frontend`.

The backend follows the updated handoff; there are no known differences.

## To test once the new storefront is pushed

The handoff says these are done:

- the shared key (`x-storefront-key`) on every call, and the visitor's address on customer calls;
- the browser's user agent on staff calls, for the audit log;
- sizes in the listing filter keep their capitals (`src/lib/params/listing/parse-code-list.ts` still
  turns them into small letters at `c089bca`, which drops the filter on category pages);
- the newsletter form is switched off;
- photos through `PUT /admin/media/{id}/upload` and `GET /media/{id}`.

## Worth changing

1. **Going back from the code screen.** A second code within 60 seconds is a 429, as the handoff
   asks. A customer who goes back, or reloads the payment page, and asks again then reads "Too many
   tries. Please wait a few minutes", although the code they were just sent still works. Better:
   when a code went to this number or email less than 60 seconds ago, open the code step again
   without asking for a new one.
2. **Bulk "Change category" offers Boys, Girls and Baby.** Those are age groups, which the backend
   refuses with a 422. In `src/components/pages/admin-products/ProductsData.tsx` the bulk dialogs
   should get `options.data.editorCategories` instead of `options.data.categories`.
3. The 4 KB body limit in `src/lib/api-proxy/read-json-body.ts` is tight for bulk actions: 100 ids
   of about 30 characters are already over 3 KB.

## Before launch

4. **Settings the live site needs:** `STOREFRONT_API_KEY` and `REVALIDATE_SECRET` (each the same on
   both sides, and two different values), the Upstash limits and the code budgets.
5. **Placeholder content:** help and policy texts, size guides and product pictures are samples.
6. **No screens yet** for staff accounts, the home page, content pages, announcements, delivery fees,
   checkout rules, flash sales, colours or size guides, nor for a product's details, care and model
   information. Staff are managed with `npm run staff` in the backend; the rest changes in the
   database.
