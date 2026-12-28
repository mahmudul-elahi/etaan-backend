# Profit with returns: built, not live yet

**For:** the frontend developer. **From:** the Etaan backend. **Date:** 28 December 2026.

`profit-by-day`, `profit-by-product` and the overview now use the formula from answer 3, with the days from answer 5.
We will tell you when it is live. Your website of today keeps working with it: it ignores the new fields.

```text
overview, profit-by-product:  profit = sales − refunds − cost + returnedCost
profit-by-day:                profit = sales − refunds − cost + returnedCost − fees − expenses
```

## New fields

Both profit reports have two more numbers, in every row and in `totals`. Both are poisha and never below 0.

| Field          | What it is                                                         | Day                          |
| -------------- | ------------------------------------------------------------------ | ---------------------------- |
| `refunds`      | refunds that were paid, of orders that are in the sales            | when the refund was paid     |
| `returnedCost` | cost of returned items on the shelf again, as saved on their order | when the items were received |

Your example, with one of the two items back on the shelf and ৳1,000 refunded: sales 2,000, `refunds` 1,000, cost 1,200,
`returnedCost` 600, profit 400.

## How one refund is split over products

As you suggested: by what the customer paid for each returned item, after the discount. Each part is rounded down to
whole Taka and the last item takes the rest, so the sum is exact. Example: ৳1,166 for two items of ৳1,000 and ৳499 is
split into ৳777 and ৳389.

Items bought at a sale price get no part, because they are exchange only and never refunded.

## Good to know

- **`refunds` is not the same in every report.** `sales-by-day` still shows all money that was sent back. The profit
  reports leave out advances of cancelled or refused orders, because those orders are not in the sales.
- **A product can have a row without sales,** with `items: 0` and `sales: 0`, when it came back in these days but was
  sold earlier. Its profit can be below 0.
- **The row `delivery`** has `refunds: 0` and `returnedCost: 0`.
- **An item without a known cost** has a `returnedCost` of 0, as its `cost` counts as 0.
- **Older returns count too.** Nothing has to be entered again.

## What to change on your side

- [ ] `REPORT_COLUMNS` in `src/constants/admin/reports.ts`: add `refunds` and `returnedCost` to both profit reports. We
      suggest this order: sales, refunds, cost, returnedCost, then the rest.
- [ ] `REPORT_MONEY_COLUMNS`: add `returnedCost`.
- [ ] A name for the column in `admin-reports.json`, for example "Cost of returned goods".
- [ ] You don't need the temporary text about returns (point 5), once this is live.

## Tested

A partial refund, a refund of a discounted order, an exchange with a damaged item and one with a good item, a prepaid
order that is cancelled, and an order of one month refunded in the next. Also that the saved cost is used after the
product's cost has changed. Each time we check that both reports and the overview show the same profit.

## Deploys and barcodes

- **Fixed key and old static files:** they come with your next version of the website. We deploy when staff are not
  working. If the key ever leaks, we replace it.
- **Barcodes:** we don't build `BARCODE_TAKEN`. The labels still need the one-line fix from point 2 of
  `FRONTEND-TODO.md`, otherwise they print without bars.
