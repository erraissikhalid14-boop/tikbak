# TikTok downloader root-cause fixes

## Root causes fixed

1. **CDN status was never validated** — `src/services/tiktok.service.ts` now checks the TikTok CDN HTTP status before returning a stream. A 403/404 is reported as `DOWNLOAD_FAILED` with the upstream status instead of being written into an MP4 file.
2. **Direct scrape failures were swallowed** — the extractor now supports both `__UNIVERSAL_DATA_FOR_REHYDRATION__` and `SIGI_STATE`, tolerates script attribute order/casing, validates extracted media URLs, checks TikWM's `code`/`msg`, and reports `EXTRACTOR_ERROR` with strategy failure details.
3. **The direct TikTok URL was unreliable from a server IP** — TikWM is now the default strategy because its returned media URL downloaded successfully in Railway-like server conditions. `TIKTOK_STRATEGY=direct` remains available as an override, with fallback still attempted.
4. **`ffmpeg-static` overrode Railway's system FFmpeg** — `src/services/converter.service.ts` no longer sets the bundled binary. It uses `/usr/bin/ffmpeg` through `PATH`, or an explicit `FFMPEG_PATH` when supplied. Conversion failures return `FFMPEG_ERROR`.
5. **Download writes were not safely finalized** — the stream pipeline now uses exclusive temp files, checks stream/write errors, enforces the size limit, rejects empty files, and removes partial files on failure.
6. **Generic error masking** — `src/middlewares/errorHandler.ts` preserves `AppError` codes, maps Axios failures to `DOWNLOAD_FAILED`, logs the original stack plus the first source location, and sends the descriptive message/code to clients.
7. **URL validation was too permissive** — `src/middlewares/validateRequest.ts` now requires an absolute HTTP(S) TikTok URL and returns `INVALID_TIKTOK_URL`; the resolve endpoint uses the same validation.

## Verification

- `npm run build` — passed.
- `/api/v1/health` — HTTP 200.
- Invalid host to `/api/v1/download` — HTTP 400, `INVALID_TIKTOK_URL`.
- Valid TikTok URL via TikWM fallback — extraction succeeded.
- MP4 download — HTTP 201; generated file was recognized by `ffprobe` as MP4, duration ~10.5 seconds, 2,004,627 bytes.
- MP3 conversion — HTTP 201; generated file was recognized by `ffprobe` as MP3, duration ~10.6 seconds, 254,053 bytes.
- Both generated files were successfully served by `/api/v1/files/:fileName`.
- Temp directory — writable; system FFmpeg — `/usr/bin/ffmpeg`.

The archive did not contain an ESLint configuration, so `npm run lint` cannot run until the project adds one; this is unrelated to the downloader runtime fix.
