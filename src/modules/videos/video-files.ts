import type { Prisma, Video } from '../../generated/prisma/client.js';

// Where the files of a video are, and how a stored version of it looks.

/** What the website's server takes in one request. */
export const PART_BYTES = 3 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 200 * 1024 * 1024;

/** One version: the best file first. */
export interface StoredCut {
  sources: { fileId: string; type: string }[];
  /** Its first picture, a photo of the media library. */
  poster: { mediaId: string; width: number; height: number };
}

export const VIDEO_ID = /^vid_[a-z0-9]{10,40}$/;
const FILE_ID = /^vid_[a-z0-9]{10,40}-\d{1,3}-[a-z]+-[a-z0-9]+$/;

export const PARTS_PREFIX = 'video-parts/';
const VIDEOS_PREFIX = 'videos/';

/** The pieces of an upload. */
export const partsOf = (videoId: string) => `${PARTS_PREFIX}${videoId}/`;
export const partKey = (videoId: string, n: number) =>
  `${partsOf(videoId)}${n}`;
/** The upload a piece belongs to. */
export const videoOfPart = (key: string) => key.split('/')[1] ?? '';

/** Every file ever made of a video, also by a conversion that was stopped. */
export const filesOf = (videoId: string) => `${VIDEOS_PREFIX}${videoId}-`;
/** Another one for each try: a file never changes at its address. */
export const newFileId = (
  { id, tries }: Pick<Video, 'id' | 'tries'>,
  cut: string,
  codec: string,
) => `${id}-${tries}-${cut}-${codec}`;
export const isFileId = (fileId: string) => FILE_ID.test(fileId);
export const fileKey = (fileId: string) => `${VIDEOS_PREFIX}${fileId}.mp4`;

const storedCut = (cut: Prisma.JsonValue) => cut as unknown as StoredCut | null;

/** Both versions, once the video is ready. */
export function cutsOf(video: Video | undefined) {
  if (video?.status !== 'ready') return null;
  const [desktop, mobile] = [storedCut(video.desktop), storedCut(video.mobile)];
  return desktop && mobile ? { desktop, mobile } : null;
}

/** A version as pages need it. */
export const toCut = ({ sources }: StoredCut) => ({
  sources: sources.map(({ fileId, type }) => ({
    src: `/media/video/${fileId}`,
    type,
  })),
});

/** A video as staff see it. */
export function toVideo(video: Video) {
  const cuts = cutsOf(video);
  return {
    videoId: video.id,
    status: video.status,
    problem: video.problem,
    desktop: cuts && toCut(cuts.desktop),
    mobile: cuts && toCut(cuts.mobile),
  };
}
