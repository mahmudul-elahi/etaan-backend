import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { DAY } from '@src/core/time/dhaka-day.js';
import { VideosService } from '@src/modules/videos/videos.service.js';
import { startConsole, type StaffConsole } from '../helpers/staff-console.js';

// ConfigModule reads the environment when app.module is imported.
const { storageRoot, noAv1 } = await vi.hoisted(async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'etaan-videos-'));
  process.env.STOREFRONT_URL = '';
  process.env.MEDIA_DISK = 'local';
  process.env.MEDIA_LOCAL_ROOT = storageRoot;
  process.env.MEDIA_PUBLIC_URL = '';
  // An ffmpeg whose AV1 encoder crashes while this file exists.
  const noAv1 = path.join(storageRoot, 'no-av1');
  const ffmpeg = path.join(storageRoot, 'ffmpeg.sh');
  fs.writeFileSync(
    ffmpeg,
    `#!/bin/sh
case "$*" in *libaom-av1*) [ -e '${noAv1}' ] && { echo crash >&2; exit 134; } ;; esac
exec ffmpeg "$@"
`,
    { mode: 0o755 },
  );
  process.env.FFMPEG_PATH = ffmpeg;
  return { storageRoot, noAv1 };
});

const hasFfmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

const PART = 3 * 1024 * 1024;

describe('Videos for the home page (e2e)', () => {
  let shop: StaffConsole;
  let editor: Awaited<ReturnType<StaffConsole['signIn']>>['call'];
  let viewer: typeof editor;
  let homeBefore: { value: unknown; version: number };
  const folder = mkdtempSync(join(tmpdir(), 'etaan-films-'));
  const ids: string[] = [];

  beforeAll(async () => {
    shop = await startConsole();
    ({ call: editor } = await shop.signIn('contentEditor'));
    ({ call: viewer } = await shop.signIn('viewer'));
    homeBefore = await shop.prisma.siteSetting.findUniqueOrThrow({
      where: { key: 'home' },
    });
  });

  afterAll(async () => {
    const { prisma } = shop;
    await prisma.siteSetting.update({
      where: { key: 'home' },
      data: homeBefore as { value: object; version: number },
    });
    await prisma.mediaFile.deleteMany({
      where: {
        usages: { some: { entityType: 'video', entityId: { in: ids } } },
      },
    });
    await prisma.video.deleteMany({ where: { id: { in: ids } } });
    await shop.close();
    rmSync(folder, { recursive: true, force: true });
    rmSync(storageRoot, { recursive: true, force: true });
  });

  const announce = async (bytes: number) => {
    const made = await editor('post', '/admin/videos', {
      contentType: 'video/quicktime',
      bytes,
    });
    expect(made.status).toBe(201);
    ids.push(made.data.videoId);
    return made.data as { videoId: string; partBytes: number; parts: number };
  };
  const send = (videoId: string, n: number | string, data: Buffer) =>
    editor('put', `/admin/videos/${videoId}/parts/${n}`, {
      contentType: 'application/octet-stream',
      data: data.toString('base64'),
    });
  const complete = (videoId: string) =>
    editor('post', `/admin/videos/${videoId}/complete`);
  const upload = async (film: Buffer) => {
    const { videoId, partBytes, parts } = await announce(film.length);
    for (let n = 1; n <= parts; n++)
      await send(videoId, n, film.subarray((n - 1) * partBytes, n * partBytes));
    expect(await complete(videoId)).toMatchObject({
      status: 200,
      data: { videoId, status: 'processing', desktop: null, mobile: null },
    });
    return videoId;
  };
  const finished = (videoId: string) =>
    vi.waitFor(
      async () => {
        const { data } = await editor('get', `/admin/videos/${videoId}`);
        expect(data.status).not.toBe('processing');
        return data;
      },
      { timeout: 55_000, interval: 300 },
    );
  const film = (name: string, ...args: string[]) => {
    const path = join(folder, name);
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...args, path]);
    return readFileSync(path);
  };
  const home = async () =>
    (await editor('get', '/admin/content/home')).data as {
      version: number;
      sections: any[];
    };
  const saveHome = async (...sections: object[]) =>
    editor('put', '/admin/content/home', {
      version: (await home()).version,
      sections,
    });
  const shopHome = async () =>
    (await shop.send('get', '/content/home')).data.sections as any[];
  const banner = {
    type: 'promoBanner',
    href: '/c/men',
    desktopImage: null,
    mobileImage: null,
  };
  const picture = {
    src: '/mock/hero.webp',
    alt: 'Chosen',
    width: 100,
    height: 50,
  };
  /** A video the queue knows nothing of. */
  const addRow = async (data: object = {}) => {
    const { videoId } = await announce(10);
    await shop.prisma.video.update({
      where: { id: videoId },
      data: { status: 'processing', ...data },
    });
    return videoId;
  };

  it('takes only what was agreed', async () => {
    const wrong = [
      { contentType: 'video/webm', bytes: 10 },
      { contentType: 'video/mp4', bytes: 0 },
      { contentType: 'video/mp4', bytes: 209_715_201 },
    ];
    for (const body of wrong)
      expect((await editor('post', '/admin/videos', body)).status).toBe(422);
    const body = { contentType: 'video/mp4', bytes: 209_715_200 };
    expect((await viewer('post', '/admin/videos', body)).status).toBe(403);
    expect((await shop.send('post', '/admin/videos', body)).status).toBe(401);

    const made = await announce(209_715_200);
    expect(made).toMatchObject({ partBytes: PART, parts: 67 });
    expect(made.videoId).toMatch(/^vid_[a-z0-9]{10,40}$/);
    const one = Buffer.from('x');
    for (const n of [0, 68, '1.5', 'x'])
      expect((await send(made.videoId, n, one)).status).toBe(422);
    expect((await send(made.videoId, 1, Buffer.alloc(PART + 1))).status).toBe(
      422,
    );
    expect((await send(made.videoId, 67, Buffer.alloc(PART))).status).toBe(204);
    expect((await send('vid_aaaaaaaaaaaa', 1, one)).status).toBe(404);
    // An upload isn't a video before its last piece.
    expect((await editor('get', `/admin/videos/${made.videoId}`)).status).toBe(
      404,
    );
  });

  it('misses a piece, and a total that is wrong', async () => {
    const { videoId } = await announce(PART + 2);
    await send(videoId, 1, Buffer.alloc(PART));
    expect(await complete(videoId)).toMatchObject({
      status: 422,
      error: { code: 'VALIDATION_FAILED' },
    });
    await send(videoId, 2, Buffer.alloc(3));
    expect((await complete(videoId)).status).toBe(422);
    // The same piece again: the last one counts.
    await send(videoId, 2, Buffer.alloc(2));
    const [first, second] = await Promise.all([
      complete(videoId),
      complete(videoId),
    ]);
    expect(first).toMatchObject({
      status: 200,
      data: { status: 'processing' },
    });
    expect(second).toMatchObject(first);
    expect((await send(videoId, 2, Buffer.alloc(2))).status).toBe(409);
    // Nothing but zeros.
    expect(await finished(videoId)).toMatchObject({
      status: 'failed',
      problem: 'notVideo',
      desktop: null,
      mobile: null,
    });
  });

  it('keeps a banner back until its video is ready', async () => {
    const videoId = await addRow();
    const video = { videoId, alt: 'A walk by the river' };
    const saved = await saveHome(
      { ...banner, video },
      { ...banner, video, desktopImage: picture, mobileImage: picture },
      { ...banner, video, desktopImage: picture },
    );
    expect(saved).toMatchObject({ status: 200 });
    expect(saved.data.sections[0]).toMatchObject({
      desktopImage: null,
      video: { ...video, status: 'processing', problem: null, desktop: null },
    });
    const seen = await shopHome();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ desktopImage: picture, video: null });

    // A website that doesn't know the field: the video stays.
    const { sections } = await home();
    const old = sections.map(({ video: _video, ...section }) => section);
    expect((await saveHome(...old)).data.sections).toEqual(sections);
    const row = () =>
      shop.prisma.video.findUniqueOrThrow({ where: { id: videoId } });
    expect((await row()).unusedSince).toBeNull();

    const without = await saveHome({ ...sections[0], video: null });
    expect(without).toMatchObject({
      status: 422,
      error: { fieldErrors: { 'sections.0.desktopImage': ['invalid'] } },
    });
    expect((await saveHome({ ...sections[1], video: null })).status).toBe(200);
    expect((await row()).unusedSince).not.toBeNull();
    for (const wrong of [
      { videoId: 'vid_aaaaaaaaaaaa', alt: 'x' },
      { videoId, alt: '' },
    ])
      expect((await saveHome({ ...banner, video: wrong })).status).toBe(422);
  });

  it('deletes what nobody finished or used', async () => {
    const ago = (days: number) => new Date(Date.now() - days * DAY - 1000);
    const { prisma } = shop;
    const used = await addRow({ status: 'failed', createdAt: ago(30) });
    await saveHome({
      ...banner,
      desktopImage: picture,
      mobileImage: picture,
      video: { videoId: used, alt: 'x' },
    });
    const { videoId: unfinished } = await announce(1);
    await send(unfinished, 1, Buffer.from('x'));
    await prisma.video.update({
      where: { id: unfinished },
      data: { createdAt: ago(1) },
    });
    const unused = await addRow({ status: 'failed', unusedSince: ago(7) });
    const recent = await addRow({ status: 'failed', unusedSince: ago(6) });
    const waiting = await addRow({ unusedSince: ago(9) });
    await shop.app.get(VideosService).removeOld();
    const left = await prisma.video.findMany({
      where: { id: { in: [used, unfinished, unused, recent, waiting] } },
    });
    expect(left.map(({ id }) => id).sort()).toEqual(
      [used, recent, waiting].sort(),
    );
    expect((await complete(unfinished)).status).toBe(404);
  });

  describe.runIf(hasFfmpeg)('with ffmpeg', () => {
    it('does without AV1 when that encoder crashes', async () => {
      writeFileSync(noAv1, '');
      try {
        const videoId = await upload(
          film(
            'plain.mp4',
            ...'-f lavfi -i testsrc2=size=640x360:rate=30:duration=1'.split(
              ' ',
            ),
            ...'-c:v libx264 -pix_fmt yuv420p'.split(' '),
          ),
        );
        const ready = await finished(videoId);
        expect(ready).toMatchObject({ status: 'ready', problem: null });
        for (const cut of ['desktop', 'mobile'])
          expect(ready[cut].sources).toEqual([
            { src: expect.stringMatching(/-h264$/), type: 'video/mp4' },
          ]);
      } finally {
        rmSync(noAv1);
      }
    });

    it('makes four files and two pictures of an HDR film', async () => {
      // Black at first, with sound, a place and a phone, 60 pictures a second.
      const original = film(
        'hdr.mov',
        ...'-f lavfi -i testsrc2=size=1280x720:rate=60:duration=1'.split(' '),
        ...'-f lavfi -i sine=duration=1'.split(' '),
        '-vf',
        "noise=alls=60:allf=t,drawbox=c=black:t=fill:enable='lt(t,0.3)',format=yuv420p10le",
        ...'-c:v libx265 -preset ultrafast -b:v 60M'.split(' '),
        '-x265-params',
        'log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc',
        ...'-color_primaries bt2020 -color_trc arib-std-b67'.split(' '),
        ...'-colorspace bt2020nc -movflags use_metadata_tags'.split(' '),
        '-metadata',
        'com.apple.quicktime.location.ISO6709=+23.8103+090.4125/',
        '-metadata',
        'com.apple.quicktime.model=iPhone 17',
      );
      expect(original.length).toBeGreaterThan(PART);
      expect(original.includes('+23.8103')).toBe(true);

      const videoId = await upload(original);
      const alt = 'A walk by the river';
      await saveHome({ ...banner, video: { videoId, alt } });
      const ready = await finished(videoId);
      expect(ready).toMatchObject({ status: 'ready', problem: null });

      const sizes = { desktop: '1280,720', mobile: '720,1080' };
      for (const cut of ['desktop', 'mobile'] as const) {
        const [av1, h264] = ready[cut].sources;
        expect(ready[cut].sources).toHaveLength(2);
        expect(av1.type).toMatch(/^video\/mp4; codecs="av01\.0\.\d\dM\.08"$/);
        expect(h264.type).toBe('video/mp4');
        for (const { src } of [av1, h264]) {
          expect(src).toMatch(/^\/media\/video\/[\w-]{1,120}$/);
          const { body, headers } = await request(shop.app.getHttpServer())
            .get(`/api${src}`)
            .expect(200);
          expect(headers['content-type']).toBe('video/mp4');
          expect(body.includes('+23.8103')).toBe(false);
          expect(body.includes('iPhone')).toBe(false);
          // The index comes first, so it plays while it loads.
          expect(body.indexOf('moov')).toBeLessThan(body.indexOf('mdat'));
          const path = join(folder, 'got.mp4');
          writeFileSync(path, body);
          const said = execFileSync('ffprobe', [
            ...'-v error -of csv=p=0 -show_entries'.split(' '),
            'stream=codec_type,width,height,color_transfer,avg_frame_rate',
            path,
          ]);
          expect(said.toString().trim()).toBe(`video,${sizes[cut]},bt709,30/1`);
        }
      }

      const [seen] = await shopHome();
      expect(seen.video).toEqual({
        desktop: ready.desktop,
        mobile: ready.mobile,
      });
      expect(seen.desktopImage).toMatchObject({
        alt,
        width: 1280,
        height: 720,
      });
      expect(seen.mobileImage).toMatchObject({ alt, width: 720, height: 1080 });
      const { data: photo } = await shop.send('get', seen.desktopImage.src);
      expect(photo.contentType).toBe('image/webp');
      const { default: sharp } = await import('sharp');
      const { channels } = await sharp(
        Buffer.from(photo.data, 'base64'),
      ).stats();
      // Not the black start.
      expect(Math.max(...channels.map(({ mean }) => mean))).toBeGreaterThan(60);
      // Its pictures aren't in the staff's photo library.
      const { id } = await shop.prisma.mediaFile.findFirstOrThrow({
        where: { name: `${videoId}-desktop.webp` },
      });
      const { data: photos } = await editor('get', '/admin/media');
      expect(JSON.stringify(photos ?? '')).not.toContain(
        id.replaceAll('-', ''),
      );

      // The pieces are gone, and later so is everything else.
      const kept = () =>
        execFileSync('find', [storageRoot, '-type', 'f']).toString();
      expect(kept()).not.toContain(`video-parts/${videoId}`);
      expect(kept()).toContain(`videos/${videoId}`);
      await saveHome();
      await shop.prisma.video.update({
        where: { id: videoId },
        data: { unusedSince: new Date(Date.now() - 8 * DAY) },
      });
      await shop.app.get(VideosService).removeOld();
      expect(kept()).not.toContain(videoId);
      expect(kept()).not.toContain(id);
      expect((await shop.send('get', seen.desktopImage.src)).status).toBe(404);
    });

    it('sends parts of a file', async () => {
      const small = ['-f', 'lavfi', '-i', 'testsrc=size=64x48:rate=5'];
      const videoId = await upload(film('small.mp4', ...small, '-t', '1'));
      const { desktop } = await finished(videoId);
      const url = `/api${desktop.sources[1].src}`;
      const get = (range?: string) => {
        const call = request(shop.app.getHttpServer()).get(url);
        return range ? call.set('Range', range) : call;
      };
      const whole = await get().expect(200);
      const total = whole.body.length;
      expect(whole.headers).toMatchObject({
        'accept-ranges': 'bytes',
        'content-length': String(total),
        'cache-control': 'public, max-age=31536000, immutable',
      });
      // The first question of an iPhone.
      const start = await get('bytes=0-1').expect(206);
      expect(start.headers).toMatchObject({
        'content-range': `bytes 0-1/${total}`,
        'content-length': '2',
        'content-type': 'video/mp4',
      });
      expect(start.body).toEqual(whole.body.subarray(0, 2));
      const end = await get('bytes=-10').expect(206);
      expect(end.body).toEqual(whole.body.subarray(-10));
      const beyond = await get(`bytes=${total}-`).expect(416);
      expect(beyond.headers['content-range']).toBe(`bytes */${total}`);
      const head = await request(shop.app.getHttpServer()).head(url);
      expect(head.status).toBe(200);
      expect(head.headers).toMatchObject({
        'accept-ranges': 'bytes',
        'content-length': String(total),
        'content-type': 'video/mp4',
      });
      for (const id of ['nothing', `${videoId}-9-desktop-av1`])
        await request(shop.app.getHttpServer())
          .get(`/api/media/video/${id}`)
          .expect(404);
    });

    it('says what is wrong with a film', async () => {
      const long = ['-f', 'lavfi', '-i', 'color=size=64x64:rate=2'];
      const song = ['-f', 'lavfi', '-i', 'sine=duration=1'];
      const cover = film('cover.png', ...long, '-frames:v', '1');
      expect(cover.length).toBeGreaterThan(0);
      const wrong = [
        [film('long.mp4', ...long, '-t', '62'), 'tooLong'],
        [
          film(
            'song.mp4',
            ...song,
            '-i',
            join(folder, 'cover.png'),
            ...'-map 0 -map 1'.split(' '),
            ...'-c:v copy -disposition:v attached_pic'.split(' '),
          ),
          'notVideo',
        ],
        [Buffer.from('#EXTM3U\n#EXTINF:1,\n/etc/hostname\n'), 'notVideo'],
      ] as const;
      for (const [data, problem] of wrong) {
        const videoId = await upload(data);
        expect(await finished(videoId)).toMatchObject({
          status: 'failed',
          problem,
        });
      }
    });

    it('starts again what a restart stopped', async () => {
      const small = ['-f', 'lavfi', '-i', 'testsrc=size=64x48:rate=5'];
      const data = film('again.mp4', ...small, '-t', '1');
      const { videoId } = await announce(data.length);
      await send(videoId, 1, data);
      // As the worker left it: nothing is in the queue.
      await shop.prisma.video.update({
        where: { id: videoId },
        data: { status: 'processing', tries: 1 },
      });
      await shop.app.get(VideosService).startWaiting();
      await shop.app.get(VideosService).startWaiting();
      expect((await finished(videoId)).status).toBe('ready');
      const { tries } = await shop.prisma.video.findUniqueOrThrow({
        where: { id: videoId },
      });
      expect(tries).toBe(2);
    });
  });
});
