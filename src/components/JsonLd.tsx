import { serializeJsonLd } from "@/lib/jsonld";

/**
 * Renders structured JSON-LD safely without unsafe HTML string injection.
 */
export function JsonLd({ data }: { data: Record<string, unknown> }) {
  return <script type="application/ld+json">{serializeJsonLd(data)}</script>;
}
