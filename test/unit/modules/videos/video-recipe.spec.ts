import {
  encodeArgs,
  filmIn,
  filterOf,
  isTooLong,
  typeOf,
  type Film,
} from '@src/modules/videos/video-recipe.js';

const film: Film = {
  track: 0,
  seconds: 10,
  rate: 30,
  hdr: null,
  level: null,
};
const printed = (streams: object[], format: object = {}) =>
  JSON.stringify({ streams, format });
const video = { index: 1, codec_type: 'video', width: 1920, height: 1080 };

describe('What ffprobe says', () => {
  it('finds the film beside the sound', () => {
    expect(
      filmIn(
        printed([
          { index: 0, codec_type: 'audio' },
          {
            ...video,
            avg_frame_rate: '30000/1001',
            color_transfer: 'arib-std-b67',
            duration: '12.5',
          },
        ]),
      ),
    ).toEqual({
      track: 1,
      seconds: 12.5,
      rate: 30000 / 1001,
      hdr: 'arib-std-b67',
      level: null,
    });
  });

  it('takes no sound for a film, not even with a cover picture', () => {
    expect(filmIn(printed([{ index: 0, codec_type: 'audio' }]))).toBeNull();
    const cover = { ...video, disposition: { attached_pic: 1 } };
    expect(filmIn(printed([cover]))).toBeNull();
    expect(filmIn('{}')).toBeNull();
  });

  it('says when the length and the rate are unknown', () => {
    expect(
      filmIn(printed([{ ...video, avg_frame_rate: '0/0' }])),
    ).toMatchObject({ seconds: null, rate: null });
    // Then the file as a whole may know.
    expect(filmIn(printed([video], { duration: '7.0' }))?.seconds).toBe(7);
  });

  it('allows a minute, and the few frames phones add to it', () => {
    expect([60, 60.2, 60.6, 75].map(isTooLong)).toEqual([
      false,
      false,
      true,
      true,
    ]);
  });
});

describe('What ffmpeg is told', () => {
  it('lowers the rate, and never raises it', () => {
    const lowers = (rate: number | null) =>
      filterOf('desktop', { ...film, rate }).startsWith('fps=30,');
    expect([60, 59.94, null].map(lowers)).toEqual([true, true, true]);
    expect([30, 30000 / 1001, 25, 24].map(lowers)).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  it('changes the colours of HDR films only', () => {
    expect(filterOf('mobile', film)).not.toContain('tonemap');
    expect(filterOf('mobile', { ...film, hdr: 'smpte2084' })).toContain(
      'zscale=tin=smpte2084',
    );
  });

  it('takes sound and metadata out of every file', () => {
    for (const cut of ['desktop', 'mobile'] as const)
      for (const codec of ['av1', 'h264'] as const) {
        const args = encodeArgs('in', cut, codec, 'out').join(' ');
        expect(args).toContain('-an -map_metadata -1');
        expect(args).toContain('+faststart');
      }
  });

  it('names the level the file really has', () => {
    expect(typeOf('av1', 8)).toBe('video/mp4; codecs="av01.0.08M.08"');
    expect(typeOf('av1', 5)).toBe('video/mp4; codecs="av01.0.05M.08"');
    expect(typeOf('h264', 40)).toBe('video/mp4');
    expect(() => typeOf('av1', -99)).toThrow();
  });
});
