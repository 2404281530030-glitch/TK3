import { Instagram, Linkedin, Mail, MapPin } from "lucide-react";
import { siteConfig } from "@/config/site";
import { safeExternalHref, safeMailtoHref } from "@/lib/media";
import { Reveal3D } from "@/components/motion/Reveal3D";

function ContactPage() {
  return (
    <div className="mx-auto min-h-screen max-w-3xl px-5 pb-16 pt-32 text-center">
      <p className="section-eyebrow">{siteConfig.venueShort}</p>
      <h1 className="font-display mt-2 text-4xl font-bold md:text-5xl">Get In Touch</h1>
      <p className="mt-3 text-base text-muted-foreground sm:text-lg">
        Follow us on our social channels and feel free to reach out!
      </p>

      <div className="mt-10 space-y-4">
        <Reveal3D preset="rise" index={0}>
          <a
            href={safeExternalHref(siteConfig.contact.instagramUrl)}
            target="_blank"
            rel="noopener noreferrer"
            className="glass glow-crimson flex min-h-16 items-center justify-center gap-3 rounded-2xl border border-crimson/35 px-6 py-5 text-lg font-medium text-foreground transition-transform hover:-translate-y-0.5 hover:border-crimson"
          >
            <Instagram className="h-5 w-5 text-crimson" aria-hidden="true" />
            Follow us on Instagram
          </a>
        </Reveal3D>

        <Reveal3D preset="rise" index={1}>
          <a
            href={safeExternalHref(siteConfig.contact.linkedinUrl)}
            target="_blank"
            rel="noopener noreferrer"
            className="glass glow-sky flex min-h-16 items-center justify-center gap-3 rounded-2xl border border-primary/35 px-6 py-5 text-lg font-medium text-foreground transition-transform hover:-translate-y-0.5 hover:border-primary"
          >
            <Linkedin className="h-5 w-5 text-primary" aria-hidden="true" />
            Connect on LinkedIn
          </a>
        </Reveal3D>

        <Reveal3D preset="rise" index={2}>
          <a
            href={safeMailtoHref(siteConfig.contact.email)}
            className="glass glow-amber flex min-h-16 items-center justify-center gap-3 rounded-2xl border border-amber/35 px-6 py-5 text-lg font-medium text-foreground transition-transform hover:-translate-y-0.5 hover:border-amber"
          >
            <Mail className="h-5 w-5 text-amber" aria-hidden="true" />
            Email: {siteConfig.contact.email}
          </a>
        </Reveal3D>

        <Reveal3D preset="rise" index={3}>
          <div className="glass flex items-center justify-center gap-2.5 rounded-2xl border border-border px-6 py-4 text-sm text-muted-foreground">
            <MapPin className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <span>{siteConfig.venueFull}</span>
          </div>
        </Reveal3D>
      </div>
    </div>
  );
}

export default ContactPage;
