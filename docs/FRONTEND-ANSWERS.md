# Answers about profit, barcodes, deploys and settings

**For:** the frontend developer. **From:** the Etaan backend. **Date:** 28 December 2026.

We read the code of `ccb0841` and ran your examples: profit and barcodes against the real API on a test database,
deploys with two builds of your `3116da3` in a browser. Nothing has been changed yet.

**Your questions changed two points of `FRONTEND-TODO.md`:**

- **Point 5 (profit):** refunds alone are not the whole problem. Returned items and exchanges count wrongly too. We
  suggest fixing it in the backend, see 3.
- **Point 3 (deploys):** a fixed key is not enough. We also have to keep the old static files, see 13.

## Profit

Your example: two items at ৳1,000, cost ৳600 each, without delivery fee, courier fee and expenses.

| Case                             | sales | cost  | refunds | profit today | what it should be |
| -------------------------------- | ----- | ----- | ------- | ------------ | ----------------- |
| Before                           | 2,000 | 1,200 | 0       | 800          | 800               |
| One back, on the shelf again     | 2,000 | 1,200 | 1,000   | **800**      | 400               |
| One back, damaged                | 2,000 | 1,200 | 1,000   | **800**      | −200              |
| Both back, on the shelf again    | 2,000 | 1,200 | 2,000   | **800**      | 0                 |
| Whole parcel refused at the door | 0     | 0     | 0       | 0            | 0                 |

`refunds` is a column of its own in the report `sales-by-day`. Today it changes no other figure.

**1. When does an order become "returned"?**
Neither with one item nor with all. A return case never changes the order: it stays `delivered`, also when everything
came back. `returned` is only for a parcel that never reached the customer: `shipped` → `delivery_failed` →
`returned`, set by staff. Then the whole order leaves sales and cost. Cancelled orders are left out too.

**2. The figures before and after?**
See the table. With one or both items back, sales, cost and profit stay as they were.

**3. How would you avoid counting a returned order twice?**
Only refunds of orders that are still in sales would be taken off. A refused or cancelled order that was paid in
advance has sales of 0 already, but its repaid money is in `refunds`. Taking that off as well would count it twice.

Our suggestion:

```text
profit = sales − refunds of orders that are in sales
       − cost + cost of returned items that are back on the shelf
       − courier fees − expenses
```

It gives the last column of the table. Taking off only the refunds would be wrong as well: with one item back on the
shelf, it gives −200 instead of 400.

**4. Is the cost taken out when an item goes back into stock?**
No, only the stock goes up. If it is damaged, the stock stays the same as well. The cost is saved on the order line
when the order is made. Each return line has `restocked`, so the backend can tell the two cases apart.

**5. Which day changes?**
Today a refund changes the profit of no day. Sales and cost count on the day of the order, `refunds` on the day the
money was sent. An order that is cancelled or refused later disappears from the day it was placed.
We suggest: a refund counts on the day it is paid, the cost of a returned item on the day it is received. Then old
months stay as they are.

**6. Do unconfirmed or undelivered cash-on-delivery orders count?**
Yes, both, in sales and in profit, from the moment the order is placed. They drop out when they are cancelled or
`returned`. `delivery_failed` still counts. The courier fee counts once the parcel is shipped, also if it comes back.

**7. How does an exchange order with total ৳0 count?**
With sales 0 and the full cost of the new item, on the day of the exchange. The cost of the item that came back stays in
the first order. If your example has one item exchanged and the old one goes back on the shelf, the first order still
shows 800 and the exchange −600. Together that is 200; it should be 800. The formula in 3 fixes this too.

**What we need from you:** nothing in the code if the backend changes, because the field names stay the same. Until
then, use this text for point 5: "Returns are not included yet: refunds are not taken off, and an exchange counts as
extra cost."

**Also good to know:** the "Return rate" in the overview counts only refused parcels, not return cases.

## Barcodes

**8. Does the saved barcode stay if we don't send one?**
Yes. Only `"barcode": ""` removes it. The same is true for `stock[]` in `PATCH /admin/products/{id}`.

**9. Can two items have the same barcode?**
Yes. The backend doesn't check it and sends no error. We suggest refusing it with a new error, 409 `BARCODE_TAKEN`. That
doesn't exist yet: tell us if you want it before you build the field.

**10. Can we change only a barcode?**
Yes, with `from` and `to` the same. It writes no line in the stock history.

```json
PATCH /admin/products/{id}/stock
{ "changes": [{ "colour": "white", "size": "M", "from": 500, "to": 500, "barcode": "8801234567890" }] }
```

- `from` must still be the real stock, otherwise you get 409 `STOCK_CHANGED` and nothing is saved.
- A space or more than 20 characters gives 422, with the field `changes.0.barcode`.
- Bangla digits are accepted, but your `code128` can't draw them. Please allow only plain letters, digits and signs.

In your code, `stockUpdateSchema` and `stockResultSchema` don't have `barcode`, so it would be dropped on the way.
`stockChanges` sends only cells whose number changed, so a changed barcode has to count as a change too.

## Deploys

**11. Do you build in the running folder?**
No. We build a new Docker image on a PC, send it to the server and replace the container. The old `.next/static` files
are **not** kept. Cloudflare still has some of them in its cache, but we can't rely on that.

**12. Where will the fixed key be, and who can read it?**
In `/opt/etaan-web/web.env` on the server, next to `STOREFRONT_API_KEY`. The folder is not in git, and only root can
read the file. That includes two other accounts on this server that have admin rights. Next.js also writes the key into
the server part of the build, so it is in the Docker image. It is not in the files the browser gets; we checked.
The key is not set up yet.

**13. Did the old tab open parts it had not loaded before?**
No, we had not tested that. The bag was already loaded. We have now tested it with a fixed key and a new version with
small changes:

| In the old tab, after the deploy | Old files gone (as today)                   | Old static files kept |
| -------------------------------- | ------------------------------------------- | --------------------- |
| Bag icon, never opened before    | **page turns into "Something went wrong"**  | opens                 |
| Add to bag, first time           | item is added, page reloads, bag stays shut | the same              |
| Checkout from the bag            | works, with a reload                        | the same              |
| Link to another page             | works, with a reload                        | the same              |
| Filter, search                   | open                                        | open                  |

Next.js makes these reloads itself. Filter and search asked for no missing file in this test; with other changes they can
fail like the bag. We used your mock backend and did not test the staff console.

So two things are needed on our side: the fixed key, and the static files of the version before in the new image.
On your side, one more safety would help: when a file can't be loaded (`ChunkLoadError`), reload the page once instead of
showing "Something went wrong". We have not tested that.

## Settings

**14. Which shop name does `GET /content/store` return on the live server?**
`"Etaan"`, checked today.
