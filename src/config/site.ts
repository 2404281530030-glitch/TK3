// TEMPORARY: site facts and schedule dates move to database settings on Day 4.

export const siteConfig = {
  name: "Techकृति 3.0",
  asciiName: "TECHKRITI 3.0",
  shortName: "Techkriti 3.0",
  tagline: "INNOVATE. CREATE. COMPETE. COLLABORATE.",
  description:
    "Techकृति 3.0 — the annual technical festival of Kashi Institute of Technology, Varanasi. Events, 24-hour hackathon, expos, schedule and registration.",
  startDate: "2027-02-19T09:00:00+05:30",
  endDate: "2027-02-20T16:00:00+05:30",
  timezone: "Asia/Kolkata",
  datesLabel: "19–20 February 2027",
  festDates: {
    1: "19 February 2027",
    2: "20 February 2027",
  } as const,
  shortDates: {
    1: "19 Feb",
    2: "20 Feb",
  } as const,
  venueShort: "Kashi Institute of Technology, Varanasi",
  venueFull: "Kashi Institute of Technology, Mirzamurad, Varanasi, UP",
  eventCountLabel: "15+",
  departmentsCountLabel: "6",
  daysCountLabel: "2",
  maxEventsFallback: 4,
  contact: {
    email: "techkriti2025@gmail.com",
    phone: "+91 9839570621",
    instagramUrl: "https://www.instagram.com/tech_kriti.kashi",
    linkedinUrl: "https://www.linkedin.com/company/techkriti-kashi/",
  },
  ogImagePath: "/og-image.png",
  ogImageWidth: 1200,
  ogImageHeight: 630,
  locale: "en_IN",
} as const;
