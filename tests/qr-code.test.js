import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { buildQrSvgModel, createQrPngDataUrl, DEFAULT_QR_MARGIN } from "../src/lib/qr-code";

const ROOT = path.resolve(import.meta.dir, "..");

describe("QR code SVG model & PNG export", () => {
  test("builds deterministic SVG matrix model with 4-module quiet zone", () => {
    const sample = "TKPASS1.samplePayload.sampleSignature";
    const model = buildQrSvgModel(sample);

    expect(DEFAULT_QR_MARGIN).toBe(4);
    expect(model.margin).toBe(4);
    expect(model.size).toBeGreaterThanOrEqual(21);
    expect(model.viewBoxSize).toBe(model.size + 8);
    expect(model.pathData.startsWith("M4 4")).toBe(true);
    expect(model.pathData.length).toBeGreaterThan(50);

    // Same input yields identical deterministic SVG path
    expect(buildQrSvgModel(sample)).toEqual(model);
  });

  test("rejects empty QR payloads cleanly", () => {
    expect(() => buildQrSvgModel("")).toThrow();
    expect(() => buildQrSvgModel("   ")).toThrow();
  });

  test("generates a PNG data URL for Save Pass downloads", async () => {
    const dataUrl = await createQrPngDataUrl("TKPREVIEW-DEMO-NOT-VALID-FOR-GATE");
    expect(dataUrl.startsWith("data:image/png;base64,")).toBe(true);
    expect(dataUrl.length).toBeGreaterThan(200);
  });

  test("QrCodeSvg and qr-code helper stay declarative, accessible, and secret-free", () => {
    const componentSrc = fs.readFileSync(
      path.join(ROOT, "src/components/dashboard/QrCodeSvg.tsx"),
      "utf8",
    );
    const helperSrc = fs.readFileSync(path.join(ROOT, "src/lib/qr-code.ts"), "utf8");

    expect(componentSrc).not.toContain("dangerouslySetInnerHTML");
    expect(componentSrc).toContain('role="img"');
    expect(componentSrc).toContain("aria-label");
    expect(componentSrc).toContain("<title>");
    expect(componentSrc).toContain('fill="#ffffff"');

    for (const src of [componentSrc, helperSrc]) {
      expect(src).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
      expect(src).not.toContain("pass-token.server");
      expect(src).not.toContain("createHmac");
    }
  });
});
