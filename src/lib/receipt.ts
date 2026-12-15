import { DEFAULT_SITE_NAME, formatKolkataDateTime } from "@/lib/date-utils";
import type { Participant } from "@/components/dashboard/types";

export interface ReceiptDetails {
  festivalTitle: string;
  collegeName: string;
  receiptRef: string;
  participantName: string;
  participantCode: string;
  email: string;
  phone: string;
  college: string;
  description: string;
  statusLabel: string;
  amountLabel: string;
  paidAtLabel: string;
  paymentId: string | null;
  orderId: string | null;
  paymentChannelLabel: string;
  isDemo: boolean;
}

/**
 * Builds verified receipt metadata strictly from a paid participant record.
 * Returns null if `payment_status !== "paid"` so unpaid rows never produce a receipt.
 */
export function buildFeeReceiptData(
  me: Participant,
  options: {
    festivalTitle?: string | undefined;
    collegeName?: string | undefined;
    maxEvents?: number | undefined;
    isDemo?: boolean | undefined;
  } = {},
): ReceiptDetails | null {
  if (me.payment_status !== "paid") {
    return null;
  }

  const festivalTitle = options.festivalTitle?.trim() || DEFAULT_SITE_NAME;
  const collegeName = options.collegeName?.trim() || "Kashi Institute of Technology, Varanasi";
  const maxEvents = options.maxEvents ?? 4;
  const paymentId = me.razorpay_payment_id?.trim() || null;
  const orderId = me.razorpay_order_id?.trim() || null;

  return {
    festivalTitle,
    collegeName,
    receiptRef: paymentId ?? orderId ?? me.participant_code,
    participantName: me.full_name?.trim() || "Participant",
    participantCode: me.participant_code,
    email: me.email,
    phone: me.phone?.trim() ? `+91 ${me.phone.trim()}` : "—",
    college: me.college?.trim() || "—",
    description: `${festivalTitle} Festival Pass (Up to ${maxEvents} events)`,
    statusLabel: "Paid & Confirmed",
    amountLabel: `₹${me.amount_paid} INR`,
    paidAtLabel: me.paid_at ? formatKolkataDateTime(me.paid_at) : "Recorded",
    paymentId,
    orderId,
    paymentChannelLabel: paymentId
      ? "Online via Razorpay"
      : "Recorded by organisers (Manual / offline)",
    isDemo: Boolean(options.isDemo),
  };
}

function sanitizeReceiptFilename(filename: string): string {
  const base = filename
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const safeBase = base || "techkriti-fee-receipt";
  return safeBase.toLowerCase().endsWith(".png") ? safeBase : `${safeBase}.png`;
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 2,
): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, maxLines);
}

/**
 * Renders an ink-friendly PNG fee receipt purely via Canvas 2D (zero HTML injection)
 * and triggers a browser file download.
 */
export function downloadFeeReceiptPng(receipt: ReceiptDetails, filename?: string): void {
  if (typeof document === "undefined") {
    throw new Error("Receipt download is only available in the browser.");
  }

  const width = 840;
  const height = 1040;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not initialize receipt canvas.");
  }

  // Background
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);

  // Outer border
  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 2;
  ctx.strokeRect(24, 24, width - 48, height - 48);

  // Top header band
  ctx.fillStyle = "#050914";
  ctx.fillRect(24, 24, width - 48, 138);

  ctx.fillStyle = "#38bdf8";
  ctx.font = "bold 16px sans-serif";
  ctx.fillText("OFFICIAL REGISTRATION FEE RECEIPT", 56, 68);

  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 32px sans-serif";
  ctx.fillText(receipt.festivalTitle, 56, 108);

  ctx.fillStyle = "#cbd5e1";
  ctx.font = "16px sans-serif";
  ctx.fillText(receipt.collegeName, 56, 138);

  let y = 205;

  if (import.meta.env.DEV && receipt.isDemo) {
    ctx.fillStyle = "#fef3c7";
    ctx.fillRect(56, y - 28, width - 112, 42);
    ctx.strokeStyle = "#f59e0b";
    ctx.strokeRect(56, y - 28, width - 112, 42);
    ctx.fillStyle = "#92400e";
    ctx.font = "bold 15px sans-serif";
    ctx.fillText(
      "DEMO RECEIPT · SAMPLE PREVIEW DATA ONLY (NOT AN OFFICIAL TRANSACTION)",
      72,
      y - 2,
    );
    y += 46;
  }

  // Amount + Status banner
  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(56, y, width - 112, 92);
  ctx.strokeStyle = "#e2e8f0";
  ctx.strokeRect(56, y, width - 112, 92);

  ctx.fillStyle = "#64748b";
  ctx.font = "bold 13px sans-serif";
  ctx.fillText("AMOUNT PAID", 78, y + 32);

  ctx.fillStyle = "#050914";
  ctx.font = "bold 30px sans-serif";
  ctx.fillText(receipt.amountLabel, 78, y + 68);

  ctx.fillStyle = "#047857";
  ctx.font = "bold 18px sans-serif";
  ctx.textAlign = "right";
  ctx.fillText(receipt.statusLabel.toUpperCase(), width - 78, y + 54);
  ctx.textAlign = "left";

  y += 132;

  const rows: Array<[string, string]> = [
    ["Receipt Reference", receipt.receiptRef],
    ["Participant Name", receipt.participantName],
    ["Participant ID", receipt.participantCode],
    ["Verified Email", receipt.email],
    ["Mobile", receipt.phone],
    ["College", receipt.college],
    ["Description", receipt.description],
    ["Payment Channel", receipt.paymentChannelLabel],
    ["Payment Date", receipt.paidAtLabel],
    ["Razorpay Payment ID", receipt.paymentId ?? "Manual / offline"],
    ["Razorpay Order ID", receipt.orderId ?? "—"],
  ];

  for (const [label, value] of rows) {
    ctx.fillStyle = "#64748b";
    ctx.font = "bold 14px sans-serif";
    ctx.fillText(label, 56, y);

    ctx.fillStyle = "#0f172a";
    ctx.font = "16px sans-serif";
    const wrapped = wrapText(ctx, value, width - 310, 2);
    wrapped.forEach((line, idx) => {
      ctx.fillText(line, 260, y + idx * 22);
    });

    const rowHeight = wrapped.length > 1 ? 56 : 44;
    ctx.strokeStyle = "#f1f5f9";
    ctx.beginPath();
    ctx.moveTo(56, y + rowHeight - 22);
    ctx.lineTo(width - 56, y + rowHeight - 22);
    ctx.stroke();

    y += rowHeight;
  }

  ctx.fillStyle = "#64748b";
  ctx.font = "13px sans-serif";
  ctx.fillText(
    "This receipt reflects verified server payment records. Present your Festival Pass QR at check-in.",
    56,
    height - 52,
  );

  const dataUrl = canvas.toDataURL("image/png");
  const defaultName = `${receipt.isDemo ? "DEMO-" : ""}${receipt.participantCode}-fee-receipt`;
  const anchor = document.createElement("a");
  anchor.href = dataUrl;
  anchor.download = sanitizeReceiptFilename(filename ?? defaultName);
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    document.body.removeChild(anchor);
  }
}
