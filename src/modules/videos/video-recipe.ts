import { z } from 'zod';

// What ffprobe says about a film, and what ffmpeg is told to make of it.

/** Seconds. */
export const MAX_SECONDS = 60;
/** Phones cut "one minute" a few frames too late. */
export const isTooLong = (seconds: number) => Math.round(seconds) > MAX_SECONDS;

export const CUTS = ['desktop', 'mobile'] as const;
export type CutName = (typeof CUTS)[number];

const FRAME_RATE = 30;
/** Reads a file only as a film, and nothing but that file: a playlist could name others. */
const ONLY_FILMS = [
  '-protocol_whitelist',
  'file',
  '-format_whitelist',
  'mov,matroska,webm',
];

const probeSchema = z.object({
  streams: z
    .array(
      z.object({
        index: z.int(),
        codec_type: z.string().optional(),
        width: z.int().optional(),
        height: z.int().optional(),
        level: z.int().optional(),
        avg_frame_rate: z.string().optional(),
        color_transfer: z.string().optional(),
        duration: z.coerce.number().optional(),
        /** The cover of a song is a video track too. */
        disposition: z.object({ attached_pic: z.int() }).partial().optional(),
      }),
    )
    .default([]),
  format: z.object({ duration: z.coerce.number().optional() }).default({}),
});

export interface Film {
  /** Which track of the file it is. */
  track: number;
  /** Null: the file doesn't say. */
  seconds: number | null;
  /** Pictures per second; null: the file doesn't say. */
  rate: number | null;
  /** The transfer curve of an HDR film. */
  hdr: 'arib-std-b67' | 'smpte2084' | null;
  level: number | null;
}

export const probeArgs = (path: string) => [
  '-v',
  'error',
  ...ONLY_FILMS,
  '-print_format',
  'json',
  '-show_format',
  '-show_streams',
  path,
];

/** The film in a file, from what ffprobe printed; null when there is none. */
export function filmIn(printed: string): Film | null {
  const { streams, format } = probeSchema.parse(JSON.parse(printed));
  const video = streams.find(
    ({ codec_type, disposition, width, height }) =>
      codec_type === 'video' && !disposition?.attached_pic && width && height,
  );
  if (!video) return null;
  const [pictures = 0, per = 0] = (video.avg_frame_rate ?? '')
    .split('/')
    .map(Number);
  const curve = video.color_transfer;
  return {
    track: video.index,
    seconds: video.duration || format.duration || null,
    rate: pictures > 0 && per > 0 ? pictures / per : null,
    hdr: curve === 'arib-std-b67' || curve === 'smpte2084' ? curve : null,
    level: video.level ?? null,
  };
}

const SHAPES: Record<CutName, string> = {
  /** Never enlarged. */
  desktop:
    "scale='min(1920,iw)':'min(1080,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
  /** The middle of the picture at 2:3, full height. */
  mobile: "crop='min(iw,ih*2/3)':'min(ih,iw*3/2)',scale=720:1080",
};

/**
 * HDR to the colours of ordinary screens. 203 nits is the white of HDR (BT.2408); with this curve a
 * grey card and white paper come out as bright as in a film that never was HDR.
 */
const toneMap = (curve: string) =>
  [
    `zscale=tin=${curve}:min=bt2020nc:pin=bt2020:rin=tv:t=linear:npl=203`,
    'format=gbrpf32le',
    'zscale=p=bt709',
    'tonemap=tonemap=mobius:desat=0',
    'zscale=t=bt709:m=bt709:r=tv',
  ].join(',');

/** The size and colours of a version. A lower rate stays as it is. */
export const filterOf = (cut: CutName, { rate, hdr }: Film) =>
  [
    ...(rate === null || rate > FRAME_RATE + 0.01 ? [`fps=${FRAME_RATE}`] : []),
    SHAPES[cut],
    ...(hdr ? [toneMap(hdr)] : []),
    'format=yuv420p',
  ].join(',');

/** No sound, and nothing about the place, the phone or the day. */
const BARE = ['-an', '-map_metadata', '-1', '-map_chapters', '-1'];

/**
 * A version without any loss, which its files are made from. Shrinking a 4K film and encoding it in
 * one go takes 900 MB of memory, all a small server's worker has; one after the other 550 MB.
 */
export const masterArgs = (
  input: string,
  cut: CutName,
  film: Film,
  output: string,
) => [
  ...ONLY_FILMS,
  '-threads',
  '2',
  '-i',
  input,
  '-map',
  `0:${film.track}`,
  ...BARE,
  // The length a file claims can be wrong: enough to see that it is too long, and no more.
  '-t',
  String(MAX_SECONDS + 2),
  '-vf',
  filterOf(cut, film),
  '-c:v',
  'libx264',
  '-preset',
  'ultrafast',
  '-qp',
  '0',
  '-threads',
  '4',
  output,
];
/** At most, for one second of it: half of what its pictures take without any compression. */
export const MASTER_BYTES_PER_SECOND = (1920 * 1080 * 1.5 * FRAME_RATE) / 2;

const H264 = {
  desktop: { level: '4.0', crf: '29', maxrate: '2200k', bufsize: '4400k' },
  mobile: { level: '3.1', crf: '30', maxrate: '1300k', bufsize: '2600k' },
} as const;

/** From best to worst: a browser takes the first one it can play. */
export const CODECS = ['av1', 'h264'] as const;
export type Codec = (typeof CODECS)[number];

export function encodeArgs(
  master: string,
  cut: CutName,
  codec: Codec,
  output: string,
): string[] {
  const { level, crf, maxrate, bufsize } = H264[cut];
  // libaom 3.6 can crash at its usual look-ahead of 35 pictures: a real film did it each time.
  const how =
    codec === 'av1'
      ? '-c:v libaom-av1 -cpu-used 6 -row-mt 1 -crf 45 -b:v 0 -g 150 -lag-in-frames 19'
      : `-c:v libx264 -preset slow -profile:v high -level ${level} -refs 4 -g 120 -crf ${crf} -maxrate ${maxrate} -bufsize ${bufsize}`;
  return [
    '-threads',
    '2',
    '-i',
    master,
    ...BARE,
    ...how.split(' '),
    '-pix_fmt',
    'yuv420p',
    '-threads',
    '4',
    // Starts to play before it is loaded.
    '-movflags',
    '+faststart',
    output,
  ];
}

/** The first picture that isn't black (films often fade in), or simply the first. */
export const pictureArgs = (
  master: string,
  output: string,
  { evenBlack }: { evenBlack: boolean },
) => [
  '-i',
  master,
  ...(evenBlack
    ? []
    : [
        '-vf',
        'blackframe=amount=0:threshold=32,metadata=select:key=lavfi.blackframe.pblack:value=90:function=less',
      ]),
  '-frames:v',
  '1',
  output,
];

/** What a browser is told, so it skips a file it can't play. */
export function typeOf(codec: Codec, level: number | null): string {
  if (codec === 'h264') return 'video/mp4';
  if (level === null || level < 0 || level > 23)
    throw new Error(`An AV1 file without a usable level (${level})`);
  return `video/mp4; codecs="av01.0.${String(level).padStart(2, '0')}M.08"`;
}
