import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { TokenService } from '@nestjs/authentication';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import sharp from 'sharp';
import { AppModule } from '@src/app.module.js';
import { configureApp } from '@src/core/config/app.setup.js';
import { PrismaService } from '@src/core/database/prisma.service.js';
import { MediaFilesService } from '@src/modules/media/media-files.service.js';
import { MediaUsageService } from '@src/modules/media/media-usage.service.js';

// ConfigModule reads the environment when app.module is imported, so set it before the imports run.
// By default files go to a temporary folder. `MEDIA_DISK=s3 npm run test:e2e` runs against the S3 settings
// in .env instead (the MinIO in docker-compose.yml).
const { storageRoot } = await vi.hoisted(async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'etaan-media-'));
  if (process.env.MEDIA_DISK !== 's3') {
    process.env.MEDIA_DISK = 'local';
    process.env.MEDIA_LOCAL_ROOT = storageRoot;
  }
  process.env.MEDIA_PUBLIC_URL = '';
  process.env.MEDIA_IMAGE_MAX_SIZE = '1000';
  process.env.MEDIA_THUMBNAIL_SIZE = '200';
  return { storageRoot };
});

const hasFfmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

describe('Media library (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let adminToken: string;
  let userToken: string;
  const run = Date.now();
  const userIds: string[] = [];
  const folderIds: string[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = configureApp(moduleRef.createNestApplication());
    await app.init();
    prisma = app.get(PrismaService);
    const tokens = app.get(TokenService);
    const admin = await prisma.user.create({
      data: { email: `media-admin-${run}@test.local`, role: 'ADMIN' },
    });
    const user = await prisma.user.create({
      data: { email: `media-user-${run}@test.local` },
    });
    userIds.push(admin.id, user.id);
    adminToken = (await tokens.issue(admin.id)).accessToken;
    userToken = (await tokens.issue(user.id)).accessToken;
  });

  afterAll(async () => {
    await videosDone();
    // Through the service, so the stored objects go too.
    const left = await prisma.mediaFile.findMany({
      where: { uploadedById: { in: userIds } },
      select: { id: true },
    });
    if (left.length > 0)
      await app.get(MediaFilesService).delete(
        left.map((file) => file.id),
        { force: true },
      );
    // Children before parents.
    for (const id of folderIds.reverse())
      await prisma.mediaFolder.deleteMany({ where: { id } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
    rmSync(storageRoot, { recursive: true, force: true });
  });

  /** Waits until the worker has processed every video and audio file this test uploaded. */
  const videosDone = async (timeoutMs = 60_000) => {
    const until = Date.now() + timeoutMs;
    while (
      (await prisma.mediaFile.count({
        where: { uploadedById: { in: userIds }, status: 'PROCESSING' },
      })) > 0
    ) {
      if (Date.now() > until) throw new Error('Video processing timed out');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };

  const http = () => request(app.getHttpServer());
  const asAdmin = <T extends request.Test>(req: T) =>
    req.set('Authorization', `Bearer ${adminToken}`);
  /** The path part of a returned file URL, to fetch it from the test server. */
  const pathOf = (url: string) => new URL(url).pathname;
  /** A PDF whose bytes are unique to this run and label, so it never counts as a duplicate. */
  const pdf = (label: string) => Buffer.from(`%PDF-1.7\n% ${run} ${label}\n`);

  const createFolder = async (name: string, parentId?: string) => {
    const res = await asAdmin(http().post('/api/v1/admin/media/folders'))
      .send({ name, parentId })
      .expect(201);
    folderIds.push(res.body.data.id);
    return res.body.data as {
      id: string;
      name: string;
      parentId: string | null;
    };
  };

  const upload = async (
    files: { bytes: Buffer; name: string; type: string }[],
    folderId?: string,
  ) => {
    const req = asAdmin(http().post('/api/v1/admin/media/files'));
    if (folderId) req.field('folderId', folderId);
    for (const file of files)
      req.attach('files', file.bytes, {
        filename: file.name,
        contentType: file.type,
      });
    const res = await req.expect(201);
    return res.body.data as Record<string, any>[];
  };

  it('is for admins only', async () => {
    await http().get('/api/v1/admin/media/files').expect(401);
    await http()
      .get('/api/v1/admin/media/files')
      .set('Authorization', `Bearer ${userToken}`)
      .expect(403);
    await http()
      .get('/api/v1/admin/media/folders/tree')
      .set('Authorization', `Bearer ${userToken}`)
      .expect(403);
    await http()
      .get('/api/v1/admin/media/files/stats')
      .set('Authorization', `Bearer ${userToken}`)
      .expect(403);
  });

  it('converts an uploaded image to WebP, shrinks it, and makes a thumbnail', async () => {
    const png = await sharp({
      create: {
        width: 3000,
        height: 1500,
        channels: 3,
        background: { r: run % 256, g: 51, b: 204 },
      },
    })
      .png()
      .toBuffer();
    const [file] = await upload([
      { bytes: png, name: 'Summer Banner.png', type: 'image/png' },
    ]);

    expect(file).toMatchObject({
      name: 'Summer Banner.webp',
      kind: 'IMAGE',
      contentType: 'image/webp',
      status: 'READY',
      width: 1000,
      height: 500,
      folderId: null,
      originalSize: png.length,
      duplicate: false,
      usageCount: 0,
      posterUrl: null,
    });
    expect(file.url).toMatch(
      /\/api\/v1\/public\/media\/files\/[0-9a-f-]{36}\.webp$/,
    );

    const image = await http().get(pathOf(file.url)).expect(200);
    expect(image.headers['content-type']).toBe('image/webp');
    expect(image.headers['cache-control']).toContain('immutable');
    expect((await sharp(image.body).metadata()).format).toBe('webp');

    const thumb = await http().get(pathOf(file.thumbnailUrl)).expect(200);
    expect((await sharp(thumb.body).metadata()).width).toBe(200);
  });

  it('does not store the same file twice', async () => {
    const bytes = pdf('duplicate');
    const [first] = await upload([
      { bytes, name: 'flyer.pdf', type: 'application/pdf' },
    ]);
    const [again, alsoAgain] = await upload([
      { bytes, name: 'flyer (1).pdf', type: 'application/pdf' },
      { bytes, name: 'flyer (2).pdf', type: 'application/pdf' },
    ]);
    expect(first.duplicate).toBe(false);
    expect(again).toMatchObject({
      id: first.id,
      name: 'flyer.pdf',
      duplicate: true,
    });
    expect(alsoAgain).toMatchObject({ id: first.id, duplicate: true });
    expect(
      await prisma.mediaFile.count({
        where: { name: { startsWith: 'flyer' }, uploadedById: { in: userIds } },
      }),
    ).toBe(1);
  });

  it('keeps a video that cannot be processed, marked FAILED, and still serves it with byte ranges', async () => {
    // Starts like an MP4 ("ftyp" box) but isn't a real video.
    const mp4 = Buffer.concat([
      Buffer.from([0, 0, 0, 0x18]),
      Buffer.from('ftypisom'),
      Buffer.alloc(2000, run % 256),
    ]);
    const [file] = await upload([
      { bytes: mp4, name: 'broken.mp4', type: 'video/mp4' },
    ]);
    expect(file).toMatchObject({
      kind: 'VIDEO',
      contentType: 'video/mp4',
      size: mp4.length,
      thumbnailUrl: null,
    });

    await videosDone();
    const after = await asAdmin(
      http().get(`/api/v1/admin/media/files/${file.id}`),
    ).expect(200);
    expect(after.body.data.status).toBe(hasFfmpeg ? 'FAILED' : 'READY');

    const part = await http()
      .get(pathOf(file.url))
      .set('Range', 'bytes=0-99')
      .expect(206);
    expect(part.headers['content-range']).toBe(`bytes 0-99/${mp4.length}`);
  });

  it.runIf(hasFfmpeg)(
    'makes a poster and thumbnail for a video and reads its length',
    async () => {
      const path = join(storageRoot, `clip-${run}.mov`);
      // A 2-second 640x360 test pattern with a tone, in an uncompressed-ish format so compression shrinks it.
      execFileSync('ffmpeg', [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        `testsrc=duration=2:size=640x360:rate=25`,
        '-f',
        'lavfi',
        '-i',
        `sine=frequency=${300 + (run % 500)}:duration=2`,
        '-c:v',
        'mjpeg',
        '-q:v',
        '2',
        '-c:a',
        'pcm_s16le',
        '-shortest',
        '-y',
        path,
      ]);
      const bytes = readFileSync(path);
      const [file] = await upload([
        { bytes, name: 'clip.mov', type: 'video/quicktime' },
      ]);
      expect(file).toMatchObject({ kind: 'VIDEO', status: 'PROCESSING' });

      await videosDone();
      const res = await asAdmin(
        http().get(`/api/v1/admin/media/files/${file.id}`),
      ).expect(200);
      expect(res.body.data).toMatchObject({
        status: 'READY',
        width: 640,
        height: 360,
        contentType: 'video/mp4',
      });
      expect(res.body.data.durationSeconds).toBeCloseTo(2, 0);
      expect(res.body.data.size).toBeLessThan(bytes.length);
      expect(res.body.data.url).toMatch(/-v\.mp4$/);

      const poster = await http()
        .get(pathOf(res.body.data.posterUrl))
        .expect(200);
      expect((await sharp(poster.body).metadata()).width).toBe(640);
      const thumb = await http()
        .get(pathOf(res.body.data.thumbnailUrl))
        .expect(200);
      expect((await sharp(thumb.body).metadata()).width).toBe(200);
      await http().get(pathOf(res.body.data.url)).expect(200);
      // The original went once the compressed copy was in place.
      await http().get(pathOf(file.url)).expect(404);
    },
  );

  it('never trusts the declared type: unknown files download instead of opening', async () => {
    const [file] = await upload([
      {
        bytes: Buffer.from(`<script>alert(${run})</script>`),
        name: 'page.html',
        type: 'image/png',
      },
    ]);
    expect(file).toMatchObject({
      kind: 'OTHER',
      contentType: 'application/octet-stream',
    });
    const served = await http().get(pathOf(file.url)).expect(200);
    expect(served.headers['content-disposition']).toMatch(/^attachment/);
  });

  it('manages folders: create, nest, rename, move, tree, and refuse unsafe changes', async () => {
    const parent = await createFolder(`Products ${run}`);
    const child = await createFolder('Shoes', parent.id);

    await asAdmin(http().post('/api/v1/admin/media/folders'))
      .send({ name: `products ${run}` })
      .expect(409);
    await asAdmin(http().patch(`/api/v1/admin/media/folders/${parent.id}`))
      .send({ parentId: child.id })
      .expect(400);

    const detail = await asAdmin(
      http().get(`/api/v1/admin/media/folders/${child.id}`),
    ).expect(200);
    expect(detail.body.data.path.map((p: { name: string }) => p.name)).toEqual([
      parent.name,
      'Shoes',
    ]);

    const tree = await asAdmin(
      http().get('/api/v1/admin/media/folders/tree'),
    ).expect(200);
    const node = tree.body.data.find((n: { id: string }) => n.id === parent.id);
    expect(node).toMatchObject({
      name: parent.name,
      children: [
        expect.objectContaining({ id: child.id, name: 'Shoes', children: [] }),
      ],
    });

    const renamed = await asAdmin(
      http().patch(`/api/v1/admin/media/folders/${child.id}`),
    )
      .send({ name: 'Sneakers', parentId: 'root' })
      .expect(200);
    expect(renamed.body.data).toMatchObject({
      name: 'Sneakers',
      parentId: null,
    });
  });

  it('sets alt text and caption, searches them, and sorts', async () => {
    const folder = await createFolder(`Sorting ${run}`);
    const [b, a, c] = await upload(
      [
        { bytes: pdf('b'), name: 'b.pdf', type: 'application/pdf' },
        { bytes: pdf('a-longer-file'), name: 'a.pdf', type: 'application/pdf' },
        { bytes: pdf('c'), name: 'c.pdf', type: 'application/pdf' },
      ],
      folder.id,
    );
    const updated = await asAdmin(
      http().patch(`/api/v1/admin/media/files/${a.id}`),
    )
      .send({ altText: `Price list ${run}`, caption: 'Winter prices' })
      .expect(200);
    expect(updated.body.data).toMatchObject({
      altText: `Price list ${run}`,
      caption: 'Winter prices',
    });

    const found = await asAdmin(
      http()
        .get('/api/v1/admin/media/files')
        .query({ search: `price list ${run}` }),
    ).expect(200);
    expect(found.body.data.items.map((f: { id: string }) => f.id)).toEqual([
      a.id,
    ]);

    const byName = await asAdmin(
      http()
        .get('/api/v1/admin/media/files')
        .query({ folderId: folder.id, sortBy: 'name', sortOrder: 'asc' }),
    ).expect(200);
    expect(byName.body.data.items.map((f: { name: string }) => f.name)).toEqual(
      ['a.pdf', 'b.pdf', 'c.pdf'],
    );
    const bySize = await asAdmin(
      http()
        .get('/api/v1/admin/media/files')
        .query({ folderId: folder.id, sortBy: 'size', sortOrder: 'desc' }),
    ).expect(200);
    expect(bySize.body.data.items[0].id).toBe(a.id);

    const cleared = await asAdmin(
      http().patch(`/api/v1/admin/media/files/${a.id}`),
    )
      .send({ altText: null })
      .expect(200);
    expect(cleared.body.data.altText).toBeNull();
    expect([b.id, c.id]).toHaveLength(2);
  });

  it('moves and deletes many files at once, all or nothing', async () => {
    const from = await createFolder(`Bulk from ${run}`);
    const to = await createFolder(`Bulk to ${run}`);
    const files = await upload(
      [1, 2, 3].map((n) => ({
        bytes: pdf(`bulk-${n}`),
        name: `bulk-${n}.pdf`,
        type: 'application/pdf',
      })),
      from.id,
    );
    const ids = files.map((file) => file.id);
    const missing = '00000000-0000-4000-8000-000000000000';

    await asAdmin(http().post('/api/v1/admin/media/files/bulk-move'))
      .send({ ids: [...ids, missing], folderId: to.id })
      .expect(404);
    const moved = await asAdmin(
      http().post('/api/v1/admin/media/files/bulk-move'),
    )
      .send({ ids, folderId: to.id })
      .expect(200);
    expect(moved.body.data).toEqual({ moved: 3 });
    expect(await prisma.mediaFile.count({ where: { folderId: to.id } })).toBe(
      3,
    );

    const deleted = await asAdmin(
      http().post('/api/v1/admin/media/files/bulk-delete'),
    )
      .send({ ids })
      .expect(200);
    expect(deleted.body.data).toEqual({ deleted: 3 });
    await http().get(pathOf(files[0]!.url)).expect(404);
  });

  it('protects files in use from deletion unless forced', async () => {
    const [file] = await upload([
      { bytes: pdf('in-use'), name: 'catalog.pdf', type: 'application/pdf' },
    ]);
    const usage = app.get(MediaUsageService);
    await usage.set(
      { entityType: 'product', entityId: `p-${run}`, field: 'manual' },
      [file.id],
    );

    const detail = await asAdmin(
      http().get(`/api/v1/admin/media/files/${file.id}`),
    ).expect(200);
    expect(detail.body.data).toMatchObject({
      usageCount: 1,
      usages: [
        { entityType: 'product', entityId: `p-${run}`, field: 'manual' },
      ],
    });

    const refused = await asAdmin(
      http().delete(`/api/v1/admin/media/files/${file.id}`),
    ).expect(409);
    expect(refused.body.message).toContain('catalog.pdf');
    await asAdmin(http().post('/api/v1/admin/media/files/bulk-delete'))
      .send({ ids: [file.id] })
      .expect(409);

    // Clearing the usage frees it; recording it again and forcing works too.
    await usage.clear({ entityType: 'product', entityId: `p-${run}` });
    expect(
      (await asAdmin(http().get(`/api/v1/admin/media/files/${file.id}`))).body
        .data.usageCount,
    ).toBe(0);
    await usage.set({ entityType: 'product', entityId: `p-${run}` }, [file.id]);
    await asAdmin(http().delete(`/api/v1/admin/media/files/${file.id}`))
      .query({ force: true })
      .expect(204);
    await asAdmin(http().get(`/api/v1/admin/media/files/${file.id}`)).expect(
      404,
    );
  });

  it('deletes a folder with everything inside only when asked to', async () => {
    const top = await createFolder(`Old campaign ${run}`);
    const inner = await createFolder('2025', top.id);
    const [topFile] = await upload(
      [{ bytes: pdf('top'), name: 'top.pdf', type: 'application/pdf' }],
      top.id,
    );
    const [innerFile] = await upload(
      [{ bytes: pdf('inner'), name: 'inner.pdf', type: 'application/pdf' }],
      inner.id,
    );

    await asAdmin(
      http().delete(`/api/v1/admin/media/folders/${top.id}`),
    ).expect(409);

    await app
      .get(MediaUsageService)
      .set({ entityType: 'banner', entityId: `b-${run}` }, [innerFile!.id]);
    await asAdmin(http().delete(`/api/v1/admin/media/folders/${top.id}`))
      .query({ recursive: true })
      .expect(409);
    expect(
      await prisma.mediaFolder.count({
        where: { id: { in: [top.id, inner.id] } },
      }),
    ).toBe(2);

    await asAdmin(http().delete(`/api/v1/admin/media/folders/${top.id}`))
      .query({ recursive: true, force: true })
      .expect(204);
    expect(
      await prisma.mediaFolder.count({
        where: { id: { in: [top.id, inner.id] } },
      }),
    ).toBe(0);
    expect(
      await prisma.mediaFile.count({
        where: { id: { in: [topFile!.id, innerFile!.id] } },
      }),
    ).toBe(0);
    await http().get(pathOf(innerFile!.url)).expect(404);
  });

  it('reports library totals', async () => {
    const res = await asAdmin(
      http().get('/api/v1/admin/media/files/stats'),
    ).expect(200);
    const fileCount = await prisma.mediaFile.count();
    expect(res.body.data.files).toBe(fileCount);
    expect(res.body.data.byKind.IMAGE.count).toBe(
      await prisma.mediaFile.count({ where: { kind: 'IMAGE' } }),
    );
    expect(res.body.data.savedSize).toBe(
      Math.max(0, res.body.data.totalOriginalSize - res.body.data.totalSize),
    );
  });

  it('treats an empty folderId as the top level, and explains a bad one', async () => {
    const ok = await asAdmin(http().post('/api/v1/admin/media/files'))
      .field('folderId', '')
      .attach('files', pdf('empty-folder'), {
        filename: 'a.pdf',
        contentType: 'application/pdf',
      })
      .expect(201);
    expect(ok.body.data[0].folderId).toBeNull();

    // What Swagger UI sends when the field is left at its placeholder.
    const bad = await asAdmin(http().post('/api/v1/admin/media/files'))
      .field('folderId', 'string')
      .attach('files', pdf('bad-folder'), {
        filename: 'b.pdf',
        contentType: 'application/pdf',
      })
      .expect(400);
    expect(bad.body.message).toBe(
      'folderId must be a folder id (UUID) or `root` for the top level',
    );
  });

  it('refuses an upload into a folder that does not exist, and stores nothing', async () => {
    const before = await prisma.mediaFile.count();
    await asAdmin(http().post('/api/v1/admin/media/files'))
      .field('folderId', '00000000-0000-4000-8000-000000000000')
      .attach('files', pdf('no-folder'), {
        filename: 'x.pdf',
        contentType: 'application/pdf',
      })
      .expect(404);
    expect(await prisma.mediaFile.count()).toBe(before);
  });
});
