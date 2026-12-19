"use client";

import { usePathname } from "next/navigation";
import Script from "next/script";
import { useEffect } from "react";

import {
  initializeGoogleAnalytics,
  initializeAnalyticsConsent,
  useAnalyticsConsent,
} from "#lib/analytics-consent";
import {
  hasGoogleTagStarted,
  markTagStarted,
  useGoogleTagDocument,
} from "#lib/google-tag-document";
import { loadsGoogleTagOn } from "#lib/google-tag-scripts";
import type {
  GoogleTagScripts,
  GoogleTagSettings,
} from "#lib/google-tag-scripts";
import { toBarePathname } from "#lib/locale-path";

import { ReloadDocument } from "./reload-document";

/**
 * Starts each loader once per document, after queuing the consent and setup
 * commands it consumes. Opt-in defers all loader requests until consent.
 */
export const GoogleTagLoader = ({
  consent,
  ga4,
  gtm,
}: GoogleTagScripts & {
  consent?: {
    cookieName: string;
    mode: Exclude<GoogleTagSettings["consentMode"], "not_required">;
  };
}) => {
  const pathname = usePathname();
  const answer = useAnalyticsConsent(consent?.cookieName ?? "");
  const { tagStarted, untaggedPageShown } = useGoogleTagDocument();

  const eligible = loadsGoogleTagOn(toBarePathname(pathname));

  const shouldLoad =
    !consent || consent.mode === "external" || answer === "granted";

  const reload = eligible && shouldLoad && untaggedPageShown;
  const consentMode = consent?.mode;
  const cookieName = consent?.cookieName ?? "";

  useEffect(() => {
    if (!eligible || reload) {
      return;
    }

    if (consentMode) {
      initializeAnalyticsConsent(consentMode === "opt_in" ? cookieName : null);
    }

    if (!shouldLoad || hasGoogleTagStarted()) {
      return;
    }

    if (gtm) {
      window.dataLayer ??= [];
      window.dataLayer.push({
        "gtm.start": Temporal.Now.instant().epochMilliseconds,
        event: "gtm.js",
      });
    }

    if (ga4) {
      initializeGoogleAnalytics(ga4);
    }

    markTagStarted();
  }, [eligible, reload, consentMode, cookieName, shouldLoad, gtm, ga4]);

  // A client navigation keeps the page it leaves in the document, hidden
  // with what was typed into it, so start the tag in a fresh document.
  if (reload) {
    return <ReloadDocument />;
  }

  if (!eligible || !shouldLoad || !tagStarted) {
    return null;
  }

  return (
    <>
      {gtm ? <Script id="publira-gtm" src={gtm.src} /> : null}
      {ga4 ? <Script id="publira-gtag" src={ga4.src} /> : null}
    </>
  );
};
