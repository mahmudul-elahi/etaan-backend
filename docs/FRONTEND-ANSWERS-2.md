# Coupons, pictures, category sales, logo and stock: built

**For:** the frontend developer. **From:** the Etaan backend. **Date:** 28 December 2026.

This is the reply to "Etaan: new work for the backend". All five additions are built as you wrote them. We tested them
with your `bb4bcdf` and with `8ab093c`, the version that is live now. **They are not live yet.** Please keep
`promoTools`, `brand` and `stockTools` off until we tell you that they are.

## What we need from you

None of these holds up our release.

1. **Flash sale, pieces per customer:** your form allows up to 20, we accept 10 at most. 11 gives 422 `TOO_BIG` on
   `perCustomerLimit`. Please set `DISCOUNT_LIMITS.perCustomer` to 10, and change the text "Enter a number from 1 to
   20." in `admin-discounts.json`.
2. **Uploads:** we now also let staff with `promotions.create` or `promotions.edit` upload pictures. Your
   `staff-media.ts` still stops them. Please add both next to `settings.edit`.
3. **Category lists:** `categoryNames` also offers the collections "New in", "Best sellers" and "Sale". Their products
   change by themselves, so we refuse them with 422 for coupons, flash sales and the stock report. Please leave out
   `kind: "collection"` there.
4. **Photo library links:** pictures of coupons, flash sales and the logo come with `type: "content"`, because your
   schema knows only three types. `MediaUses.tsx` sends all of them to `/admin/content/home`. Please use the `id`:

   | `id`    | `label`             | Page                                |
   | ------- | ------------------- | ----------------------------------- |
   | `home`  | `Home page`         | `/admin/content/home`               |
   | `dsc_…` | `Coupon MEN20`      | `/admin/discounts/{id}`             |
   | `fls_…` | `Flash sale Winter` | `/admin/discounts/flash-sales/{id}` |
   | `store` | `Shop logo`         | `/admin/settings`                   |

## Your five questions

### 1. Can we build all five as written?

Yes, and they are built. "Details" below lists what your document left open.

### 2. A code falls below `minSpend`: what do you get?

Example: 10%, `minSpend` ৳2,000, a shirt for ৳1,000.

| What happens                                | Answer                                                            |
| ------------------------------------------- | ----------------------------------------------------------------- |
| Code entered with 1 shirt                   | 422 `CODE_MIN_SPEND`, `meta: { minSpend: { amount: 200000, … } }` |
| Code entered with 2 shirts                  | 200, `pricing.discount: { code, amount: 20000 }`                  |
| Back to 1 shirt                             | 200, `pricing.discount: null`, `warnings: []`                     |
| 2 shirts again                              | 200, the discount is back without entering the code again         |
| Checkout started with 1 shirt               | 200, `pricing.discount: null`                                     |
| Code stops working before the order is sent | 409 `PRICE_CHANGED`; the checkout then shows the total without it |

The code stays saved in the bag, but **the answer doesn't tell you that it is there**. When the last matching item
leaves the bag, the same happens: `discount: null`, and it comes back with a matching item.

### 3. Does a missing field in a `PATCH` keep the saved value?

**For the new fields, yes.**

| Field                           | Missing               | `null`              |
| ------------------------------- | --------------------- | ------------------- |
| `scope`                         | keeps the saved value | 422                 |
| `banner`, `logo`, `icon`        | keeps the saved value | removes the picture |
| `perCustomerLimit` (flash sale) | keeps the saved value | 422                 |

All other fields stay required, as before: a missing one gives 422 and nothing is saved. A missing `perCustomerLimit`
went back to 2 before; that is fixed. A new coupon without `scope` is for the whole shop.

### 4. How is the discount split for a refund?

By price, over the items the code counted for:

```text
share  = discount ÷ price of the items the code counted for
refund = price of the returned items × (1 − share), rounded down to whole Taka
```

An item the code didn't count for is refunded in full. Example: ৳300 off. Shirt ৳1,000, polo ৳500, and a cap on sale
for ৳800.

| Refund for | Code for all items | With `excludeSaleItems` | Code only for the shirt |
| ---------- | ------------------ | ----------------------- | ----------------------- |
| Shirt      | ৳869               | ৳800                    | ৳700                    |
| Polo       | ৳434               | ৳400                    | ৳500                    |
| Cap        | exchange only      | exchange only           | exchange only           |

### 5. Is `inStock` with or without held pieces?

**With them**, the same number as on the stock page. It goes down only when the order is placed:

| 10 pieces, a customer wants 3 | `inStock` |
| ----------------------------- | --------- |
| In the bag                    | 10        |
| Held in an open checkout      | 10        |
| Order placed                  | 7         |

## Details

### Coupons

```json
{
  "scope": {
    "type": "products",
    "ids": ["prd_073"],
    "products": [{ "productId": "prd_073", "name": "Wide-leg trousers" }]
  }
}
```

- **`CODE_NO_MATCH`** is a 422 without `meta` and doesn't count as a wrong guess. It also comes when all matching items
  are on sale and the code excludes those. For `all`, that case stays `CODE_INVALID`.
- **`minSpend` with `excludeSaleItems`:** matching sale items get no discount but count for `minSpend`, as before.
- **Refused with 422 on `scope`:** an unknown id, a collection, and `free_delivery` with products or categories.
- **Used codes:** `code`, `kind` and `value` stay locked. `scope` and `banner` can still change.
- **Categories:** if a category gets a new address, the code follows it.
- **Deleted products and categories** drop out of `ids`. A product that is restored from the bin is back in the code.
  If nothing is left, `ids` is empty and the code matches nothing, never the whole shop.
- **Refunds:** we save on each order line whether the code counted for it, so a refund stays right when staff change
  the coupon later. Orders from before are calculated as before.
- **Staff change the items of an order with a code:** items that were on it keep what they had. For new items, the
  coupon's `scope` of that moment counts. As before, `minSpend`, dates and limits aren't checked again.
- **Orders made by staff:** they can't enter a code there, only their own discount. That one stays on all items.
- **Reports:** `sales-by-product`, `-variant`, `-category` and `profit-by-product` take the discount off the matching
  items only. Older orders stay as they were.

### Pictures

- `GET /promotions/banners/active` can have `endsAt: null`. Codes that have reached `usageLimit` are left out. The code
  itself is never in the answer.
- **Flash sales have no page of their own:** `href` is `/c/sale` for every sale, so each picture opens that page.
- **A copy** keeps the picture and the scope.
- **Deleting:** a picture stays protected while its coupon or sale is in the bin.
- Banners and the home page take WebP uploads or files of your own (`/mock/…`), not PNG.

### Category in a flash sale

- `price` is the usual price, not a flash price. The products come in shop order.
- A product that is in another sale at the same time is refused when you save: 409 `OVERLAP`, as before.

### Logo and icon

- Both must be uploads (`/media/med_…`). The logo can be PNG or WebP, the icon only PNG, 512×512.
- We check the real file. A wrong one gives 422 on `logo` or `icon`.
- PNG files don't show up in the photo library, because products can't use them.

### Stock

- `POST /admin/stock/adjust` answers `{ "changed": 2 }`. `STOCK_CHANGED` has `meta.skuIds`, as in
  `POST /admin/stock/count`. The same `skuId` twice gives 422.
- `change` can be at most 10,000 up or down, the note at most 500 characters, as in your form.
- **The report has the same products as the stock page**, so no archived ones. Its `sold` total can be lower than
  `items` in `sales-by-product`.
- Rows with the fewest `daysLeft` come first. `daysLeft` is `null` when nothing was sold. Both `from` and `to` count,
  days after today don't.
- At most 1,000 rows, then `truncated: true`, as in the other reports.

**Activity log:** no new actions. `changes` has the new field names `scope`, `banner`, `logo` and `icon`.

## What we tested

| Test                                                                     | Result                                  |
| ------------------------------------------------------------------------ | --------------------------------------- |
| Your six tests for the new parts, in a browser, on our real backend      | 6 of 6 (names changed to our test data) |
| A guest orders with a code for "Men" and also has a women's item         | 20% off the men's item only             |
| 206 pages opened with all parts on                                       | no answer that your schemas refuse      |
| Your shop and staff tests with `bb4bcdf` and with `8ab093c`              | only the usual failures                 |
| Our answers before and after the update, on a database with orders in it | the same, plus the new fields           |

The usual failures need Google settings, open customer sign-in or your mock data.

## Going live

1. Our version goes live first. `8ab093c` keeps working with it.
2. Then your version goes live. We build it with `ADMIN_MODULES=all,promoTools,brand,stockTools`.
3. **Going back to `8ab093c` after that:** it doesn't know the new stock reasons. After the first stock change with one
   of them, its stock history page fails.

From your open points: `OVERVIEW_NEW_FIGURES=true` is set, and the live name is `Etaan`. Two-step sign-in for staff is
still off. It has to be on before the first real order.
