import { useMemo } from "react";
import { buildQrSvgModel, DEFAULT_QR_MARGIN } from "@/lib/qr-code";
import { cn } from "@/lib/utils";

export function QrCodeSvg({
  value,
  label = "Festival pass QR code",
  size = 176,
  margin = DEFAULT_QR_MARGIN,
  className,
}: {
  value: string;
  label?: string;
  size?: number;
  margin?: number;
  className?: string;
}) {
  const model = useMemo(() => {
    try {
      return buildQrSvgModel(value, margin);
    } catch {
      return null;
    }
  }, [value, margin]);

  if (!model) {
    return null;
  }

  return (
    <div
      className={cn(
        "inline-flex items-center justify-center rounded-2xl border border-border/40 bg-white p-2.5 shadow-sm",
        className,
      )}
    >
      <svg
        role="img"
        aria-label={label}
        width={size}
        height={size}
        viewBox={`0 0 ${model.viewBoxSize} ${model.viewBoxSize}`}
        shapeRendering="crispEdges"
        className="block h-auto max-w-full"
      >
        <title>{label}</title>
        <rect width={model.viewBoxSize} height={model.viewBoxSize} fill="#ffffff" />
        <path d={model.pathData} fill="#050914" />
      </svg>
    </div>
  );
}
