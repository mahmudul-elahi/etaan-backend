# Etaan website: what to change

**For:** the frontend developer. **From:** the Etaan backend. **Date:** 28 December 2026.

Checked with website `3116da3` and backend `ccb0841`, the two versions that are live on etaan.com.bd. This list
replaces the to-do lists in our earlier files. Paths are in `etaan-frontend`.

The website and the backend work together: there is no call to add, rename or remove. Three things need fixing,
two are small.

| #   | What                                                | Who notices         | Size         |
| --- | --------------------------------------------------- | ------------------- | ------------ |
| 1   | The shop is called "Brand"                          | every customer      | small + logo |
| 2   | Product labels print without a barcode              | staff               | one line     |
| 3   | Open tabs stop working when a new version goes live | customers and staff | small        |
| 4   | A full bag only says "That didn't work"             | few customers       | one text     |
| 5   | Reports don't say that refunds are not in "Profit"  | owner and admins    | one text     |

## Fix first

### 1. The shop is called "Brand"

`src/config/site/site.ts` still has `name: "Brand"`. It is live in the logo, page titles, the footer
("© 2026 Brand"), shared links, `llms.txt` and the staff sign-in page.

- [ ] Set `name: "Etaan"`.
- [ ] Replace the text logo (`src/components/layout/header/Logo.tsx`) and the tab icon (`src/app/icon.svg`, now a
      letter B) when the owner has sent the logo.

Good to know: staff can change the shop's name under Settings, and `GET /content/store` returns it. Printed slips and
labels use that name, the places above don't. So a change in Settings shows only on paper. If you want one name
everywhere, read it from `getStoreDetails()` in those places too.

### 2. Product labels print without a barcode

For a colour and size without a barcode, the backend sends `barcode: ""`. The website falls back to the SKU code only
when the field is missing, so it prints an empty code. On the live shop none of the 1,800 colour and size
combinations has a barcode, so this affects every label.

- [ ] In `src/lib/admin/products/label-list.ts`:

```diff
-      code: barcode ?? skuId(id, colour, size),
+      code: barcode || skuId(id, colour, size),
```

- [ ] Add a field for the barcode to the product editor. Staff can't enter one anywhere today. The backend takes it as
      `stock[].barcode` in `POST` and `PATCH /admin/products`, or as `changes[].barcode` in
      `PATCH /admin/products/{id}/stock`: up to 20 characters, no spaces, `""` removes it.

We tested the one-line change with your `labelList`: with `""` it now returns the SKU code.

### 3. Open tabs stop working when a new version goes live

Next.js gives every Server Function a new id in each build, and all browser calls go through `callShop` and
`callStaff`. After a deploy, a tab that was already open calls ids that no longer exist.

We tried it with two builds of the same code. In the open tab, "Add to bag" says "That didn't work. Try again."
each time, until the customer reloads the page. The staff console uses the same adapter, so saving a form there would
fail too. The live log already has one such error ("Failed to find Server Action").

**On our side:** from the next deploy we will build the website with a fixed `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`. In our
test all 21 ids then stayed the same, and the open tab kept working.

**On your side,** for the cases the key doesn't cover, such as a renamed or moved function:

- [ ] Add `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` to `.env.example`, with a note: needed for the build, 32 random bytes in
      base64 (`openssl rand -base64 32`), secret, always the same value.
- [ ] Recognise the error in `src/lib/http/server-function-adapter.ts`:

```diff
+import { unstable_isUnrecognizedActionError } from "next/navigation";
 …
       if (isCancel(error) || error instanceof AxiosError) throw error;
+      // A new version went live while this tab was open: only a reload gets its functions.
+      if (unstable_isUnrecognizedActionError(error)) window.location.reload();
       throw new AxiosError("Network Error", "ERR_NETWORK", config);
```

In the shop this works: the first click reloads the page, the second one adds to the bag. **Don't reload by itself in
the staff console,** because staff would lose what they typed. Show a message there instead, such as "The site was
updated. Copy your text, then reload the page."

## Small

### 4. A full bag only says "That didn't work"

A bag holds 30 different items. The next one gets 409 `CART_FULL`, which the website doesn't know.

- [ ] Add a text for `CART_FULL` in `src/components/features/cart/AddToBagButton.tsx` and `QuickAddSheetView.tsx`, for
      example "Your bag is full. Remove an item to add another."

### 5. Reports don't say that refunds are not in "Profit"

`profit` follows the formula in your file, which leaves refunds out. After a refund the figure is too high, and nothing
on the screen says so.

- [ ] Add a sentence next to `noCost` in `src/messages/en/admin-reports.json`, and a hint at "Gross profit" in the
      overview, for example "Refunds are not taken off."

If you would rather have refunds taken off, tell us. That is a change in the backend.

## Please leave as it is

- **Google and Facebook sign-in stay off** (`OAUTH_GOOGLE_ENABLED`, `OAUTH_FACEBOOK_ENABLED`). The backend has no
  `/auth/oauth/…` calls yet.
- **Keep the staff code page and the phone code screen.** Both are switched off now. The staff code comes back
  before real orders start, the phone code may when there is an SMS account.
- **`supportPhone: null` is fine.** The phone number now comes from Settings.

## Optional

- Cloudflare adds its statistics script to every page, and the Content-Security-Policy blocks it. Customers notice
  nothing, but each page logs an error in the browser. It goes away when Web Analytics is switched off in Cloudflare,
  or when `src/config/next/csp.ts` and `admin-csp.ts` allow `https://static.cloudflareinsights.com`.
- `src/lib/rate-limit/upstash-limiter.ts` lets every request through when Upstash answers with an error, and logs
  nothing. The live site doesn't use Upstash. If you use it again, log the error in the `catch`.

## What we checked

- **Calls:** every backend address the website calls exists, except the Google and Facebook ones above. Of the 80 error
  codes we found in the backend, the website doesn't know four: `CART_FULL` (see 4), and `CART_EMPTY`, `BUILT_IN` and
  `CONFLICT`, where your general message is enough.
- **Answers:** on 26 December we ran all 140 calls of the new staff parts that change something against the backend, and
  your code accepted every answer. The website's code has not changed since then, only its tests.
- **Live site:** no failed answer checks in the website's log and no server errors in the backend's log since the last
  deploy, about 39 hours. 13 pages opened on desktop and phone sizes, with no browser error except Cloudflare's script.
  No dead links on 173 addresses.
- **Your own checks,** on a clean install: 953 unit tests, lint and types pass, and `npm audit` finds nothing. We did not
  run the browser tests again.
