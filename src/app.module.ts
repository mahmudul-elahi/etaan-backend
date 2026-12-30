import { Module } from '@nestjs/common';
import { ConditionalModule, ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { AuthenticationModule } from '@nestjs/authentication';
import { AuthorizationModule } from '@nestjs/authorization';
import { CacheModule } from '@nestjs/cache-manager';
import { IdempotencyModule } from '@nestjs/idempotency';
import { LocksModule } from '@nestjs/locks';
import { ThrottlerModule } from '@nestjs/throttler';
import { createKeyv } from '@keyv/redis';
import { AllExceptionsFilter } from './core/http/all-exceptions.filter.js';
import { TransformInterceptor } from './core/http/transform.interceptor.js';
import { QueueModule } from './core/queue/queue.module.js';
import { RedisModule } from './core/redis/redis.module.js';
import { redisConnection } from './core/redis/redis.service.js';
import { RedisThrottlerStorage } from './core/redis/redis-throttler.storage.js';
import { StoreApiModule } from './core/store-api/store-api.module.js';
import { MailModule } from './integrations/mail/mail.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { runsWorkers, WorkersModule } from './workers.module.js';
import { validateEnv, type Env } from './core/config/env.validation.js';
import { PoliciesModule } from './core/policies/policies.module.js';
import { DatabaseModule } from './core/database/database.module.js';
import { SmsModule } from './integrations/sms/sms.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { MediaModule } from './modules/media/media.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { CartModule } from './modules/cart/cart.module.js';
import { CatalogAdminModule } from './modules/catalog-admin/catalog-admin.module.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { BillingModule } from './modules/billing/billing.module.js';
import { CheckoutModule } from './modules/checkout/checkout.module.js';
import { ContentModule } from './modules/content/content.module.js';
import { CustomersModule } from './modules/customers/customers.module.js';
import { ExpensesModule } from './modules/expenses/expenses.module.js';
import { ItemKindsModule } from './modules/items/item-kinds.js';
import { ItemsModule } from './modules/items/items.module.js';
import { ListsModule } from './modules/lists/lists.module.js';
import { MessagesModule } from './modules/messages/messages.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { OrdersModule } from './modules/orders/orders.module.js';
import { OverviewModule } from './modules/overview/overview.module.js';
import { PromotionsModule } from './modules/promotions/promotions.module.js';
import { staffMfaOptions } from './modules/staff/mfa-options.js';
import { ReportsModule } from './modules/reports/reports.module.js';
import { ReturnsModule } from './modules/returns/returns.module.js';
import { StaffModule } from './modules/staff/staff.module.js';
import { StockModule } from './modules/stock/stock.module.js';
import { TasksModule } from './modules/tasks/tasks.module.js';
import { VideosModule } from './modules/videos/videos.module.js';
import { StoreAuthModule } from './modules/store-auth/store-auth.module.js';
import { ObserveModule } from './core/config/observe.js';

@Module({
  imports: [
    // Distributed tracing, auto-correlated logs, request/job metrics, error
    // telemetry, alarms, and more — out of the box. Sign up at https://observe.nestjs.com,
    // then run `npx @nestjs/observe link` to write your key pair into .env.
    ObserveModule.forRoot({
      appKey: process.env.OBSERVE_APP_KEY ?? 'YOUR_APP_KEY',
      appSecret: process.env.OBSERVE_APP_SECRET ?? 'YOUR_APP_SECRET',
      serviceId: 'etaan-backend',
    }),

    // ---- Infrastructure ----
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    DatabaseModule,
    RedisModule,
    StoreApiModule,
    QueueModule,
    PoliciesModule,
    SmsModule,
    MailModule,

    // Read-through cache in Redis: inject CACHE_MANAGER.
    CacheModule.registerAsync({
      isGlobal: true,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const { host, port, password } = redisConnection(config);
        const auth = password ? `:${encodeURIComponent(password)}@` : '';
        return {
          stores: [
            createKeyv(`redis://${auth}${host}:${port}`, {
              namespace: `${config.get('REDIS_KEY_PREFIX', { infer: true })}cache`,
            }),
          ],
          ttl: config.get('CACHE_TTL_SECONDS', { infer: true }) * 1000,
        };
      },
    }),
    // Locks.withLock() and @OnOneInstance(), held in Redis (RedisLockStore) across every instance.
    LocksModule.forRoot(),
    // Idempotency-Key header on routes marked @Idempotent(): a retry gets the first result.
    // Records live in Redis (RedisIdempotencyStore), sealed: answers name customers. Keys are per
    // signed-in user or staff member.
    IdempotencyModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        scope: {
          http: (req: {
            user?: { id?: string };
            staffMember?: { staff: { id: string } };
          }) => req.staffMember?.staff.id ?? req.user?.id,
        },
        encryption: { keys: [config.get('OTP_SECRET', { infer: true })] },
      }),
    }),
    // Queue processors, unless this process is the HTTP-only API (APP_ROLE=api).
    ConditionalModule.registerWhen(WorkersModule, runsWorkers),
    // Authentication before authorization: its global guard sets the user that policies read.
    AuthenticationModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        accessToken: {
          key: config.get('JWT_SECRET', { infer: true }),
          ttl: config.get('JWT_ACCESS_TTL', { infer: true }),
        },
        refreshToken: {
          ttl: config.get('JWT_REFRESH_TTL', { infer: true }),
          absoluteTtl: config.get('JWT_SESSION_MAX_TTL', { infer: true }),
        },
        // Staff authenticator codes; the store is PrismaMfaStore (StaffModule).
        mfa: staffMfaOptions(config.get('OTP_SECRET', { infer: true })),
      }),
    }),
    AuthorizationModule.forRoot(),
    // Counters in Redis, so limits hold across instances and restarts.
    ThrottlerModule.forRootAsync({
      inject: [ConfigService, RedisThrottlerStorage],
      useFactory: (
        config: ConfigService<Env, true>,
        storage: RedisThrottlerStorage,
      ) => ({
        throttlers: [
          {
            ttl: 60_000,
            limit: config.get('RATE_LIMIT_PER_MINUTE', { infer: true }),
          },
        ],
        storage,
      }),
    }),

    // ---- Features (each one's routes use @PublicController, @UserController or @AdminController) ----
    AuthModule,
    UsersModule,
    MediaModule,
    HealthModule,

    // ---- Storefront API: /api without a version, in the storefront's own contract (@StoreController) ----
    ItemKindsModule,
    StoreAuthModule,
    CatalogModule,
    ContentModule,
    VideosModule,
    CartModule,
    CheckoutModule,
    OrdersModule,
    StaffModule,
    CatalogAdminModule,
    OverviewModule,
    ItemsModule,
    PromotionsModule,
    ListsModule,
    CustomersModule,
    BillingModule,
    ReturnsModule,
    StockModule,
    ExpensesModule,
    TasksModule,
    MessagesModule,
    NotificationsModule,
    ReportsModule,
  ],
  providers: [
    // Every JSON response as { success, statusCode, data, timestamp }; errors in the same shape.
    { provide: APP_INTERCEPTOR, useClass: TransformInterceptor },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
