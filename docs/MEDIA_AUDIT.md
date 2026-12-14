# Media Audit & Optimization Report (Day 2)

## 1. Summary of Gains

| Metric                                             | Before (Day 1)                                                         | After (Day 2)                                                                                                   | Change                                                                       |
| -------------------------------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Original source media quarantined out of `public/` | 49 raw files (`22,894,363` B / `21.83 MB`)                             | Moved to git-ignored `assets-src/` (back up externally)                                                         | **-100% raw bloat in `public/`**                                             |
| Total `public/` footprint                          | ~`25+ MB` unoptimized mixed media                                      | `282` files totaling `8,870,556` B (`8.46 MB`, 3 widths × 2 formats + videos + icons)                           | **Responsive delivery**                                                      |
| Largest event/gallery image served at 1280px       | `Gallery31.JPG` (`3,831,509` B / `3.65 MB`)                            | `gallery-06-1280.webp` (`146,700` B / `143.3 KB`), `gallery-08-1280.avif` (`129,300` B / `126.3 KB`)            | **`-96.2%` max image size (every `1280w` file `< 150 KB`)**                  |
| Hero background video (`hero-video`)               | `hero-video.mp4` (`2,151,986` B / `2.05 MB`, with audio/heavy bitrate) | `hero-video.mp4` (`552,581` B / `539.6 KB`), `hero-video.webm` (`566,171` B / `552.9 KB`), audio stripped, 720p | **`-74.3%` video payload; zero download on mobile/Save-Data/reduced-motion** |
| Unused dead video (`hero-vdo2.mp4`)                | `3,738,622` B (`3.57 MB`)                                              | **Removed permanently** (confirmed zero references in `src/`)                                                   | **`-3.57 MB` removed**                                                       |
| Mobile Home page transferred bytes (Lighthouse)    | `5,715,921` B                                                          | `1,417,823` B                                                                                                   | **`-75.2%` first-load transfer**                                             |

## 2. File Action Inventory

- **Removed (Confirmed Unused):**
  - `public/hero-vdo2.mp4` (`3,738,622` B) — verified zero references anywhere in `src/`.
- **Quarantined Out of Git Into `assets-src/unused/` (Pending Owner Confirmation Before Permanent Deletion):**
  - `logo.png` — unused duplicate; navbar/hero/footer use `techkriti-logo`.
  - `gallery28.jpeg` — unreferenced in `src/data/gallery.js` or `src/data/events3.ts` (`gallery.js` jumps from `gallery27` to `gallery29`).
- **Moved to Git-Ignored `assets-src/` (Originals Preserved Locally Only):**
  - All `public/gallery*.jpg|jpeg|JPG`, event images (`hackathon.jpeg`, `tech-exhibition.jpeg`, `startup-expo.png`, `pseudocode.png`, `codecrackers .png`, `Debugging.jpeg`, `fastest-typing.jpeg`, `memory-master.jpeg`, `mobile-gaming.jpeg`, `ver.jpeg`, `debate.jpeg`, `project-showcase.png`, `quiz.jpeg`), raw `hero-video.mp4`, and raw `1 MB` `techkriti-logo.png`.
  - **Owner Action:** Back up `assets-src/` to Drive / S3 / institutional archive so originals are preserved outside Git.
- **Generated Optimized `public/` Assets:**
  - `public/img/{gallery-01..30,event-*,hero-poster}-{480,800,1280}.{webp,avif}` (EXIF/GPS stripped via `sharp`, quality-tuned `<= 150 KB` at `1280w`).
  - `public/img/techkriti-logo-{256,512}.{webp,png}` (`techkriti-logo-256.webp`: `14.6 KB`; `techkriti-logo-512.webp`: `35.9 KB`).
  - `public/techkriti-logo.png` (`29.4 KB` optimized `256px` PNG preserved cleanly for untouched `/admin` and `/dashboard` views).
  - Favicons & PWA manifest: `public/favicon.ico`, `public/favicon-32x32.png`, `public/favicon.png`, `public/apple-touch-icon.png`, `public/icon-192.png`, `public/icon-512.png`, `public/site.webmanifest`.
  - Open Graph share card: `public/og-image.png` (`1200×630`, `88.3 KB`).

## 3. Reproducible Optimization Commands

- **Image & Icon Pipeline:**
  ```sh
  bun run optimize:media   # runs node scripts/optimize-media.ts against assets-src/
  bun run check:media      # fails if any public/ asset exceeds 400 KB (1.5 MB for hero video)
  ```
- **Video Transcoding & Poster Extraction (`ffmpeg` commands used):**
  ```sh
  # 720p H.264 MP4 (no audio, streaming faststart, target < 1.2 MB)
  ffmpeg -y -i assets-src/hero-video.mp4 -an -vf "scale='min(1280,iw)':-2" \
    -c:v libx264 -preset slow -crf 30 -maxrate 900k -bufsize 1800k -movflags +faststart public/hero-video.mp4

  # 720p VP9 WebM (no audio)
  ffmpeg -y -i assets-src/hero-video.mp4 -an -vf "scale='min(1280,iw)':-2" \
    -c:v libvpx-vp9 -b:v 750k -crf 34 -row-mt 1 public/hero-video.webm

  # Representative first-frame poster input for sharp WebP/AVIF generation
  ffmpeg -y -ss 00:00:01 -i assets-src/hero-video.mp4 -vframes 1 -vf "scale=1280:-2" assets-src/hero-frame.png
  ```
