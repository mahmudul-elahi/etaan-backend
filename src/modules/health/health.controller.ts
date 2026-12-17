import { Controller, Get, VERSION_NEUTRAL } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { InjectDisk, type StorageDisk } from '@nestjs/storage';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  HealthCheck,
  HealthCheckService,
  HealthIndicatorService,
  MemoryHealthIndicator,
} from '@nestjs/terminus';
import { SkipThrottle } from '@nestjs/throttler';
import { BypassTransform } from '../../core/decorators/bypass-transform.decorator.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { MEDIA_DISK } from '../media/media-storage.js';

const HEAP_LIMIT_BYTES = 512 * 1024 * 1024;

/**
 * GET /api/health for load balancers, Docker and uptime monitors: 200 when the database and
 * Redis answer, 503 otherwise. Outside /v1 so monitors don't follow API versions; no sign-in,
 * no rate limit, no envelope (terminus's own `{ status, info, error, details }`).
 */
@ApiTags('Health')
@Public()
@SkipThrottle()
@Controller({ path: 'health', version: VERSION_NEUTRAL })
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly indicator: HealthIndicatorService,
    private readonly memory: MemoryHealthIndicator,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    @InjectDisk(MEDIA_DISK) private readonly disk: StorageDisk,
  ) {}

  @Get()
  @BypassTransform()
  @HealthCheck()
  @ApiOperation({ summary: 'API health: database, Redis and memory' })
  check() {
    return this.health.check([
      () => this.checkDatabase(),
      () => this.checkRedis(),
      () => this.memory.checkHeap('memory_heap', HEAP_LIMIT_BYTES),
    ]);
  }

  @Get('storage')
  @BypassTransform()
  @HealthCheck()
  @ApiOperation({
    summary: 'Media storage health (the local folder or the S3 bucket)',
  })
  checkStorage() {
    return this.health.check([() => this.checkDisk()]);
  }

  private async checkDatabase() {
    const session = this.indicator.check('database');
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return session.up();
    } catch {
      return session.down({ message: 'Database unreachable' });
    }
  }

  private async checkRedis() {
    const session = this.indicator.check('redis');
    return (await this.redis.ping())
      ? session.up()
      : session.down({ message: 'Redis unreachable' });
  }

  private async checkDisk() {
    const session = this.indicator.check('storage');
    try {
      await this.disk.exists('health-check');
      return session.up();
    } catch {
      return session.down({ message: 'Media storage unreachable' });
    }
  }
}
