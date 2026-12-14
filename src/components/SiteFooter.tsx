import { Link } from "@tanstack/react-router";
import { Instagram, Linkedin, Mail, MapPin, Phone } from "lucide-react";
import { siteConfig } from "@/config/site";
import { safeExternalHref, safeMailtoHref, safeTelHref } from "@/lib/media";

export function SiteFooter() {
  return (
    <footer className="relative z-10 mt-24 border-t border-border/80 bg-card/30">
      <div className="mx-auto grid max-w-7xl gap-10 px-5 py-14 md:grid-cols-4">
        <div className="md:col-span-2">
          <picture>
            <source type="image/webp" srcSet="/img/techkriti-logo-256.webp" />
            <img
              src="/img/techkriti-logo-256.png"
              alt={siteConfig.asciiName}
              width={56}
              height={56}
              loading="lazy"
              className="h-14 w-14 rounded-full object-contain"
            />
          </picture>
          <p className="mt-4 max-w-md text-sm text-muted-foreground">
            The annual technical extravaganza of {siteConfig.venueShort} — two days of innovation,
            competition and creation ({siteConfig.datesLabel}).
          </p>
          <div className="mt-5 flex gap-3">
            <a
              href={safeExternalHref(siteConfig.contact.instagramUrl)}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Instagram"
              className="inline-flex h-11 w-11 items-center justify-center rounded-full border text-muted-foreground transition-colors hover:border-crimson hover:text-foreground"
            >
              <Instagram className="h-4 w-4" />
            </a>
            <a
              href={safeExternalHref(siteConfig.contact.linkedinUrl)}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="LinkedIn"
              className="inline-flex h-11 w-11 items-center justify-center rounded-full border text-muted-foreground transition-colors hover:border-primary hover:text-primary"
            >
              <Linkedin className="h-4 w-4" />
            </a>
          </div>
        </div>
        <div>
          <h2 className="section-eyebrow mb-4">Explore</h2>
          <ul className="space-y-2 text-sm text-muted-foreground">
            <li>
              <Link to="/events" className="hover:text-foreground">
                Events
              </Link>
            </li>
            <li>
              <Link to="/schedule" className="hover:text-foreground">
                Schedule
              </Link>
            </li>
            <li>
              <Link to="/register" className="hover:text-foreground">
                Register
              </Link>
            </li>
            <li>
              <Link to="/gallery" className="hover:text-foreground">
                Gallery
              </Link>
            </li>
          </ul>
        </div>
        <div>
          <h2 className="section-eyebrow mb-4">Contact</h2>
          <ul className="space-y-3 text-sm text-muted-foreground">
            <li className="flex gap-2">
              <Mail className="mt-0.5 h-4 w-4 shrink-0" />
              <a href={safeMailtoHref(siteConfig.contact.email)} className="hover:text-foreground">
                {siteConfig.contact.email}
              </a>
            </li>
            <li className="flex gap-2">
              <Phone className="mt-0.5 h-4 w-4 shrink-0" />
              <a href={safeTelHref(siteConfig.contact.phone)} className="hover:text-foreground">
                {siteConfig.contact.phone}
              </a>
            </li>
            <li className="flex gap-2">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0" /> {siteConfig.venueFull}
            </li>
          </ul>
        </div>
      </div>
      <div className="border-t border-border/80 py-5 text-center text-xs text-muted-foreground">
        © {new Date().getFullYear()} Techकृति · Kashi Institute of Technology ·{" "}
        {siteConfig.datesLabel}
      </div>
    </footer>
  );
}
