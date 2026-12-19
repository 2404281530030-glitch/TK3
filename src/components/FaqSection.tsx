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
          <Accordion type="single" collapsible className="w-full">
            {faqs.map((faq) => (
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
        </div>
      </Reveal3D>
    </section>
  );
}
