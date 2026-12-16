import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Camera, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { mapErrorToUi, type ResolvedUiError } from "@/lib/error-messages";
import { confirmAvatar } from "@/lib/profile.functions";
import { uiMessages } from "@/config/messages";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";

const MAX_INPUT_BYTES = 5 * 1024 * 1024; // 5 MB raw file cap before crop/compress
const MAX_UPLOAD_BYTES = 1024 * 1024; // 1 MB bucket policy limit
const TARGET_SIZE = 512;

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "TK";
  if (parts.length === 1) return (parts[0]?.slice(0, 2) ?? "TK").toUpperCase();
  return `${parts[0]?.[0] ?? ""}${parts[parts.length - 1]?.[0] ?? ""}`.toUpperCase();
}

async function loadImageForCanvas(file: File): Promise<{
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, sx: number, sy: number, sw: number, sh: number) => void;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx, sx, sy, sw, sh) => {
          ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, TARGET_SIZE, TARGET_SIZE);
        },
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback below for browsers without from-image createImageBitmap support
    }
  }

  const objectUrl = URL.createObjectURL(file);
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Could not decode image."));
    el.src = objectUrl;
  });

  return {
    width: img.naturalWidth,
    height: img.naturalHeight,
    draw: (ctx, sx, sy, sw, sh) => {
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, TARGET_SIZE, TARGET_SIZE);
    },
    cleanup: () => URL.revokeObjectURL(objectUrl),
  };
}

/**
 * Center-crops the image to 512x512 WebP on canvas, stripping all EXIF and GPS metadata.
 */
async function processAvatarToWebP(file: File): Promise<Blob> {
  const source = await loadImageForCanvas(file);
  try {
    const side = Math.min(source.width, source.height);
    if (side < 16) throw new Error("Image dimensions are too small.");
    const sx = Math.floor((source.width - side) / 2);
    const sy = Math.floor((source.height - side) / 2);

    const canvas = document.createElement("canvas");
    canvas.width = TARGET_SIZE;
    canvas.height = TARGET_SIZE;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas image processing is unavailable.");

    source.draw(ctx, sx, sy, side, side);

    for (const quality of [0.84, 0.72, 0.58]) {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), "image/webp", quality),
      );
      if (blob && blob.type === "image/webp" && blob.size <= MAX_UPLOAD_BYTES) {
        return blob;
      }
    }
    throw new Error("Compressed photo still exceeds 1 MB. Choose a smaller photo.");
  } finally {
    source.cleanup();
  }
}

export interface AvatarUploaderProps {
  userId: string;
  fullName: string;
  avatarUrl: string | null;
  onUploaded: (nextPath: string, nextSignedUrl: string) => void;
}

export function AvatarUploader({ userId, fullName, avatarUrl, onUploaded }: AvatarUploaderProps) {
  const pickInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const runConfirmAvatar = useServerFn(confirmAvatar);

  const [previewUrl, setPreviewUrl] = useState<string | null>(avatarUrl);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [errorState, setErrorState] = useState<ResolvedUiError | null>(null);

  const setValidationError = (message: string) => {
    setErrorState({
      code: "VALIDATION",
      message,
      showContactLink: false,
      canRetry: true,
    });
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setErrorState(null);

    const lowerName = file.name.toLowerCase();
    const mime = file.type.toLowerCase();
    if (
      mime.includes("heic") ||
      mime.includes("heif") ||
      lowerName.endsWith(".heic") ||
      lowerName.endsWith(".heif")
    ) {
      setValidationError(uiMessages.profile.avatar.heicHint);
      return;
    }

    if (file.size > MAX_INPUT_BYTES) {
      setValidationError(uiMessages.profile.avatar.tooLarge);
      return;
    }

    const allowedInputMimes = new Set(["image/webp", "image/jpeg", "image/jpg", "image/png"]);
    if (!mime || !allowedInputMimes.has(mime)) {
      setValidationError(uiMessages.profile.avatar.invalidType);
      return;
    }

    setBusy(true);
    setProgress(25);

    try {
      const webpBlob = await processAvatarToWebP(file);
      setProgress(55);

      const randomId = crypto.randomUUID();
      const objectPath = `${userId}/${randomId}.webp`;

      const { error: uploadErr } = await supabase.storage
        .from("avatars")
        .upload(objectPath, webpBlob, {
          contentType: "image/webp",
          cacheControl: "3600",
          upsert: false,
        });

      if (uploadErr) {
        setErrorState(
          mapErrorToUi(uploadErr, {
            networkMessage:
              "Network issue while uploading photo — check your connection and retry.",
            unknownMessage: "Could not upload photo right now. Please try again.",
          }),
        );
        return;
      }

      setProgress(82);
      const confirmed = await runConfirmAvatar({ data: { path: objectPath } });
      if (!confirmed.ok) {
        setErrorState(
          mapErrorToUi(confirmed, {
            networkMessage: "Network issue while verifying photo — please retry.",
            unknownMessage: uiMessages.profile.avatar.verifyFailed,
          }),
        );
        return;
      }

      setProgress(100);
      setPreviewUrl(confirmed.signedUrl);
      onUploaded(confirmed.avatarPath, confirmed.signedUrl);
      toast.success(uiMessages.profile.avatar.success);
    } catch (err) {
      setErrorState(
        mapErrorToUi(err, {
          networkMessage: "Network issue while uploading photo — check your connection and retry.",
          unknownMessage: uiMessages.profile.avatar.verifyFailed,
        }),
      );
    } finally {
      setBusy(false);
      if (pickInputRef.current) pickInputRef.current.value = "";
      if (cameraInputRef.current) cameraInputRef.current.value = "";
    }
  };

  return (
    <div className="rounded-2xl border border-primary/20 bg-secondary/30 p-4 sm:p-5">
      <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
        <Avatar className="h-20 w-20 border-2 border-primary/40 shadow-md">
          {previewUrl && (
            <AvatarImage
              src={previewUrl}
              alt={fullName ? `${fullName} profile photo` : "Participant photo"}
              onError={() => setPreviewUrl(null)}
            />
          )}
          <AvatarFallback className="bg-primary/15 font-display text-lg font-bold text-primary">
            {getInitials(fullName)}
          </AvatarFallback>
        </Avatar>

        <div className="min-w-0 flex-1 space-y-2">
          <div>
            <p className="text-sm font-semibold text-foreground">
              {uiMessages.profile.avatar.label}
            </p>
            <p className="text-xs text-muted-foreground">{uiMessages.profile.avatar.helper}</p>
          </div>

          <div className="flex flex-wrap gap-2">
            <input
              ref={pickInputRef}
              type="file"
              accept="image/webp,image/jpeg,image/png"
              className="sr-only"
              aria-label={uiMessages.profile.avatar.pick}
              onChange={(e) => void handleFile(e.target.files?.[0])}
            />
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="user"
              className="sr-only"
              aria-label={uiMessages.profile.avatar.capture}
              onChange={(e) => void handleFile(e.target.files?.[0])}
            />

            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => pickInputRef.current?.click()}
              className="min-h-11 rounded-xl"
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Upload className="h-4 w-4" aria-hidden="true" />
              )}
              {busy ? uiMessages.profile.avatar.uploading : uiMessages.profile.avatar.pick}
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => cameraInputRef.current?.click()}
              className="min-h-11 rounded-xl"
            >
              <Camera className="h-4 w-4" aria-hidden="true" />
              {uiMessages.profile.avatar.capture}
            </Button>
          </div>
        </div>
      </div>

      {busy && (
        <div className="mt-3 space-y-1">
          <Progress value={progress} aria-label="Upload progress" className="h-1.5" />
          <p className="text-xs text-muted-foreground">{uiMessages.profile.avatar.uploading}</p>
        </div>
      )}

      {errorState && (
        <p role="alert" className="mt-3 text-xs font-medium text-destructive">
          {errorState.message}
          {errorState.showContactLink && (
            <>
              {" "}
              <Link to="/contact" className="underline hover:text-primary">
                Contact the organisers
              </Link>
              .
            </>
          )}
        </p>
      )}
    </div>
  );
}
