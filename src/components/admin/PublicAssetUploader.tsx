import { useRef, useState } from "react";
import { Loader2, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { adminClient } from "@/lib/admin-client";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";

const MAX_INPUT_BYTES = 8 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 1_572_864; // Matches bucket 0009 1.5 MB limit
const PUBLIC_ASSETS_MARKER = "/storage/v1/object/public/public-assets/";

export interface PublicAssetUploaderProps {
  folder: "events" | "site";
  value: string | null;
  label: string;
  helper?: string;
  targetWidth?: number;
  targetHeight?: number;
  contain?: boolean;
  onChange: (nextUrl: string | null) => void;
}

function extractBucketPath(rawUrl: string | null, folder: "events" | "site"): string | null {
  if (!rawUrl) return null;
  const idx = rawUrl.indexOf(PUBLIC_ASSETS_MARKER);
  if (idx < 0) return null;
  const rel = rawUrl.slice(idx + PUBLIC_ASSETS_MARKER.length).split("?")[0] ?? "";
  return rel.startsWith(`${folder}/`) ? rel : null;
}

async function renderCanvasWebP(
  file: File,
  targetWidth: number,
  targetHeight: number,
  contain: boolean,
): Promise<Blob> {
  let width = 0;
  let height = 0;
  let drawSource: CanvasImageSource | null = null;
  let cleanup = () => {};

  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      width = bitmap.width;
      height = bitmap.height;
      drawSource = bitmap;
      cleanup = () => bitmap.close();
    } catch {
      // Fallback to HTMLImageElement below
    }
  }

  if (!drawSource) {
    const objectUrl = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not decode image."));
      el.src = objectUrl;
    });
    width = img.naturalWidth;
    height = img.naturalHeight;
    drawSource = img;
    cleanup = () => URL.revokeObjectURL(objectUrl);
  }

  try {
    if (width < 16 || height < 16) {
      throw new Error("Image dimensions are too small.");
    }

    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas context unavailable.");

    const targetRatio = targetWidth / targetHeight;
    const sourceRatio = width / height;

    if (contain) {
      const scale = Math.min(targetWidth / width, targetHeight / height);
      const dw = width * scale;
      const dh = height * scale;
      const dx = (targetWidth - dw) / 2;
      const dy = (targetHeight - dh) / 2;
      ctx.clearRect(0, 0, targetWidth, targetHeight);
      ctx.drawImage(drawSource, 0, 0, width, height, dx, dy, dw, dh);
    } else {
      let sx = 0;
      let sy = 0;
      let sw = width;
      let sh = height;
      if (sourceRatio > targetRatio) {
        sw = height * targetRatio;
        sx = (width - sw) / 2;
      } else {
        sh = width / targetRatio;
        sy = (height - sh) / 2;
      }
      ctx.drawImage(drawSource, sx, sy, sw, sh, 0, 0, targetWidth, targetHeight);
    }

    for (const quality of [0.85, 0.74, 0.6]) {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), "image/webp", quality),
      );
      if (blob && blob.type === "image/webp" && blob.size <= MAX_UPLOAD_BYTES) {
        return blob;
      }
    }

    throw new Error("Compressed WebP exceeds 1.5 MB bucket limit.");
  } finally {
    cleanup();
  }
}

export function PublicAssetUploader({
  folder,
  value,
  label,
  helper = "Converted client-side to WebP (EXIF stripped, max 1.5 MB). No SVG.",
  targetWidth = 1280,
  targetHeight = 720,
  contain = false,
  onChange,
}: PublicAssetUploaderProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);

    const lower = file.name.toLowerCase();
    const mime = file.type.toLowerCase();
    if (mime.includes("heic") || mime.includes("heif") || lower.endsWith(".heic")) {
      setError("Convert HEIC/HEIF photos to JPEG or PNG before uploading.");
      return;
    }

    if (file.size > MAX_INPUT_BYTES) {
      setError("Choose an image smaller than 8 MB before processing.");
      return;
    }

    const allowed = new Set(["image/webp", "image/jpeg", "image/jpg", "image/png"]);
    if (!mime || !allowed.has(mime)) {
      setError("Only PNG, JPEG, and WebP images are permitted (SVG/GIF disallowed).");
      return;
    }

    setBusy(true);
    setProgress(25);

    try {
      const webpBlob = await renderCanvasWebP(file, targetWidth, targetHeight, contain);
      setProgress(60);

      const objectPath = `${folder}/${crypto.randomUUID()}.webp`;
      const { error: uploadErr } = await adminClient.storage
        .from("public-assets")
        .upload(objectPath, webpBlob, {
          contentType: "image/webp",
          cacheControl: "3600",
          upsert: false,
        });

      if (uploadErr) {
        throw new Error(uploadErr.message || "Storage upload rejected.");
      }

      const { data: pubData } = adminClient.storage.from("public-assets").getPublicUrl(objectPath);
      const nextUrl = pubData.publicUrl;

      const previousKey = extractBucketPath(value, folder);
      if (previousKey) {
        await adminClient.storage.from("public-assets").remove([previousKey]);
      }

      setProgress(100);
      onChange(nextUrl);
      toast.success("Image uploaded cleanly.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Image upload failed.");
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  return (
    <div className="space-y-2 rounded-lg border border-border bg-card/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-medium">{label}</p>
          <p className="text-xs text-muted-foreground">{helper}</p>
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={inputRef}
            type="file"
            accept="image/webp,image/jpeg,image/png"
            className="sr-only"
            aria-label={label}
            onChange={(e) => void handleFile(e.target.files?.[0])}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            {busy ? "Uploading…" : "Upload image"}
          </Button>
          {value && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => onChange(null)}
              aria-label={`Clear ${label}`}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>

      {value && (
        <div className="flex items-center gap-3 pt-1">
          <img
            src={value}
            alt={label}
            className="h-14 w-24 rounded border border-border object-cover bg-background"
          />
          <p className="truncate font-mono text-xs text-muted-foreground">{value}</p>
        </div>
      )}

      {busy && <Progress value={progress} aria-label="Upload progress" className="h-1.5" />}

      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
