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

`/api` without a version serves `etaan-frontend` in that project's own contract: `{ data, meta? }`, and errors as `{ error: { status, code, message, fieldErrors?, requestId } }`. It covers customer sign-in and account, catalogue, search, content, newsletter, the bag, checkout and orders, and the staff console (products, stock, photos, categories, page SEO, orders, audit log, overview). `/api/v1` is separate and unchanged.

To run both projects:

1. In this project's `.env`:

   ```bash
   PORT=4000
   OTP_TTL_SECONDS=600
   STOREFRONT_URL=http://localhost:3000
   STOREFRONT_API_KEY=<32 characters or more>
   REVALIDATE_SECRET=<32 characters or more, another value>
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
   REVALIDATE_SECRET=<the same secret>
   ```

### Who calls it

The storefront has no API routes of its own. Two kinds of callers use this one:

- **The storefront's server**, while it renders a page. It sends `STOREFRONT_API_KEY` in `X-Storefront-Key` and speaks for its visitor: `Authorization`, `X-Cart-Session`, `X-Client-IP`. A wrong key gets a 403.
- **Visitors' browsers**, without a key, on the shop's own address: `/api/*` there is `/api/*` here, and `/admin/api/*` is `/api/admin/*`. nginx maps them on the live site, `rewrites()` in the storefront's `next.config.ts` in development. For browsers this server
  - keeps the sign-in and the bag in cookies (`at`, `rt`, `sx`, `cart_sid`, `cart_has`; staff: `__Secure-adm_*`), so no answer holds a token,
  - accepts changes only from the pages in `STOREFRONT_ORIGINS`,
  - limits how often each address, bag, account and staff member may ask (`src/core/store-api/browser-limits.ts`).

**Without `STOREFRONT_API_KEY` the two can't be told apart**: everyone counts as the storefront's server, cookies are ignored and nobody can sign in from a browser.

After a catalogue change this server calls `POST {STOREFRONT_URL}/revalidate`, signed with `REVALIDATE_SECRET`, so the storefront reads the changed pages again.

[docs/FRONTEND-NO-API-FOLDER.md](docs/FRONTEND-NO-API-FOLDER.md) has the storefront's side of this.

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

### Checkout and orders

- **Rules** are in the database, table `SiteSetting`: `delivery` (zones, fees, days, the free-delivery amount) and `checkout` (the most a cash order may come to, orders per phone and per account in 24 hours, how long stock is held). Amounts are in poisha.
- **Stock** is held by an open checkout for some minutes and taken when the order is placed. All of that runs one at a time (`CatalogStore.exclusive`), so a last piece is sold once. Cancelled and returned orders bring theirs back.
- **Messages** (SMS and email to the customer when an order is confirmed, shipped or cancelled; email to `SHOP_EMAILS` about a new one) are saved with the change they are about, in `OrderMessage`, and sent by the worker. One that fails never undoes the order; `status` and `error` say what became of it. An SMS that may have arrived is not sent again.
- **SMS budget:** `SMS_PER_DAY` caps codes and order messages together. `SHOP_EMAILS` hears when 80% are used.
- **Scheduled tasks** run where workers run: refreshing the shop when a flash sale starts or ends, sending messages the queue lost (every minute), removing old bags and checkouts (hourly) and product photos nothing uses after 7 days (daily). `UPKEEP_ENABLED=false` turns them off.

### Product photos

By default the browser sends a photo to this server (`PUT /admin/api/media/:id/upload`). With `MEDIA_DISK=s3` and `MEDIA_DIRECT_UPLOAD=true` the browser puts it in the bucket itself; that needs a bucket browsers reach over https, with CORS for `PUT` and `Content-Type` from the storefront's address (its `MEDIA_UPLOAD_ORIGIN`). When `MEDIA_PUBLIC_URL` is https, the shop shows photos straight from there (its `MEDIA_PUBLIC_ORIGIN`).

### In production

The storefront and this API share one address, behind nginx:

```nginx
client_max_body_size 5m;   # product photos

proxy_http_version 1.1;
proxy_set_header Host $http_host;
proxy_set_header X-Forwarded-For $remote_addr;
proxy_set_header X-Forwarded-Proto $scheme;

location /api/v1/    { return 404; }   # not part of the shop
location /api/admin/ { return 404; }   # the console uses /admin/api/
location /api/       { proxy_pass http://127.0.0.1:4600; }
location /admin/api/ { proxy_pass http://127.0.0.1:4600/api/admin/; }
location /           { proxy_pass http://127.0.0.1:3000; }
```

`X-Forwarded-For` has to be replaced, not added to: a visitor can send one too, and the limits count by it. Behind Cloudflare, nginx first restores the real address (`real_ip_header`).

In this project's `.env`: `STOREFRONT_URL=https://<the shop>`, `STOREFRONT_API_KEY` and `REVALIDATE_SECRET` (two different values, the same in the storefront, and others than on the test server), and `TRUST_PROXY=loopback,uniquelocal`. `ADMIN_IP_ALLOWLIST` limits the staff API to some addresses; `ORDERS_OPEN=false` stops new orders and nothing else.

After the first deployment, seed the shop once: `docker compose -f docker-compose.prod.yml exec api npx prisma db seed` (no demo data there). Content pages answer 404 until their texts are in the database.

A **test server** is the same deployment with its own `.env`: `NODE_ENV=development` (the seeder then adds the demo data), `STAFF_DEV_CODE` for the staff's second step, and no `ALPHA_SMS_API_KEY` or `SMTP_HOST`, so messages and their codes are printed to the log instead of sent: `docker compose -f docker-compose.prod.yml logs -f api worker`.

[docs/FRONTEND-FIXES.md](docs/FRONTEND-FIXES.md) lists what the storefront still needs.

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
