# Etaan website: four small fixes on the Activity page

**For:** the frontend developer. **From:** the Etaan backend. **Date:** 28 December 2026.

Your version `b59ca89` and the new backend (`e5d2783`) are live since 28 December 2026, 20:23, with
`ADMIN_MODULES=all,promoTools,brand,stockTools`. We checked them together before that. We opened about 200 pages, ran your shop and staff
tests, and tried the new parts by hand. **Everything matches except the Activity page (`/admin/activity`).** Nothing there
is broken, but staff can misread it. All four points are on your side, and none of them is urgent.

## 1. The "Kind" filter leaves out eleven kinds

`MODULE_KINDS` in `src/lib/admin/activity/activity-filters.ts` lists 8 kinds. `AUDIT_MODULE_ENTITIES` in
`src/constants/admin/activity.ts` has 19, and `entities` in `admin-activity.json` already has a name for each.

Missing in the filter: `payment`, `payout`, `courier`, `supplier`, `purchase`, `collection`, `expense`, `media`, `role`,
`task`, `message`. The page itself works: `/admin/activity?entity=supplier` shows the right entries.

**Please** take the kinds from `AUDIT_MODULE_ENTITIES`, so the two lists can't differ again.

While you are there:

- **Remove `refund` from the filter.** We never send it: refunds are logged under `return`, so "Refunds" is always empty.
  "Returns and refunds" would be a good name for `return`.
- **Add `checkout` and `report`.** We send both, and neither has a name yet: `checkout` is a call about an unfinished
  order, `report` is a downloaded report.

## 2. A change without values reads "empty → empty"

When both `before` and `after` are `null`, the field did change, but we leave out the values on purpose: they are personal
data or a cost. The page now shows `email: empty → empty`, as if nothing had happened.

**Please** show only that it changed when both are `null`, for example "Email: changed".

It happens with:

- `customer`: `name`, `email`, `note`
- `staff`: `name`
- `order`: `note`, `assignee`, and the customer's contact and address fields
- `product`: `cost`
- `task`: `text`, `dueAt`, `personId`

## 3. Two names are wrong for some kinds

`fields` has one name for each field, but the same field means different things:

| Field   | Kind                                | Shown now    | Should be             |
| ------- | ----------------------------------- | ------------ | --------------------- |
| `order` | `return`                            | Position     | Order (`ET-85336541`) |
| `title` | `flashSale`, `content`, `sizeGuide` | Search title | Name or title         |

`order` as "Position" is right for `category`, and `title` as "Search title" is right for `page-seo`.

**Please** let a kind have its own name for a field, and use `fields` for the rest.

## 4. Many fields have no name yet

They show as we send them, for example `endsAt` or `discountReason`. These are the fields without a name in
`admin-activity.json`:

| Kind                  | Fields                                                                                                                                                                           |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `order`               | `items`, `discount`, `discountReason`, `total`, `source`, `call`, `tags`, `assignee`, `note`                                                                                     |
| `return`              | `kind`, `method`, `amount`, `reason`, `restocked`, `exchangeOrder`                                                                                                               |
| `payment`             | `amount`, `method`, `reason`, `reversed`                                                                                                                                         |
| `payout`              | `expected`, `received`, `parcels`, `explanation`                                                                                                                                 |
| `discount`            | `code`, `kind`, `value`, `maxDiscount`, `minSpend`, `startsAt`, `endsAt`, `usageLimit`, `perPhoneLimit`, `excludeSaleItems`, `active`, `scope`, `banner`                         |
| `flashSale`           | `startsAt`, `endsAt`, `perCustomerLimit`, `items`, `banner`                                                                                                                      |
| `product`             | `category`, `ageGroup`, `lowStockThreshold`, `photos`, `details`, `care`, `modelInfo`, `publishAt`, `barcodes`, `cost`, `collection`, `reason`, and `stock navy / XL`            |
| `category`            | `path`, `seoTitle`, `seoDescription`, `imageMediaId`, `imageAlt`, `productsInFront`                                                                                              |
| `collection`          | `active`, `products`                                                                                                                                                             |
| `content`             | `text`, `active`, `sections`, `messages`, `href`, `label`, `top`, `columns`, `sale`                                                                                              |
| `sizeGuide`           | `diagram`, `measurements`                                                                                                                                                        |
| `setting`             | `phone`, `email`, `address`, `openingHours`, `facebook`, `instagram`, `youtube`, `tiktok`, `logo`, `icon`, `bin`, `vatPercent`, `freeShippingThreshold`, `codMaxAmount`, `items` |
| `courier`, `supplier` | `phone`, `trackingLink`, `feeInside`, `feeOutside`, `active`                                                                                                                     |
| `purchase`, `expense` | `pieces`, `day`, `amount`, `category`, `active`                                                                                                                                  |
| `staff`, `customer`   | `role`, `active`, `twoStep`, `email`, `tags`, `note`                                                                                                                             |
| `task`, `message`     | `text`, `dueAt`, `personId`, `done`                                                                                                                                              |
| `checkout`            | `result`                                                                                                                                                                         |

Three kinds of names are made from data: `stock <colour> / <size>` in `product`, `<zone> name`, `<zone> fee` and
`<zone> days` in `setting`, and the permissions of a role (`orders.view`) in `role`. The first word is enough for the stock
one; the others can stay as they are.

## What we changed on our side

The values themselves were hard to read too. That was our mistake. It is fixed, also for old entries, and live since
28 December 2026. **You don't have
to change anything for it**, the shape is the same:

| Value                        | Before                     | Now                     |
| ---------------------------- | -------------------------- | ----------------------- |
| Money                        | `196900`                   | `৳1,969`                |
| Time                         | `2027-01-26T13:56:00.444Z` | `Jan 26, 2027, 7:56 PM` |
| Yes and no                   | `true`, or empty           | `yes`, `no`             |
| Value of a discount code\*   | `10`                       | `10%`                   |
| Own role of a staff member\* | `role_27105c…`             | its name                |
| Products of a collection\*   | `prd_073, prd_039`         | their names             |

\* Only in new entries.

So please show `before` and `after` as they come, as you do now.
