import * as QRCode from "qrcode";

export const DEFAULT_QR_MARGIN = 4;

export interface QrSvgModel {
  size: number;
  margin: number;
  viewBoxSize: number;
  pathData: string;
}

/**
 * Generates an SVG path model from a QR matrix using the standard `qrcode` library.
 * Adjacent horizontal dark modules are merged into single spans to avoid sub-pixel seams.
 */
export function buildQrSvgModel(value: string, margin = DEFAULT_QR_MARGIN): QrSvgModel {
  const normalized = value.trim();
  if (!normalized) {
    throw new Error("QR value must not be empty.");
  }

  const safeMargin = Number.isFinite(margin) ? Math.max(0, Math.floor(margin)) : DEFAULT_QR_MARGIN;
  const qr = QRCode.create(normalized, { errorCorrectionLevel: "M" });
  const size = qr.modules.size;
  const segments: string[] = [];

  for (let row = 0; row < size; row += 1) {
    let col = 0;
    while (col < size) {
      if (!qr.modules.get(row, col)) {
        col += 1;
        continue;
      }
      const startCol = col;
      while (col < size && qr.modules.get(row, col)) {
        col += 1;
      }
      const runLength = col - startCol;
      segments.push(`M${startCol + safeMargin} ${row + safeMargin}h${runLength}v1h-${runLength}z`);
    }
  }

  return {
    size,
    margin: safeMargin,
    viewBoxSize: size + safeMargin * 2,
    pathData: segments.join(""),
  };
}

export interface QrPngExportOptions {
  width?: number;
  margin?: number;
}

/**
 * Generates a high-contrast PNG data URL (`data:image/png;base64,...`) with a white quiet zone.
 */
export async function createQrPngDataUrl(
  value: string,
  options: QrPngExportOptions = {},
): Promise<string> {
  const normalized = value.trim();
  if (!normalized) {
    throw new Error("QR value must not be empty.");
  }

  const width = options.width ?? 512;
  const margin = options.margin ?? DEFAULT_QR_MARGIN;

  return await QRCode.toDataURL(normalized, {
    type: "image/png",
    errorCorrectionLevel: "M",
    margin,
    width,
    color: {
      dark: "#050914",
      light: "#ffffff",
    },
  });
}

function sanitizePngFilename(filename: string): string {
  const base = filename
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const safeBase = base || "techkriti-pass-qr";
  return safeBase.toLowerCase().endsWith(".png") ? safeBase : `${safeBase}.png`;
}

/**
 * Triggers a browser download of the QR code as a crisp PNG image.
 */
export async function downloadQrPng(
  value: string,
  filename: string,
  options: QrPngExportOptions = {},
): Promise<void> {
  if (typeof document === "undefined") {
    throw new Error("PNG download is only available in the browser.");
  }

  const dataUrl = await createQrPngDataUrl(value, options);
  const anchor = document.createElement("a");
  anchor.href = dataUrl;
  anchor.download = sanitizePngFilename(filename);
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    document.body.removeChild(anchor);
  }
}
