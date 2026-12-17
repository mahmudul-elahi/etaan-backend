import { applyDecorators, Controller } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { ApiTags } from '@nestjs/swagger';

/** Public controller, served under /api/v1/public/<path>. No sign-in needed: never return private data here. */
export const PublicController = (path: string, tag: string) =>
  applyDecorators(
    Controller(`public/${path}`),
    Public(),
    ApiTags(`Public · ${tag}`),
  );
