import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const ROOT = process.cwd();
const PUBLIC_DIR = path.join(ROOT, "public");
const IMG_OUT_DIR = path.join(PUBLIC_DIR, "img");
const ASSETS_SRC_DIR = path.join(ROOT, "assets-src");
const UNUSED_SRC_DIR = path.join(ASSETS_SRC_DIR, "unused");
const MANIFEST_PATH = path.join(ROOT, "src", "data", "media-manifest.json");

const WIDTHS = [480, 800, 1280] as const;
const MAX_1280_BYTES = 150 * 1024;

type ImageSpec = {
  key: string;
  sourceName: string;
  role: "gallery" | "event" | "poster";
};

const IMAGE_SPECS: ImageSpec[] = [
  { key: "gallery-01", sourceName: "gallery1.jpg", role: "gallery" },
  { key: "gallery-02", sourceName: "gallery2.jpg", role: "gallery" },
  { key: "gallery-03", sourceName: "gallery3.jpg", role: "gallery" },
  { key: "gallery-04", sourceName: "gallery4.jpg", role: "gallery" },
  { key: "gallery-05", sourceName: "gallery5.jpg", role: "gallery" },
  { key: "gallery-06", sourceName: "gallery7.jpg", role: "gallery" },
  { key: "gallery-07", sourceName: "gallery8.jpeg", role: "gallery" },
  { key: "gallery-08", sourceName: "gallery29.jpeg", role: "gallery" },
  { key: "gallery-09", sourceName: "gallery9.jpeg", role: "gallery" },
  { key: "gallery-10", sourceName: "gallery10.jpeg", role: "gallery" },
  { key: "gallery-11", sourceName: "gallery11.jpeg", role: "gallery" },
  { key: "gallery-12", sourceName: "gallery12.jpeg", role: "gallery" },
  { key: "gallery-13", sourceName: "gallery13.jpeg", role: "gallery" },
  { key: "gallery-14", sourceName: "gallery14.jpeg", role: "gallery" },
  { key: "gallery-15", sourceName: "gallery15.jpeg", role: "gallery" },
  { key: "gallery-16", sourceName: "gallery16.jpeg", role: "gallery" },
  { key: "gallery-17", sourceName: "gallery17.jpeg", role: "gallery" },
  { key: "gallery-18", sourceName: "gallery18.jpeg", role: "gallery" },
  { key: "gallery-19", sourceName: "gallery19.jpeg", role: "gallery" },
  { key: "gallery-20", sourceName: "gallery20.jpeg", role: "gallery" },
  { key: "gallery-21", sourceName: "gallery21.jpeg", role: "gallery" },
  { key: "gallery-22", sourceName: "gallery22.jpeg", role: "gallery" },
  { key: "gallery-23", sourceName: "gallery23.jpeg", role: "gallery" },
  { key: "gallery-24", sourceName: "gallery24.jpeg", role: "gallery" },
  { key: "gallery-25", sourceName: "gallery25.jpeg", role: "gallery" },
  { key: "gallery-26", sourceName: "gallery26.jpeg", role: "gallery" },
  { key: "gallery-27", sourceName: "gallery27.jpeg", role: "gallery" },
  { key: "gallery-28", sourceName: "Gallery29.JPG", role: "gallery" },
  { key: "gallery-29", sourceName: "Gallery30.JPG", role: "gallery" },
  { key: "gallery-30", sourceName: "Gallery31.JPG", role: "gallery" },
  { key: "event-hackathon", sourceName: "hackathon.jpeg", role: "event" },
  { key: "event-tech-exhibition", sourceName: "tech-exhibition.jpeg", role: "event" },
  { key: "event-startup-expo", sourceName: "startup-expo.png", role: "event" },
  { key: "event-pseudo-code-war", sourceName: "pseudocode.png", role: "event" },
  { key: "event-web-sprint", sourceName: "codecrackers .png", role: "event" },
  { key: "event-debugging-contest", sourceName: "Debugging.jpeg", role: "event" },
  { key: "event-fastest-typing", sourceName: "fastest-typing.jpeg", role: "event" },
  { key: "event-memory-master", sourceName: "memory-master.jpeg", role: "event" },
  { key: "event-mobile-gaming", sourceName: "mobile-gaming.jpeg", role: "event" },
  { key: "event-virtual-escape-room", sourceName: "ver.jpeg", role: "event" },
  { key: "event-battle-of-minds", sourceName: "debate.jpeg", role: "event" },
  { key: "event-project-showcase", sourceName: "project-showcase.png", role: "event" },
  { key: "event-quiz", sourceName: "quiz.jpeg", role: "event" },
  {
    key: "hero-poster",
    sourceName: fs.existsSync(path.join(ASSETS_SRC_DIR, "hero-frame.png"))
      ? "hero-frame.png"
      : "gallery1.jpg",
    role: "poster",
  },
];

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

function resolveSourceFile(filename: string): string {
  const backupPath = path.join(ASSETS_SRC_DIR, filename);
  if (fs.existsSync(backupPath)) return backupPath;
  const publicPath = path.join(PUBLIC_DIR, filename);
  if (fs.existsSync(publicPath)) return publicPath;
  throw new Error(`Missing source asset: ${filename}`);
}

function moveOriginalOutOfPublic(filename: string, destDir = ASSETS_SRC_DIR): void {
  const srcPath = path.join(PUBLIC_DIR, filename);
  if (!fs.existsSync(srcPath)) return;
  ensureDir(destDir);
  const destPath = path.join(destDir, filename);
  if (!fs.existsSync(destPath)) {
    fs.copyFileSync(srcPath, destPath);
  }
  fs.unlinkSync(srcPath);
}

async function encodeAdaptiveWebp(pipeline: sharp.Sharp, outPath: string): Promise<number> {
  const qualities = [76, 68, 60, 52];
  for (const quality of qualities) {
    await pipeline.clone().webp({ quality, effort: 5 }).toFile(outPath);
    const size = fs.statSync(outPath).size;
    if (size <= MAX_1280_BYTES || quality === qualities[qualities.length - 1]) {
      return size;
    }
  }
  return fs.statSync(outPath).size;
}

async function encodeAdaptiveAvif(pipeline: sharp.Sharp, outPath: string): Promise<number> {
  const qualities = [52, 44, 38];
  for (const quality of qualities) {
    await pipeline.clone().avif({ quality, effort: 4 }).toFile(outPath);
    const size = fs.statSync(outPath).size;
    if (size <= MAX_1280_BYTES || quality === qualities[qualities.length - 1]) {
      return size;
    }
  }
  return fs.statSync(outPath).size;
}

function buildSinglePngIco(pngBuffer: Buffer, size: number): Buffer {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // icon type
  header.writeUInt16LE(1, 4); // image count

  const entry = Buffer.alloc(16);
  entry.writeUInt8(size >= 256 ? 0 : size, 0);
  entry.writeUInt8(size >= 256 ? 0 : size, 1);
  entry.writeUInt8(0, 2);
  entry.writeUInt8(0, 3);
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(pngBuffer.length, 8);
  entry.writeUInt32LE(22, 12);

  return Buffer.concat([header, entry, pngBuffer]);
}

async function optimizeLogoAndBranding(): Promise<void> {
  const logoSrc = resolveSourceFile("techkriti-logo.png");
  const baseLogo = sharp(logoSrc).rotate();

  await baseLogo
    .clone()
    .resize(256, 256, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .webp({ quality: 84, alphaQuality: 90 })
    .toFile(path.join(IMG_OUT_DIR, "techkriti-logo-256.webp"));

  await baseLogo
    .clone()
    .resize(256, 256, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9, palette: true })
    .toFile(path.join(IMG_OUT_DIR, "techkriti-logo-256.png"));

  await baseLogo
    .clone()
    .resize(512, 512, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .webp({ quality: 84, alphaQuality: 90 })
    .toFile(path.join(IMG_OUT_DIR, "techkriti-logo-512.webp"));

  await baseLogo
    .clone()
    .resize(512, 512, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9, palette: true })
    .toFile(path.join(IMG_OUT_DIR, "techkriti-logo-512.png"));

  // Preserve /techkriti-logo.png path as a small optimized 256px PNG for untouched /admin and /dashboard routes
  moveOriginalOutOfPublic("techkriti-logo.png");
  fs.copyFileSync(
    path.join(IMG_OUT_DIR, "techkriti-logo-256.png"),
    path.join(PUBLIC_DIR, "techkriti-logo.png"),
  );

  // Favicons & manifest icons
  const png32 = await baseLogo
    .clone()
    .resize(32, 32, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9 })
    .toBuffer();
  fs.writeFileSync(path.join(PUBLIC_DIR, "favicon-32x32.png"), png32);
  fs.writeFileSync(path.join(PUBLIC_DIR, "favicon.ico"), buildSinglePngIco(png32, 32));

  moveOriginalOutOfPublic("favicon.png");
  await baseLogo
    .clone()
    .resize(48, 48, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9 })
    .toFile(path.join(PUBLIC_DIR, "favicon.png"));

  await baseLogo
    .clone()
    .resize(180, 180, { fit: "contain", background: { r: 6, g: 11, b: 24, alpha: 1 } })
    .png({ compressionLevel: 9 })
    .toFile(path.join(PUBLIC_DIR, "apple-touch-icon.png"));

  await baseLogo
    .clone()
    .resize(192, 192, { fit: "contain", background: { r: 6, g: 11, b: 24, alpha: 1 } })
    .png({ compressionLevel: 9, palette: true })
    .toFile(path.join(PUBLIC_DIR, "icon-192.png"));

  await baseLogo
    .clone()
    .resize(512, 512, { fit: "contain", background: { r: 6, g: 11, b: 24, alpha: 1 } })
    .png({ compressionLevel: 9, palette: true })
    .toFile(path.join(PUBLIC_DIR, "icon-512.png"));

  // 1200x630 Open Graph preview image
  const ogBgSvg = Buffer.from(`
    <svg width="1200" height="630" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#050816" />
          <stop offset="50%" stop-color="#0a162e" />
          <stop offset="100%" stop-color="#110921" />
        </linearGradient>
        <radialGradient id="sky" cx="24%" cy="50%" r="48%">
          <stop offset="0%" stop-color="#00A3FF" stop-opacity="0.34" />
          <stop offset="100%" stop-color="#00A3FF" stop-opacity="0" />
        </radialGradient>
        <radialGradient id="crimson" cx="85%" cy="22%" r="42%">
          <stop offset="0%" stop-color="#E11D48" stop-opacity="0.26" />
          <stop offset="100%" stop-color="#E11D48" stop-opacity="0" />
        </radialGradient>
      </defs>
      <rect width="1200" height="630" fill="url(#bg)" />
      <rect width="1200" height="630" fill="url(#sky)" />
      <rect width="1200" height="630" fill="url(#crimson)" />
      <rect x="44" y="44" width="1112" height="542" rx="28" fill="none" stroke="#00A3FF" stroke-opacity="0.3" stroke-width="2" />
      <text x="480" y="215" font-family="system-ui, sans-serif" font-size="22" font-weight="700" letter-spacing="6" fill="#38BDF8">KASHI INSTITUTE OF TECHNOLOGY · VARANASI</text>
      <text x="480" y="305" font-family="system-ui, sans-serif" font-size="78" font-weight="800" fill="#F8FAFC">TECHKRITI 3.0</text>
      <text x="480" y="365" font-family="system-ui, sans-serif" font-size="28" font-weight="600" fill="#CBD5E1">INNOVATE. CREATE. COMPETE. COLLABORATE.</text>
      <text x="480" y="440" font-family="system-ui, sans-serif" font-size="26" font-weight="600" fill="#F59E0B">19–20 February 2027 · 15+ Technical &amp; Esports Events</text>
    </svg>
  `);

  const ogLogo = await baseLogo
    .clone()
    .resize(300, 300, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();

  await sharp(ogBgSvg)
    .composite([{ input: ogLogo, left: 115, top: 165 }])
    .png({ compressionLevel: 9, palette: true })
    .toFile(path.join(PUBLIC_DIR, "og-image.png"));
}

async function main(): Promise<void> {
  ensureDir(IMG_OUT_DIR);
  ensureDir(ASSETS_SRC_DIR);

  const manifest: Record<string, { width: number; height: number; widths: number[] }> = {};

  for (const spec of IMAGE_SPECS) {
    const srcPath = resolveSourceFile(spec.sourceName);
    const oriented = sharp(srcPath).rotate();
    const meta = await oriented.metadata();
    const origWidth = meta.width ?? 1280;
    const origHeight = meta.height ?? 720;

    const generatedWidths: number[] = [];
    for (const width of WIDTHS) {
      const targetWidth = Math.min(width, origWidth);
      const resized = oriented.clone().resize({
        width,
        withoutEnlargement: true,
        fit: "inside",
      });

      const webpPath = path.join(IMG_OUT_DIR, `${spec.key}-${width}.webp`);
      const avifPath = path.join(IMG_OUT_DIR, `${spec.key}-${width}.avif`);
      const webpBytes = await encodeAdaptiveWebp(resized, webpPath);
      const avifBytes = await encodeAdaptiveAvif(resized, avifPath);

      generatedWidths.push(width);
      if (width === 1280 && webpBytes > MAX_1280_BYTES) {
        console.warn(`Warning: ${spec.key}-1280.webp is ${webpBytes} bytes (> 150 KB target)`);
      }
      if (avifBytes > MAX_1280_BYTES) {
        console.warn(`Warning: ${spec.key}-${width}.avif is ${avifBytes} bytes`);
      }
      void targetWidth;
    }

    manifest[spec.key] = {
      width: origWidth,
      height: origHeight,
      widths: generatedWidths,
    };
  }

  // Move original heavy images out of public/ into git-ignored assets-src/
  const movedNames = new Set(IMAGE_SPECS.map((s) => s.sourceName));
  for (const name of movedNames) {
    moveOriginalOutOfPublic(name);
  }

  // Handle unused media in public/
  const unusedVideo = path.join(PUBLIC_DIR, "hero-vdo2.mp4");
  if (fs.existsSync(unusedVideo)) {
    fs.unlinkSync(unusedVideo);
    console.log("Removed unused video: public/hero-vdo2.mp4");
  }
  for (const uncertainUnused of ["logo.png", "gallery28.jpeg"]) {
    moveOriginalOutOfPublic(uncertainUnused, UNUSED_SRC_DIR);
  }

  await optimizeLogoAndBranding();

  fs.writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  console.log(`Optimized ${IMAGE_SPECS.length} image sets and updated ${MANIFEST_PATH}`);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
