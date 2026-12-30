<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Description

[Nest](https://github.com/nestjs/nest) framework TypeScript starter repository.

## Project setup

```bash
$ npm install
```

## Compile and run the project

```bash
# development
$ npm run start

# watch mode
$ npm run start:dev

# production mode
$ npm run start:prod
```

## Storefront API

`/api` without a version serves `etaan-frontend` in that project's own contract: `{ data, meta? }`, and errors as `{ error: { status, code, message, fieldErrors?, requestId } }`. It covers customer sign-in and account, catalogue, search, content, newsletter, the bag, checkout and orders, and the whole staff console: products, stock, purchases, orders, billing, couriers, returns, customers, promotions, content, reports, staff and their tasks. `/api/v1` is separate and unchanged.

To run both projects:

1. In this project's `.env`:

   ```bash
   PORT=4000
   OTP_TTL_SECONDS=600
   STOREFRONT_URL=http://localhost:3000
   STOREFRONT_API_KEY=<32 characters or more>
   STAFF_DEV_CODE=246810   # development only
   ```

2. Prepare the database and start:

   ```bash
   docker compose up -d
   npm run db:deploy
   npm run db:seed         # shop settings + demo products, staff and customers
   # or: npm run db:seed:base, the shop settings only (no demo data)
   npm run start:dev
   ```

3. In the storefront's `.env.local`, then restart it:

   ```bash
   MOCK_BACKEND=false
   BACKEND_API_URL=http://localhost:4000/api
   STOREFRONT_API_KEY=<the same key>
   ```

### Who calls it

**Only the storefront's server.** It sends `STOREFRONT_API_KEY` in `X-Storefront-Key` with every call and speaks for its visitor: `Authorization`, `X-Cart-Session`, `X-Client-IP`. Every call without the right key gets a 403. This API never calls the storefront: its pages ask again by themselves, `GET /api/catalog/product-index` and `/api/catalog/categories` up to once a second, so those two have to stay fast.

The API can also serve browsers without a key, with the sign-in and the bag in cookies (`src/core/store-api/browser.ts`). `etaan-frontend` doesn't use that, and it is off while `STOREFRONT_ORIGINS` is empty.

All shop data lives in PostgreSQL; the code holds none. The seeders in `prisma/seeds` add only what is missing, so they can run again at any time:

| Seeder                                                                                    | Adds                                                                                                                                | When                                       |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `admins.seed.ts`                                                                          | admins from `ADMIN_IDENTIFIERS`                                                                                                     | always                                     |
| `shop.seed.ts`                                                                            | colours, fits, seasons, product types, sizes, size guides, categories, home page, menu, announcement, delivery fees, checkout rules | always                                     |
| `storefront.seed.ts`, `staff.seed.ts`, `users.seed.ts`, `orders.seed.ts`, `audit.seed.ts` | demo products, flash sale, text pages, staff, customers, two months of orders, sample activity                                      | not in production, nor with `db:seed:base` |

**After an update, seed again** (`npm run db:seed:base`): an update can bring a setting of its own. Checkout answers 503 until the `checkout` setting is there.

Servers keep the catalogue in memory. After changing catalogue tables by hand (in Prisma Studio, say), run `npm run db:seed:base` so they read it again.

Demo staff are `owner@staff.test`, `admin@…`, `catalog@…`, `orders@…`, `support@…`, `content@…` and `viewer@staff.test`, with the password `Staff-demo-2026` and `STAFF_DEV_CODE` as the second step. Without an SMS or mail account, sign-in codes appear in this server's log.

Real staff are managed from the command line:

```bash
npm run staff -- add --email someone@example.com --name "Their Name" --role owner
npm run staff -- reset|disable|enable --email someone@example.com
npm run staff -- list
# on a server: node dist/staff-cli.js add …
```

`STAFF_TWO_STEP=false` lets staff sign in with their password only. Switch it back on before real orders; whoever was added or reset meanwhile then needs `staff reset` to set up an authenticator app.

### Checkout and orders

- **Phone numbers** are not checked for cash on delivery while the shop has no SMS account; the limit of orders per phone still holds. With an account, `COD_PHONE_CODE=true` asks for a code first (409 `COD_OTP_REQUIRED`); the storefront needs its code screen for that.
- **Rules** are in the database, table `SiteSetting`: `delivery` (zones, fees, days, the free-delivery amount) and `checkout` (the most a cash order may come to, orders per phone and per account in 24 hours, how long stock is held). Amounts are in poisha.
- **Stock** is held by an open checkout for some minutes and taken when the order is placed. All of that runs one at a time (`CatalogStore.exclusive`), so a last piece is sold once. Cancelled and returned orders bring theirs back.
- **Messages** (SMS and email to the customer when an order is confirmed, shipped or cancelled; email to `SHOP_EMAILS` about a new one) are saved with the change they are about, in `OrderMessage`, and sent by the worker. One that fails never undoes the order; `status` and `error` say what became of it. An SMS that may have arrived is not sent again.
- **Without `ALPHA_SMS_API_KEY`** a live server sends no SMS: customers hear by email if they gave one, and asking for a code by SMS answers 503 `OTP_UNAVAILABLE`.
- **SMS budget:** `SMS_PER_DAY` caps codes and order messages together. `SHOP_EMAILS` hears when 80% are used.
- **Scheduled tasks** run where workers run: sending messages the queue lost (every minute), whatever becomes due (planned products, monthly expenses, reminders; every minute), removing old bags and checkouts (hourly), unfinished uploads and unused videos of the home page (hourly), photo uploads nobody confirmed after 7 days and what was in the bin for 30 days (daily). `UPKEEP_ENABLED=false` turns them off.

### The staff console

- **Money** is only written down; no call moves any. A payment is never changed: a mistake gets a second one the other way. `Order.paid` and `Order.money` always come from `recordPayment` (`billing/payments.ts`).
- **Profit** (both profit reports and the overview) is sales − refunds − cost + the cost of returned items that are on the shelf again; the report by day also takes off courier fees and expenses. Orders count on the day they were placed, a refund on the day it was sent, a returned item on the day it was received. Refunds of cancelled or refused orders are left out, because those orders are not in the sales (`reports/report-figures.service.ts`).
- **Stock** changes only through `moveStock` (`stock/stock-moves.ts`), which writes the stock history with it.
- **Invoices** are numbered without gaps when an order is confirmed, with the VAT number and rate of that day (settings, `invoice`).
- **The bin** keeps deleted things for 30 days. Orders, payments, invoices, payouts, stock history and the audit log can't be deleted.
- **People who didn't finish a checkout** are shown to staff after an hour and deleted after 7 days. What erasing a customer blanks in orders and invoices is the list `BLANK` in `customers/customer-privacy.service.ts`.
- **Rights** of each built-in role are in `staff/permissions.ts`; own roles are in the database. What a product costs is for the owner and admins only.

### Product photos

By default the browser sends a photo to the storefront (`/media/:id/upload` there), which passes it on (`PUT /api/admin/media/:id/upload`). The shop shows it from its own `/media/:id`, which reads `GET /api/media/:id`. With `MEDIA_DISK=s3` and `MEDIA_DIRECT_UPLOAD=true` the browser puts it in the bucket itself; that needs a bucket browsers reach over https, with CORS for `PUT` and `Content-Type` from the storefront's address (its `MEDIA_UPLOAD_ORIGIN`). When `MEDIA_PUBLIC_URL` is https, the shop shows photos straight from there (its `MEDIA_PUBLIC_ORIGIN`).

### Videos on the home page

Staff upload one file for a hero or promo banner; `src/modules/videos/` makes a wide and an upright version of it, each as AV1 and H.264. The pieces of an upload (`POST /api/admin/videos`, then `PUT …/parts/:n`, then `POST …/complete`) wait on the media disk, which the API and the worker share. What ffmpeg is told is in `video-recipe.ts`, with the reasons.

- **One at a time**, in the `media` queue. The row in `Video` says how far it is, not the queue: whatever is `processing` is put in the queue again at every start of the worker and once a minute.
- **Memory:** the worker container takes about 700 MB while it converts a 4K film. Don't give it less than 900 MB, and leave `MEDIA_VIDEO_CONCURRENCY` at 1.
- **Processor:** `nice` counts only inside a container. That the shop goes first comes from `cpu_shares` in `docker-compose.prod.yml`.
- **Disk:** a conversion needs up to 3 GB in the temporary folder for a while, and leaves at least 1 GB free. On a PC whose `/tmp` is in memory, point `TMPDIR` elsewhere for long films.
- **Cleaning up** (hourly): uploads nobody finished after 24 hours, and videos no saved home page has had for 7 days. The original isn't kept.
- The first pictures of a video are files of the media library that belong to it, so the staff's photo library leaves them out.

### In production

The storefront calls this API in one of two ways:

- **On the same server:** `BACKEND_API_URL=http://127.0.0.1:4600/api` in the storefront. The API then needs no address in nginx.
- **From another server:** over https, with nginx in front of the API and `client_max_body_size 5m;` for product photos, which arrive as JSON of up to 4.3 MB.

In this project's `.env`: `STOREFRONT_URL=https://<the shop>` (for links in messages), `STOREFRONT_API_KEY` (the same in the storefront, and another than on the test server) and, behind nginx, `TRUST_PROXY=loopback,uniquelocal`. `ORDERS_OPEN=false` stops new orders and nothing else.

After the first deployment, seed the shop once: `docker compose -f docker-compose.prod.yml exec api npx prisma db seed` (no demo data there). Content pages answer 404 until their texts are in the database.

A **test server** is the same deployment with its own `.env`: `NODE_ENV=development` (the seeder then adds the demo data), `STAFF_DEV_CODE` for the staff's second step, and no `ALPHA_SMS_API_KEY` or `SMTP_HOST`, so messages and their codes are printed to the log instead of sent: `docker compose -f docker-compose.prod.yml logs -f api worker`.

[docs/FRONTEND-REPLY.md](docs/FRONTEND-REPLY.md) answers the storefront's handoff, and [docs/FRONTEND-FIXES.md](docs/FRONTEND-FIXES.md) lists what the storefront still needs, [docs/FRONTEND-ADMIN-CALLS.md](docs/FRONTEND-ADMIN-CALLS.md) goes with the calls of the staff console, and [docs/FRONTEND-2FA.md](docs/FRONTEND-2FA.md) covers staff sign-in without the code, and [docs/FRONTEND-VIDEOS.md](docs/FRONTEND-VIDEOS.md) answers the plan for videos on the home page.

## Run tests

```bash
# unit tests
$ npm run test

# e2e tests
$ npm run test:e2e

# test coverage
$ npm run test:cov
```

## Deployment

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ npm install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Observability

In production applications, observability is essential for understanding how your system behaves, detecting issues early, and maintaining reliable performance.

[NestJS Observe](https://observe.nestjs.com) automatically instruments your NestJS application, giving you deep visibility into your system with minimal setup:

- **Distributed tracing:** Follow requests across services and understand how they flow through your system.
- **Waterfall analysis:** Visualize request execution and identify slow operations, bottlenecks, and unexpected delays.
- **Performance analysis:** Analyze application performance in real time and quickly pinpoint areas that need optimization.
- **Metrics:** Track key application and infrastructure metrics to understand system health and performance trends.
- **Logging:** Centralize and correlate logs with traces and other telemetry to make debugging easier.
- **Error tracking:** Detect errors quickly and investigate their root causes with the surrounding context.
- **SLA monitoring:** Track service-level objectives and identify when your application is approaching or exceeding defined thresholds.
- **Alarms and alerts:** Set up alerts for critical errors, performance degradation, SLA violations, and other anomalies so your team can react quickly.

This project is already instrumented. To connect it, run this and approve the code it prints at [observe.nestjs.com/link](https://observe.nestjs.com/link) - signing up for free if you have no account:

```bash
$ npx @nestjs/observe link
```

It writes the app key and secret into `.env` and makes every `nest start` script (`start`, `start:dev`, `start:debug`) load it. In production, set `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` in the environment instead.

Or do it by hand: create an application and an API key at [observe.nestjs.com](https://observe.nestjs.com), and set the pair as `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` in the environment the app runs in.

The free plan needs no payment details and covers 300,000 events a month. You can also browse the [live demo](https://www.observe-demo.nestjs.com/dashboard) first - the whole dashboard over a busy service's data, with nothing to install.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Auto-instrument your application with [NestJS Observe](https://observe.nestjs.com). Distributed tracing, metrics, and logging made easy. Error tracking and performance monitoring for your NestJS applications.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).
