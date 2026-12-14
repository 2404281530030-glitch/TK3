import { Globe, Instagram, Linkedin, Mail, MapPin, Phone, Youtube } from "lucide-react";
import { Reveal3D } from "@/components/motion/Reveal3D";
import { CatalogErrorState, CatalogLoadingGrid } from "@/components/QueryStatePanel";
import { useSiteSettings } from "@/hooks/usePublicCatalog";
import { safeExternalHref, safeMailtoHref, safeTelHref } from "@/lib/media";

function ContactPage() {
  const { data: settings, isLoading, isError, refetch, isFetching } = useSiteSettings();

  if (isLoading && !settings) {
    return (
      <div className="mx-auto min-h-screen max-w-3xl px-5 pb-16 pt-32">
        <h1 className="font-display mb-6 text-center text-4xl font-bold md:text-5xl">
          Get In Touch
        </h1>
        <CatalogLoadingGrid cards={3} />
      </div>
    );
  }

  if (isError && !settings) {
    return (
      <div className="mx-auto min-h-screen max-w-3xl px-5 pb-16 pt-32">
        <h1 className="sr-only">Get In Touch</h1>
        <CatalogErrorState
          title="Could not load contact channels"
          onRetry={() => void refetch()}
          retrying={isFetching}
        />
      </div>
    );
  }

  const venueEyebrow = settings?.collegeName || settings?.collegeShortName || settings?.venue || "";
  const addressText = settings?.address || settings?.venue || "";

  const cards = [
    settings?.social.instagram
      ? {
          href: safeExternalHref(settings.social.instagram),
          external: true,
          label: "Follow us on Instagram",
          icon: Instagram,
          border: "border-crimson/35 glow-crimson hover:border-crimson",
          iconColor: "text-crimson",
        }
      : null,
    settings?.social.linkedin
      ? {
          href: safeExternalHref(settings.social.linkedin),
          external: true,
          label: "Connect on LinkedIn",
          icon: Linkedin,
          border: "border-primary/35 glow-sky hover:border-primary",
          iconColor: "text-primary",
        }
      : null,
    settings?.social.youtube
      ? {
          href: safeExternalHref(settings.social.youtube),
          external: true,
          label: "Watch on YouTube",
          icon: Youtube,
          border: "border-crimson/35 glow-crimson hover:border-crimson",
          iconColor: "text-crimson",
        }
      : null,
    settings?.social.website
      ? {
          href: safeExternalHref(settings.social.website),
          external: true,
          label: "Visit official website",
          icon: Globe,
          border: "border-primary/35 glow-sky hover:border-primary",
          iconColor: "text-primary",
        }
      : null,
    settings?.contactEmail
      ? {
          href: safeMailtoHref(settings.contactEmail),
          external: false,
          label: `Email: ${settings.contactEmail}`,
          icon: Mail,
          border: "border-amber/35 glow-amber hover:border-amber",
          iconColor: "text-amber",
        }
      : null,
    settings?.contactPhone
      ? {
          href: safeTelHref(settings.contactPhone),
          external: false,
          label: `Call: ${settings.contactPhone}`,
          icon: Phone,
          border: "border-primary/35 glow-sky hover:border-primary",
          iconColor: "text-primary",
        }
      : null,
  ].filter(Boolean);

  return (
    <div className="mx-auto min-h-screen max-w-3xl px-5 pb-16 pt-32 text-center">
      {venueEyebrow && <p className="section-eyebrow">{venueEyebrow}</p>}
      <h1 className="font-display mt-2 text-4xl font-bold md:text-5xl">Get In Touch</h1>
      <p className="mt-3 text-base text-muted-foreground sm:text-lg">
        Follow our official channels or reach the organizing desk directly.
      </p>

      <div className="mt-10 space-y-4">
        {cards.map((item, idx) => (
          <Reveal3D key={item.label} preset="rise" index={idx}>
            <a
              href={item.href}
              target={item.external ? "_blank" : undefined}
              rel={item.external ? "noopener noreferrer" : undefined}
              className={`glass flex min-h-16 items-center justify-center gap-3 rounded-2xl border px-6 py-5 text-lg font-medium text-foreground transition-transform hover:-translate-y-0.5 ${item.border}`}
            >
              <item.icon className={`h-5 w-5 ${item.iconColor}`} aria-hidden="true" />
              <span>{item.label}</span>
            </a>
          </Reveal3D>
        ))}

        {addressText && (
          <Reveal3D preset="rise" index={cards.length}>
            <div className="glass flex items-center justify-center gap-2.5 rounded-2xl border border-border px-6 py-4 text-sm text-muted-foreground">
              <MapPin className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <span>{addressText}</span>
            </div>
          </Reveal3D>
        )}

        {cards.length === 0 && !addressText && (
          <div className="glass rounded-2xl border border-border p-8 text-sm text-muted-foreground">
            Contact details are being updated by the organizing committee.
          </div>
        )}
      </div>
    </div>
  );
}

export default ContactPage;
