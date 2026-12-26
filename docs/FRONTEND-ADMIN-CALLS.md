# Etaan admin: what is not done yet

**For:** the frontend developer. **From:** the Etaan backend. **Date:** 2026-12-26.

**Your version `2b39b46` has everything that was on the last list**: the new values, the QR code, the shop parts and all admin screens. We ran it with `ADMIN_MODULES=all` against the real backend:

- All 140 calls that change something in the new parts work, and your code accepts every answer.
- All admin pages open for the owner, and the ones each other role may see open for that role.
- A discount code goes from the bag into the order. The collection page, own pages, shop details and footer show what staff saved.

We found three mismatches and fixed all of them in the backend. You don't have to change anything for them:

- A new size guide now has an id with a dash (`szg-…`). With `szg_…`, `/size-guide` and your build failed.
- A copied discount code is now `EID25COPY`, without the dash of §22, because your list accepts only letters and digits.
- `billing.paid` is never below 0. Before, an order didn't open when a refund was paid before the courier paid the shop.

What is left is in section 1. § means a section of your file. Sections 2 to 4 are for looking things up.

## 1. Not done yet

### For you

- [ ] **The real shop name and logo.** `src/config/site/site.ts` still says `name: "Brand"`. Customers see it in the logo, the page titles, the footer, search results and shared links.
- [ ] **The support phone** in the same file is `null`. It is used while the `settings` part is off.

### On our side

Your version `3116da3` and the new backend are live since 2026-12-26, with `ADMIN_MODULES=all` and the figures `profit` and `returning`.

- [ ] Switch on two-step sign-in for staff before there is real customer data.
- [ ] A person reads the shop's written return policy before staff use returns. Built in: 7 days after delivery, items bought at a sale price are exchange only (§6).
- [ ] Set up email on the server. Until then, invitations and password links reach nobody.

## 2. Audit log

The new actions, which your version now knows: `approved`, `rejected`, `blocked`, `unblocked`, `invited`, `settled`, `received`, `imported`, `exported`, `changedPassword`, `copied`, `restored`, `erased`, `joined`.

Actions are only those of your file. `entity.type` can also be `return`, `checkout`, `report`, `discount`, `flashSale`, `sizeGuide`, `content`, `setting`, `customer`, `staff`. An export has the id `export`, or for a report its kind. Names, phones, addresses and bKash numbers are never in `changes`.

## 3. What is different from your file, or was open

### Orders and money (§1, §13, §14)

- A quote and an order can have up to 100 pieces a line; the shop's limit of 10 is for customers. A flash sale's limit counts for staff too. The limit of orders per phone and day doesn't.
- `TOTAL_CHANGED` has the new sum in `meta.total`, `OUT_OF_STOCK` the items in `meta.skuIds`.
- A call with `no_answer` keeps the time staff promised to call. `AdminOrder` has `callAt`.
- A discount above 10% that is on the order already may stay when somebody without `orders.discount` changes the items.
- Rows of the order list also have `courierName`.
- `billing.paid` is what came in less what went back, and never below 0. `toCollect` is what the courier takes at the door, so it is 0 after the delivery.
- Payments of a payout or a refund can't be reversed: 409 `NOT_REVERSIBLE` (new code).
- Invoices: only orders confirmed from now on have one.
- A refund doesn't change what the courier owes for the parcel.
- `POST /admin/orders/settle` still works.

### Returns (§6)

- `GET …/returnable` answers `until: null` and no lines while the order isn't delivered.
- `refundable` leaves out items bought at a sale price, also in an exchange case, and is 0 once the case is paid, exchanged or cancelled.
- An exchange case that can't be sent (sold out, another price) can become a refund instead.
- For an exchange, another size or colour of the **same** product always counts as the same price.
- The new order of an exchange keeps the real item prices and a discount of the same sum, has the source `phone`, and the tag `exchange` if your list of tags has an entry with that id.
- A refund by bKash or Nagad needs `number` and, when paid, `reference`. Cash needs neither. Refusing needs a `reason`.

### Couriers and unfinished checkouts (§15)

- `GET /admin/unfinished-checkouts` shows `at` as the last time they were at the checkout. If they come back, it is `open` again.
- `result` of a checkout that ended in an order: 409 `INVALID_TRANSITION`.

### Customers (§5, §18, §33)

- `PHONE_TAKEN` has the id of that customer in `meta.id`.
- `orders` counts all orders, cancelled ones too. `spent` counts delivered ones less refunds.
- Erase and join refuse with `OPEN_ORDERS` also while a return case is open.
- Erased orders stay in the lists with `""` as name and phone. Tasks about the person and their orders are deleted.

### Products and collections (§9, §17, §27, §28)

- Write a barcode with `stock[].barcode` in `POST` and `PATCH /admin/products`, or with `changes[].barcode` in the stock call.
- A product with `publishAt` needs its photos when you save it, not only when it goes live.
- `DELETE /admin/products/{id}` puts the product in the bin and still answers `NOT_DELETABLE` as before. To delete others, use §22.
- An import line that is refused also has `field`.
- More skip codes of a big change: `TOO_HIGH`, `COLLECTION_FULL`, `NOT_FOUND`.
- A changed cost is in the audit log without the amounts.
- `GET /catalog/collections` lists the active collections by name, for the shop's page `/collections/<id>`. Their ids look like `col_…`, not like a name.
- `GET /catalog/products?collection=<id>` keeps the order staff chose. `sort=relevance` is that order, and the default.
- Photos in the photo library stay until staff delete them. Only uploads that were never confirmed are deleted, after 7 days.

### Content and lists (§10, §24, §25, §26)

- The page answers also have `hidden`. `faq` is `[]` when there is none. Tags such as `<b>` in texts are refused with 422.
- `cm: 0` in a size guide means "not measured". The shop leaves out such sizes, and a guide without any numbers.
- `UNKNOWN_LINK` has the address in `meta.href`. Pressing "back" twice in the menu brings the newer version again.
- `POST /admin/lists/size-sets` needs `sizes` as well. `IN_USE` has the entries in `meta.ids`.
- Hidden entries are left out of the choices in the product options.

### Stock and purchases (§11, §16)

- `GET /admin/stock` leaves archived products out. `q` also finds the SKU id and the barcode.
- `STOCK_CHANGED` has the items in `meta.skuIds`.
- The average cost is rounded to whole Taka. If the old pieces have no cost, the new cost counts for all.
- A purchase with a colour or size the product no longer has can't be received: 422 on `lines`.

### Reports and overview (§12, §16, §18)

- The reports by category, product and variant have one more row, `key: "delivery"`, with the delivery fees. So their total is the dashboard's sales. In the variant report its `productId`, `colour` and `size` are `""`.
- `orders` counts all orders, as the dashboard does. `refunds` are on the day the money was sent.
- `failed` in `couriers` includes parcels that came back.
- **Refunds are not taken off `profit`**, in the report and the dashboard. Your formula doesn't have them.
- `truncated` is always there, `true` or `false`.
- `profit` counts a product without a cost as if it cost nothing.

### Expenses, tasks, bell, templates (§18, §29, §31, §32)

- `DELETE /admin/expenses/{id}` puts it in the bin. A copy has today's date.
- An expense of every month is never added twice in a month, even when you change its day.
- `GET /admin/tasks` with `kind` and `id` but without `view` gives all open tasks about that thing, not only mine.
- The label of a customer in a task is "Customer" for people without `customers.view`.
- The label of a `task` notification is the text of the task. Only that person sees it. Please tell staff not to write phone numbers in tasks.
- Copies: a flash sale is planned one year ahead, so nothing goes live by accident.

### Limits

- Wrong discount codes: 10 for each bag and 100 for each address, in an hour.
- Calls that change a note (`PATCH`, `DELETE`) answer 204.

## 4. Answers to your questions

**Section 21**

1. `/api/v1/…` is another API with its own accounts, from before the shop. You don't need it. Everything in your file is under `/api/admin/…`, in the format of the handoff, with the staff token.
2. Yes. `permissions` at sign-in has all codes, also `customers.block` and the new ones of §19 and §34.
3. Yes. Every order line has a permanent `id`, old orders too.
4. See section 3 below.
5. Yes, it fits: a cancelled or returned order with money paid in advance opens a return case without lines, in `refunding`, with `refund.status: "requested"`.
6. Yes. One counter a year, locked while the order is confirmed. If the confirmation fails, the number is used by the next order.
7. All steps are done together.

**Section 34**

1. The bin works for every kind of §22, for 30 days.
2. `SLUG_TAKEN` comes for the seven fixed pages, every page you have, and: `account`, `admin`, `api`, `c`, `cart`, `checkout`, `collections`, `demo`, `dev`, `favicon`, `forbidden`, `home`, `icon`, `login`, `logout`, `media`, `mock`, `not-found`, `order`, `orders`, `p`, `page-not-found`, `register`, `robots`, `sale`, `search`, `sitemap`, `size-guide`, `static`, `track`.
3. Yes. Erasing a customer also cleans the old entries of the audit log: their phones and emails everywhere, their name in entries about them, their orders and returns.
