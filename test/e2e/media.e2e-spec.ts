import 'dotenv/config';
import { rmSync } from 'node:fs';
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
    // Through the service, so the stored objects go too.
    const media = app.get(MediaFilesService);
    const left = await prisma.mediaFile.findMany({
      where: { uploadedById: { in: userIds } },
      select: { id: true },
    });
    for (const { id } of left) await media.delete(id);
    // Children before parents.
    for (const id of folderIds.reverse())
      await prisma.mediaFolder.deleteMany({ where: { id } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
    rmSync(storageRoot, { recursive: true, force: true });
  });

  const http = () => request(app.getHttpServer());
  const asAdmin = <T extends request.Test>(req: T) =>
    req.set('Authorization', `Bearer ${adminToken}`);
  /** The path part of a returned file URL, to fetch it from the test server. */
  const pathOf = (url: string) => new URL(url).pathname;

  const createFolder = async (name: string, parentId?: string) => {
    const res = await asAdmin(http().post('/api/v1/admin/media/folders'))
      .send({ name, parentId })
      .expect(201);
    folderIds.push(res.body.id);
    return res.body as { id: string; name: string; parentId: string | null };
  };

  it('is for admins only', async () => {
    await http().get('/api/v1/admin/media/files').expect(401);
    await http()
      .get('/api/v1/admin/media/files')
      .set('Authorization', `Bearer ${userToken}`)
      .expect(403);
    await http()
      .get('/api/v1/admin/media/folders')
      .set('Authorization', `Bearer ${userToken}`)
      .expect(403);
  });

  it('converts an uploaded image to WebP, shrinks it, and makes a thumbnail', async () => {
    const png = await sharp({
      create: { width: 3000, height: 1500, channels: 3, background: '#3366cc' },
    })
      .png()
      .toBuffer();
    const res = await asAdmin(http().post('/api/v1/admin/media/files'))
      .attach('files', png, {
        filename: 'Summer Banner.png',
        contentType: 'image/png',
      })
      .expect(201);

    const [file] = res.body;
    expect(file).toMatchObject({
      name: 'Summer Banner.webp',
      kind: 'IMAGE',
      contentType: 'image/webp',
      width: 1000,
      height: 500,
      folderId: null,
      originalSize: png.length,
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

  it('stores a video as uploaded and serves byte ranges, so it can seek', async () => {
    // An MP4 starts with a box whose type is "ftyp".
    const mp4 = Buffer.concat([
      Buffer.from([0, 0, 0, 0x18]),
      Buffer.from('ftypisom'),
      Buffer.alloc(2000, 7),
    ]);
    const res = await asAdmin(http().post('/api/v1/admin/media/files'))
      .attach('files', mp4, { filename: 'intro.mp4', contentType: 'video/mp4' })
      .expect(201);
    const [file] = res.body;
    expect(file).toMatchObject({
      kind: 'VIDEO',
      contentType: 'video/mp4',
      size: mp4.length,
      thumbnailUrl: null,
    });

    const part = await http()
      .get(pathOf(file.url))
      .set('Range', 'bytes=0-99')
      .expect(206);
    expect(part.headers['content-range']).toBe(`bytes 0-99/${mp4.length}`);
  });

  it('never trusts the declared type: unknown files download instead of opening', async () => {
    const res = await asAdmin(http().post('/api/v1/admin/media/files'))
      .attach('files', Buffer.from('<script>alert(1)</script>'), {
        filename: 'page.html',
        contentType: 'image/png',
      })
      .expect(201);
    const [file] = res.body;
    expect(file).toMatchObject({
      kind: 'OTHER',
      contentType: 'application/octet-stream',
    });
    const served = await http().get(pathOf(file.url)).expect(200);
    expect(served.headers['content-disposition']).toMatch(/^attachment/);
  });

  it('manages folders: create, nest, rename, move, and refuse unsafe changes', async () => {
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
    expect(detail.body.path.map((p: { name: string }) => p.name)).toEqual([
      parent.name,
      'Shoes',
    ]);

    const listed = await asAdmin(
      http().get('/api/v1/admin/media/folders').query({ parentId: parent.id }),
    ).expect(200);
    expect(listed.body).toEqual([
      expect.objectContaining({ id: child.id, folderCount: 0, fileCount: 0 }),
    ]);

    const renamed = await asAdmin(
      http().patch(`/api/v1/admin/media/folders/${child.id}`),
    )
      .send({ name: 'Sneakers', parentId: 'root' })
      .expect(200);
    expect(renamed.body).toMatchObject({ name: 'Sneakers', parentId: null });
  });

  it('uploads into a folder, lists, renames, moves and deletes files', async () => {
    const folder = await createFolder(`Docs ${run}`);
    const pdf = Buffer.from('%PDF-1.7\n%test\n');
    const res = await asAdmin(http().post('/api/v1/admin/media/files'))
      .field('folderId', folder.id)
      .attach('files', pdf, {
        filename: 'price-list.pdf',
        contentType: 'application/pdf',
      })
      .attach('files', pdf, {
        filename: 'menu.pdf',
        contentType: 'application/pdf',
      })
      .expect(201);
    expect(res.body).toHaveLength(2);
    expect(res.body[0]).toMatchObject({
      kind: 'DOCUMENT',
      folderId: folder.id,
    });

    const page = await asAdmin(
      http()
        .get('/api/v1/admin/media/files')
        .query({ folderId: folder.id, search: 'price' }),
    ).expect(200);
    expect(page.body).toMatchObject({
      total: 1,
      items: [expect.objectContaining({ name: 'price-list.pdf' })],
    });

    // A folder with files can't be deleted.
    await asAdmin(
      http().delete(`/api/v1/admin/media/folders/${folder.id}`),
    ).expect(409);

    const id = res.body[0].id;
    const moved = await asAdmin(http().patch(`/api/v1/admin/media/files/${id}`))
      .send({ name: 'prices-2027.pdf', folderId: 'root' })
      .expect(200);
    expect(moved.body).toMatchObject({
      name: 'prices-2027.pdf',
      folderId: null,
    });

    await asAdmin(http().delete(`/api/v1/admin/media/files/${id}`)).expect(204);
    await asAdmin(http().get(`/api/v1/admin/media/files/${id}`)).expect(404);
    await http().get(pathOf(res.body[0].url)).expect(404);
  });

  it('treats an empty folderId as the top level, and explains a bad one', async () => {
    const pdf = Buffer.from('%PDF-1.7\n');
    const ok = await asAdmin(http().post('/api/v1/admin/media/files'))
      .field('folderId', '')
      .attach('files', pdf, {
        filename: 'a.pdf',
        contentType: 'application/pdf',
      })
      .expect(201);
    expect(ok.body[0].folderId).toBeNull();

    // What Swagger UI sends when the field is left at its placeholder.
    const bad = await asAdmin(http().post('/api/v1/admin/media/files'))
      .field('folderId', 'string')
      .attach('files', pdf, {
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
      .attach('files', Buffer.from('%PDF-1.7\n'), {
        filename: 'x.pdf',
        contentType: 'application/pdf',
      })
      .expect(404);
    expect(await prisma.mediaFile.count()).toBe(before);
  });
});
