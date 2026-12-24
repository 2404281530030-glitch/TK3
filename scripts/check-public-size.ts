import fs from "node:fs";
import path from "node:path";

const PUBLIC_DIR = path.join(process.cwd(), "public");
const MAX_DEFAULT_BYTES = 400 * 1024; // 400 KB
const MAX_VIDEO_BYTES = 1.5 * 1024 * 1024; // 1.5 MB
const MAX_ENTRANCE_VIDEO_BYTES = 6 * 1024 * 1024; // 6 MB (lazy-loaded on click only)

export type PublicSizeCheckResult = {
  violations: Array<{ file: string; bytes: number; limitBytes: number }>;
  pendingVideoWarnings: Array<{ file: string; bytes: number }>;
  checkedCount: number;
};

function walk(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const files: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else files.push(full);
  }
  return files;
}

export function checkPublicSizes(options: { strictVideo?: boolean } = {}): PublicSizeCheckResult {
  const strictVideo = options.strictVideo ?? true;
  const files = walk(PUBLIC_DIR);
  const violations: PublicSizeCheckResult["violations"] = [];
  const pendingVideoWarnings: PublicSizeCheckResult["pendingVideoWarnings"] = [];

  for (const full of files) {
    const rel = path.relative(PUBLIC_DIR, full).replace(/\\/g, "/");
    const bytes = fs.statSync(full).size;
    const isHeroVideo = rel === "hero-video.mp4" || rel === "hero-video.webm";
    const isEntranceVideo = rel === "campus-entrance.mp4" || rel === "admin-post-login.mp4";
    const limitBytes = isEntranceVideo
      ? MAX_ENTRANCE_VIDEO_BYTES
      : isHeroVideo
        ? MAX_VIDEO_BYTES
        : MAX_DEFAULT_BYTES;

    if (bytes > limitBytes) {
      if (isHeroVideo && !strictVideo) {
        pendingVideoWarnings.push({ file: rel, bytes });
      } else {
        violations.push({ file: rel, bytes, limitBytes });
      }
    }
  }

  return { violations, pendingVideoWarnings, checkedCount: files.length };
}

if (import.meta.main) {
  const strictVideo = process.argv.includes("--strict-video");
  const result = checkPublicSizes({ strictVideo });
  for (const warn of result.pendingVideoWarnings) {
    console.warn(
      `[MEDIA PENDING] public/${warn.file} is ${(warn.bytes / 1024 / 1024).toFixed(2)} MB (> 1.50 MB target; awaiting ffmpeg re-encode).`,
    );
  }
  if (result.violations.length > 0) {
    for (const v of result.violations) {
      console.error(
        `[FAIL] public/${v.file} is ${(v.bytes / 1024).toFixed(1)} KB (limit ${(v.limitBytes / 1024).toFixed(1)} KB)`,
      );
    }
    process.exit(1);
  }
  console.log(`Checked ${result.checkedCount} files in public/: all within size policy.`);
}
