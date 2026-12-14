export interface InAppBrowserDetection {
  isInApp: boolean;
  appName: string | null;
}

const KNOWN_WEBVIEWS: Array<{ pattern: RegExp; appName: string }> = [
  { pattern: /\bWhatsApp\b/i, appName: "WhatsApp" },
  { pattern: /\bInstagram\b/i, appName: "Instagram" },
  { pattern: /\b(?:FBAN|FBAV|FB_IAB)\b/i, appName: "Facebook" },
  { pattern: /\bTelegram\b/i, appName: "Telegram" },
  { pattern: /\bSnapchat\b/i, appName: "Snapchat" },
  { pattern: /\bLinkedInApp\b/i, appName: "LinkedIn" },
];

/**
 * Detects embedded social/chat WebViews that commonly block Google OAuth (`disallowed_useragent`).
 * Never prevents rendering or clicking the Google button to avoid lockouts on false positives.
 */
export function detectInAppBrowser(userAgent: string): InAppBrowserDetection {
  if (!userAgent) {
    return { isInApp: false, appName: null };
  }

  for (const entry of KNOWN_WEBVIEWS) {
    if (entry.pattern.test(userAgent)) {
      return { isInApp: true, appName: entry.appName };
    }
  }

  return { isInApp: false, appName: null };
}
