// Centralized UI copy for student auth, onboarding, profile, and photo uploads.
// Prepared in one module to support a future Hindi translation.

export const uiMessages = {
  auth: {
    eyebrow: "Participant Portal",
    heading: "Sign in to Techकृति 3.0",
    subtitle:
      "Student sign-in uses your Google account only. We use your Google name, verified email address, and profile photo to create your festival pass.",
    googleButton: "Continue with Google",
    redirectingButton: "Redirecting to Google…",
    checkingSession: "Checking your sign-in session…",
    providerDisabledNotice:
      "Google sign-in is being set up. Please try again soon or contact the organisers.",
    providerContactLink: "Contact organisers",
    profileSetupDelayTitle: "Finalizing your participant pass…",
    profileSetupDelayBody:
      "Your Google account is signed in. Tap retry below if your pass takes a moment to initialize.",
    inAppBannerTitle: "In-app browser detected",
    inAppBannerBody: "Please open this page in Chrome or Safari to sign in with Google reliably.",
    copyLink: "Copy link",
    linkCopied: "Page link copied. Open Chrome or Safari and paste the link to continue.",
    copyFailed: "Could not copy automatically. Copy the URL from your browser menu.",
    termsPrefix: "By continuing, you agree to the",
    privacyLink: "Privacy Policy",
    termsLink: "Terms of Participation",
    errors: {
      access_denied: "Google sign-in was cancelled. No changes were made.",
      server_error: "Google sign-in hit a temporary server issue. Please try again.",
      temporarily_unavailable:
        "Authentication service is temporarily busy. Please wait a moment and retry.",
      invalid_request: "Your sign-in session could not be verified. Please start again.",
      default: "Could not complete Google sign-in. Please try again.",
    },
  },
  nav: {
    logout: "Log out",
    logoutAllTitle: "Log out of all devices?",
    logoutAllDescription:
      "This immediately ends your active Techकृति session across every browser and device where you signed in.",
    logoutAllConfirm: "Log out everywhere",
    logoutAllAction: "Log out of all devices",
    cancel: "Cancel",
  },
  profile: {
    pageTitle: "Your profile",
    onboardingEyebrow: "Step 1 of 2 · Complete your profile",
    onboardingHeading: "Set up your participant pass",
    onboardingSubtitle:
      "Tell us a bit about your college and contact details before paying the registration fee or joining any event.",
    editEyebrow: "Participant Profile",
    editHeading: "Manage your details",
    editSubtitle: "Keep your contact and college details accurate for event check-in and passes.",
    emailLabel: "Verified Google email",
    emailHelper: "Locked to your Google account and cannot be edited.",
    completeFirstGate: "Complete your profile first",
    completeBeforePayment: "Please complete your profile",
    completeFirstButton: "Complete profile",
    bannerTitle: "Finish your participant profile",
    bannerBody:
      "Complete your required details to unlock registration fee payment and team events.",
    saveButton: "Save profile",
    savingButton: "Saving profile…",
    savedToast: "Profile saved",
    onboardingSuccessTitle: "Profile completed!",
    onboardingSuccessBody:
      "You can now unlock event passes or explore competitions across departments.",
    conflictTitle: "Profile was updated elsewhere",
    conflictBody:
      "Your profile was saved in another tab or session. Choose whether to review the latest saved data or overwrite it with your current edits.",
    conflictUseLatest: "Review latest saved",
    conflictOverwrite: "Overwrite with my changes",
    rateLimitedTitle: "Too many saves right now",
    avatar: {
      label: "Profile photo",
      helper:
        "Optional square photo up to 5 MB (auto-resized cleanly to 512×512 WebP, GPS/EXIF stripped).",
      pick: "Upload photo",
      capture: "Use camera",
      uploading: "Processing & verifying photo…",
      success: "Profile photo updated.",
      tooLarge: "Choose an image smaller than 5 MB before processing.",
      invalidType: "Choose a PNG, JPEG, or WebP photo.",
      heicHint: "HEIC photos from iPhone are not supported here. Save or share as JPEG/PNG first.",
      verifyFailed: "Uploaded photo could not be verified as a valid image.",
    },
  },
} as const;
