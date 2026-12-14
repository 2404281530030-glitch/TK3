import { Link } from "@tanstack/react-router";
import { Instagram, Linkedin, Mail, MapPin, Phone, Youtube, Globe } from "lucide-react";
import { useSiteSettings } from "@/hooks/usePublicCatalog";
import { DEFAULT_ASCII_SITE_NAME, DEFAULT_LOGO_PATH, formatSiteDateRange } from "@/lib/date-utils";
import { safeExternalHref, safeMailtoHref, safeTelHref } from "@/lib/media";
import { formatEditionLabel } from "@/lib/types/events";

export function SiteFooter() {
  const { data: settings, isError } = useSiteSettings();
  const siteTitle = settings ? formatEditionLabel(settings) : DEFAULT_ASCII_SITE_NAME;
  const datesLabel = formatSiteDateRange(settings?.eventStart, settings?.eventEnd);
  const logoUrl = settings?.logoUrl || DEFAULT_LOGO_PATH;
  const venueSummary = settings?.collegeName || settings?.collegeShortName || settings?.venue;

  const socials = [
    {
      label: "Instagram",
      href: settings?.social.instagram,
      icon: Instagram,
      hover: "hover:border-crimson hover:text-foreground",
    },
    {
      label: "LinkedIn",
      href: settings?.social.linkedin,
      icon: Linkedin,
      hover: "hover:border-primary hover:text-primary",
    },
    {
      label: "YouTube",
      href: settings?.social.youtube,
      icon: Youtube,
      hover: "hover:border-crimson hover:text-foreground",
    },
    {
      label: "Website",
      href: settings?.social.website,
      icon: Globe,
      hover: "hover:border-primary hover:text-primary",
    },
  ].filter((s) => Boolean(s.href && s.href.startsWith("https://")));

  return (
    <footer className="relative z-10 mt-24 border-t border-border/80 bg-card/30">
      <div className="mx-auto grid max-w-7xl gap-10 px-5 py-14 md:grid-cols-4">
        <div className="md:col-span-2">
          <picture>
            {!settings?.logoUrl && (
              <source type="image/webp" srcSet="/img/techkriti-logo-256.webp" />
            )}
            <img
              src={logoUrl}
              alt={siteTitle}
              width={56}
              height={56}
              loading="lazy"
              className="h-14 w-14 rounded-full object-contain"
            />
          </picture>
          <p className="mt-4 max-w-md text-sm text-muted-foreground">
            {settings?.tagline
              ? settings.tagline
              : venueSummary
                ? `Official student technical festival portal for ${venueSummary}.`
                : isError
                  ? "Festival details unavailable while reconnecting to the server."
                  : `Official technical festival portal for ${siteTitle}.`}
          </p>
          {socials.length > 0 && (
            <div className="mt-5 flex gap-3">
              {socials.map((s) => (
                <a
                  key={s.label}
                  href={safeExternalHref(s.href ?? "")}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={s.label}
                  className={`inline-flex h-11 w-11 items-center justify-center rounded-full border text-muted-foreground transition-colors ${s.hover}`}
                >
                  <s.icon className="h-4 w-4" />
                </a>
              ))}
            </div>
          )}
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
          {isError ? (
            <p className="text-xs text-muted-foreground">
              Contact details could not be loaded right now.
            </p>
          ) : (
            <ul className="space-y-3 text-sm text-muted-foreground">
              {settings?.contactEmail && (
                <li className="flex gap-2">
                  <Mail className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <a href={safeMailtoHref(settings.contactEmail)} className="hover:text-foreground">
                    {settings.contactEmail}
                  </a>
                </li>
              )}
              {settings?.contactPhone && (
                <li className="flex gap-2">
                  <Phone className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <a href={safeTelHref(settings.contactPhone)} className="hover:text-foreground">
                    {settings.contactPhone}
                  </a>
                </li>
              )}
              {(settings?.address || settings?.venue) && (
                <li className="flex gap-2">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{settings.address || settings.venue}</span>
                </li>
              )}
            </ul>
          )}
        </div>
      </div>
      <div className="border-t border-border/80 py-5 text-center text-xs text-muted-foreground">
        © {new Date().getFullYear()} {siteTitle}
        {settings?.collegeShortName ? ` · ${settings.collegeShortName}` : ""}
        {datesLabel ? ` · ${datesLabel}` : ""}
      </div>
    </footer>
  );
}
