import { useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { LetterGridText } from "@/components/motion/LetterGridText";
import { Reveal3D } from "@/components/motion/Reveal3D";
import type { PublicFaq } from "@/lib/types/events";

export function FaqSection({ faqs }: { faqs: readonly PublicFaq[] }) {
  const [query, setQuery] = useState("");
  const filteredFaqs = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return faqs;
    return faqs.filter(
      (f) => f.question.toLowerCase().includes(q) || f.answer.toLowerCase().includes(q),
    );
  }, [faqs, query]);

  if (faqs.length === 0) return null;

  return (
    <section aria-labelledby="faq-heading" className="relative z-10 mx-auto max-w-4xl px-5 py-16">
      <Reveal3D preset="rise">
        <div className="text-center">
          <p className="section-eyebrow">Quick answers</p>
          <h2 id="faq-heading" className="font-display mt-2 text-3xl font-bold md:text-4xl">
            <LetterGridText text="Frequently Asked Questions" />
          </h2>
        </div>
      </Reveal3D>

      <Reveal3D preset="rise" index={1}>
        <div className="glass mt-8 rounded-2xl border border-primary/25 p-5 sm:p-7">
          <div className="relative mb-4">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search FAQs (e.g., team, pass, ID card, refund)..."
              className="w-full rounded-xl border border-border bg-background/70 py-2.5 pl-10 pr-10 text-sm text-foreground outline-none transition focus:border-primary"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear FAQ search"
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {filteredFaqs.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No questions matched &ldquo;{query}&rdquo;. Try another keyword.
            </p>
          ) : (
            <Accordion type="single" collapsible className="w-full">
              {filteredFaqs.map((faq) => (
                <AccordionItem key={faq.id} value={faq.id} className="border-border/70">
                  <AccordionTrigger className="text-left font-display text-base font-semibold text-foreground hover:text-primary hover:no-underline">
                    {faq.question}
                  </AccordionTrigger>
                  <AccordionContent className="whitespace-pre-line text-sm leading-relaxed text-muted-foreground">
                    {faq.answer}
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          )}
        </div>
      </Reveal3D>
    </section>
  );
}
