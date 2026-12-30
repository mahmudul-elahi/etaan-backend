# Videos in the home page banners: built

**For:** the frontend developer. **From:** the Etaan backend. **Date:** 30 December 2026.

This is the reply to "Etaan: videos in the home page banners". All four sections are built as you wrote them.
**It is live since 30 December 2026** (backend `b564e13`), and so is your version `94c5062`, with `bannerVideo` still off.

We ran `94c5062` with `bannerVideo` on against this backend on a PC, in Chromium: a 6 MB film uploaded in the admin,
prepared in about 30 seconds, saved in a "Banner without text" and played in the shop at computer and phone size. `Range`
gave 206 and 416 through your website. No failed calls. Still open: a real iPhone HDR film, Safari, and the time a film
takes on the live server.

**To switch it on:** add `bannerVideo` to `ADMIN_MODULES`, which needs a new build of the website. From then on the
fixed film of the big banner is gone until staff upload one, so have that film ready.

**One fault to fix first:** `/media/video/{id}` hangs for up to a minute when the film doesn't exist; films that exist are
fine. In `src/lib/api-handlers/media-video.ts`, `await answer.data?.cancel()` never finishes, probably because Next.js
keeps a second copy of the answer. With `void answer.data?.cancel().catch(() => undefined);` instead, your version
answered 404 in 3 ms.

## Your three questions

### 1. Can we build it as written?

Yes. These are the points your document left open, or where we do a little more:

| Case                                                     | What you get                                                              |
| -------------------------------------------------------- | ------------------------------------------------------------------------- |
| `GET /admin/videos/{id}` before `complete`               | 404. An upload is a video from its last piece on                          |
| Saving the home page with such an upload                 | 422 on `sections.{n}.video`, as for an unknown `videoId`                  |
| A piece after `complete`                                 | 409 `VIDEO_COMPLETED`                                                     |
| A piece with a wrong `n`, or bigger than `partBytes`     | 422                                                                       |
| Any call for an upload older than 24 hours               | 404: please start again with `POST /admin/videos`                         |
| `POST /admin/videos` while the server has no room        | 503 `UNAVAILABLE`                                                         |
| `null` picture without a video                           | 422 on `sections.{n}.desktopImage` or `sections.{n}.mobileImage`          |
| Only one of the two pictures chosen                      | The shop gets the chosen one, and the video's first picture for the other |
| Banner with both pictures, video processing or failed    | The shop gets the banner with its pictures and `video: null`              |
| Banner without both pictures, video processing or failed | Left out of the shop                                                      |

- **60 seconds:** we round to whole seconds, because phones often make 60.2 of a minute. 60.4 is fine, 60.6 is `tooLong`.
- **First picture:** the first one that isn't black, since many films fade in. It can differ from the video's very
  first frame.
- **Phone version:** always 720 × 1080, as you wrote, so a small film is enlarged for it. The wide one never is.
- **`POST /admin/videos`** takes an `Idempotency-Key`, like our other calls that make something.
- **Activity log:** no new action or kind. A banner with a video reads `promoBanner (video)` in the `sections` change.

### 2. ffmpeg, and how long does a 60-second 4K film take?

The live server has ffmpeg 5.1.9 with `libaom-av1` and `libx264`, and `zscale` for HDR.

**Expect 15 to 40 minutes for a full minute of 4K HDR.** We measured 66 seconds for a 4-second film on a PC with 4
cores, so about 17 minutes for 60 seconds. We did not measure on the live server; its 4 cores are shared with other
sites and probably slower. Shorter and smaller films take less, in proportion. After 2 hours we stop and answer `failed`.

Videos wait for each other, so a second one can stay on `processing` for the time of both. **Please tell staff that they
can save and close the page**; the banner appears by itself when the video is ready.

### 3. How much disk space is free?

107 GB of 232 GB, shared with the other sites on the server. By your own figures a finished video takes about 26 MB, so
space is not a limit. We don't keep the original.

## The files

- `GET /media/video/{fileId}` needs your `X-Storefront-Key`, like photos.
- Please pass on `Range`, `If-Range` and `If-None-Match` to us, and `Content-Range`, `Accept-Ranges`, `Content-Length`,
  `ETag` and the status (200, 206, 304, 416) back to the visitor.
- Files come with `Cache-Control: public, max-age=31536000, immutable`.

## Going live, and back

- The version before, `b59ca89`, also works with the new backend: it ignores the new field, and when it saves the home
  page without `video`, the saved video stays.
- **Before you switch your part off again,** give every banner both pictures. `GET /admin/content/home` answers
  `desktopImage: null` where staff chose none, and `b59ca89` can't read that.
