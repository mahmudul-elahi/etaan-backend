import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AuthenticationModule } from '@nestjs/authentication';
import { AuthorizationModule } from '@nestjs/authorization';
import { ThrottlerModule } from '@nestjs/throttler';
import { validateEnv, type Env } from './core/config/env.validation.js';
import { PoliciesModule } from './core/policies/policies.module.js';
import { DatabaseModule } from './core/database/database.module.js';
import { SmsModule } from './integrations/sms/sms.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { MediaModule } from './modules/media/media.module.js';
import { UsersModule } from './modules/users/users.module.js';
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
    PoliciesModule,
    SmsModule,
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
      }),
    }),
    AuthorizationModule.forRoot(),
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => [
        {
          ttl: 60_000,
          limit: config.get('RATE_LIMIT_PER_MINUTE', { infer: true }),
        },
      ],
    }),

    // ---- Features (each one's routes use @PublicController, @UserController or @AdminController) ----
    AuthModule,
    UsersModule,
    MediaModule,
  ],
})
export class AppModule {}
