import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { buildPublicEdgeCacheControl, PRIVATE_NO_STORE_CACHE_CONTROL } from "@/lib/cache-headers";
import { buildCacheKey, cached } from "@/lib/cache.server";
import { getSupabaseAdminSafe } from "@/lib/server-env";

export interface CertificateVerifyResult {
  valid: boolean;
  status: string;
  serial_no?: string;
  verify_code?: string;
  holder_name_masked?: string;
  event_title?: string;
  kind?: string;
  issued_at?: string;
  revoked_reason?: string | null;
}

const verifyCodeSchema = z
  .string()
  .trim()
  .min(4)
  .max(64)
  .regex(/^[A-Za-z0-9-]+$/);

/**
 * Public cached certificate verification lookup.
 * Positive valid certificates cache up to 180s; invalid/revoked results cache at most 5s.
 */
export const verifyCertificatePublic = createServerFn({ method: "GET" })
  .inputValidator((raw: unknown) => verifyCodeSchema.safeParse(raw))
  .handler(async ({ data }): Promise<CertificateVerifyResult> => {
    const normalizedCode = data.success ? data.data.toUpperCase() : "";
    if (!normalizedCode) {
      return { valid: false, status: "invalid" };
    }

    const result = await cached<CertificateVerifyResult>(
      buildCacheKey("cert", normalizedCode),
      180,
      async () => {
        const supabaseAdmin = await getSupabaseAdminSafe();
        const res = await (
          supabaseAdmin as unknown as {
            rpc: (
              fn: string,
              args: Record<string, unknown>,
            ) => Promise<{
              data: {
                status?: string;
                kind?: string;
                serial?: string;
                eventTitle?: string;
                issuedAt?: string;
                maskedName?: string;
                revokedReason?: string | null;
              } | null;
              error: { message: string } | null;
            }>;
          }
        ).rpc("verify_certificate", { _verify_code: normalizedCode });

        if (res.error || !res.data) {
          throw new Error(res.error?.message || "Certificate verification failed");
        }

        const status = String(res.data.status ?? "invalid");
        return {
          valid: status === "issued",
          status,
          ...(res.data.serial ? { serial_no: String(res.data.serial) } : {}),
          verify_code: normalizedCode,
          ...(res.data.maskedName ? { holder_name_masked: String(res.data.maskedName) } : {}),
          ...(res.data.eventTitle ? { event_title: String(res.data.eventTitle) } : {}),
          ...(res.data.kind ? { kind: String(res.data.kind) } : {}),
          ...(res.data.issuedAt ? { issued_at: String(res.data.issuedAt) } : {}),
          ...(res.data.revokedReason ? { revoked_reason: String(res.data.revokedReason) } : {}),
        };
      },
      {
        useEdgeCacheApi: true,
        negativeTtlSeconds: 5,
        isNegative: (val) => val.status !== "issued",
      },
    );

    try {
      const { getRequestUrl, setResponseHeader } = await import("@tanstack/react-start/server");
      if (getRequestUrl().pathname.includes("/_serverFn")) {
        setResponseHeader(
          "Cache-Control",
          result.status === "issued"
            ? buildPublicEdgeCacheControl(60, 120)
            : PRIVATE_NO_STORE_CACHE_CONTROL,
        );
        if (result.status === "issued") {
          setResponseHeader("Vary", "Accept-Encoding");
        }
      }
    } catch {
      // Non-HTTP test invocation context
    }

    return result;
  });
