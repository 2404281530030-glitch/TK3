import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AlertCircle, Award, CheckCircle2, Search, ShieldX } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { buildSeoHead } from "@/lib/seo";
import { formatKolkataDateTime } from "@/lib/date-utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface CertificateVerifyRow {
  valid?: boolean;
  status?: string;
  serial_no?: string;
  verify_code?: string;
  holder_name_masked?: string;
  event_title?: string;
  kind?: string;
  issued_at?: string;
  revoked_reason?: string | null;
}

export const Route = createFileRoute("/verify-certificate")({
  head: () =>
    buildSeoHead({
      title: "Verify Certificate | Techकृति 3.0",
      description: "Verify official Techकृति 3.0 participation, merit, and winner certificates.",
      pathname: "/verify-certificate",
      type: "website",
    }),
  component: VerifyCertificatePage,
});

function VerifyCertificatePage() {
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<CertificateVerifyRow | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const runVerify = async (rawCode: string) => {
    const cleaned = rawCode.trim();
    if (!cleaned) return;
    setLoading(true);
    setErrorMsg(null);
    setResult(null);
    try {
      const { data, error } = await (
        supabase as unknown as {
          rpc: (
            fn: string,
            args: Record<string, unknown>,
          ) => Promise<{ data: CertificateVerifyRow | null; error: { message: string } | null }>;
        }
      ).rpc("verify_certificate", { _verify_code: cleaned });

      if (error || !data) {
        setErrorMsg("Verification service is unavailable or the certificate code was not found.");
      } else {
        setResult(data);
      }
    } catch {
      setErrorMsg("Could not verify certificate right now. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const q = params.get("code")?.trim();
    if (q) {
      setCode(q);
      void runVerify(q);
    }
  }, []);

  return (
    <main className="mx-auto max-w-2xl px-5 pb-20 pt-28">
      <div className="glass rounded-3xl border border-primary/30 p-6 sm:p-8">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/15 text-primary">
            <Award className="h-6 w-6" />
          </div>
          <div>
            <p className="section-eyebrow mb-0 text-[10px]">Official Verification</p>
            <h1 className="font-display mb-0 text-2xl font-bold">Verify Certificate</h1>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runVerify(code);
          }}
          className="mt-6 flex flex-col gap-3 sm:flex-row"
        >
          <Input
            aria-label="Certificate verification code"
            placeholder="Enter verification code (e.g. TK3-CERT-...)"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className="min-h-11 font-mono"
          />
          <Button type="submit" disabled={loading || !code.trim()} className="min-h-11 gap-2">
            <Search className="h-4 w-4" />
            {loading ? "Checking…" : "Verify"}
          </Button>
        </form>

        {errorMsg && (
          <div
            role="alert"
            className="mt-6 flex items-center gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive"
          >
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {result && (
          <div className="mt-6 rounded-2xl border border-border bg-background/50 p-5">
            {result.status === "issued" || result.valid ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-sm font-semibold text-success">
                    <CheckCircle2 className="h-5 w-5" />
                    Authentic Certificate
                  </span>
                  <Badge variant="secondary" className="capitalize">
                    {result.kind ?? "participation"}
                  </Badge>
                </div>
                <div className="grid gap-2 text-sm sm:grid-cols-2">
                  <div>
                    <p className="mb-0 text-xs text-muted-foreground">Recipient</p>
                    <p className="mb-0 font-medium">{result.holder_name_masked ?? "Verified"}</p>
                  </div>
                  <div>
                    <p className="mb-0 text-xs text-muted-foreground">Event</p>
                    <p className="mb-0 font-medium">{result.event_title ?? "Techकृति 3.0"}</p>
                  </div>
                  <div>
                    <p className="mb-0 text-xs text-muted-foreground">Serial No.</p>
                    <p className="mb-0 font-mono text-xs">{result.serial_no ?? "—"}</p>
                  </div>
                  <div>
                    <p className="mb-0 text-xs text-muted-foreground">Issued On</p>
                    <p className="mb-0 text-xs">
                      {result.issued_at ? formatKolkataDateTime(result.issued_at) : "Verified"}
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex items-start gap-2.5 text-sm text-destructive">
                <ShieldX className="mt-0.5 h-5 w-5 shrink-0" />
                <div>
                  <p className="mb-0 font-semibold">
                    {result.status === "revoked" ? "Certificate Revoked" : "Invalid Code"}
                  </p>
                  <p className="mb-0 mt-1 text-xs text-muted-foreground">
                    {result.revoked_reason ?? "This code does not match any active certificate."}
                  </p>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
