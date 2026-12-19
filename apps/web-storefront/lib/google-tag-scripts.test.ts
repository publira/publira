import { describe, expect, it } from "vitest";

import { googleTagScripts, loadsGoogleTagOn } from "./google-tag-scripts";
import type { GoogleTagServing } from "./google-tag-scripts";

const ORIGIN = "https://comics.example.com";

const both = (serving: GoogleTagServing) => ({
  consentMode: "not_required" as const,
  ga4MeasurementId: "G-ABC123DEF4",
  gtmContainerId: "GTM-ABC1234",
  serving,
});

describe("googleTagScripts", () => {
  it("loads both tags from Google in the google mode", () => {
    expect(googleTagScripts(both({ mode: "google" }), null)).toEqual({
      ga4: {
        measurementId: "G-ABC123DEF4",
        src: "https://www.googletagmanager.com/gtag/js?id=G-ABC123DEF4",
      },
      gtm: { src: "https://www.googletagmanager.com/gtm.js?id=GTM-ABC1234" },
    });
  });

  it("loads both tags from the server container and sends GA4's hits there", () => {
    expect(
      googleTagScripts(
        both({
          mode: "server_container",
          serverContainerUrl: "https://sgtm.example.com",
        }),
        null
      )
    ).toEqual({
      ga4: {
        config: { server_container_url: "https://sgtm.example.com" },
        measurementId: "G-ABC123DEF4",
        src: "https://sgtm.example.com/gtag/js?id=G-ABC123DEF4",
      },
      gtm: {
        src: "https://sgtm.example.com/gtm.js?id=GTM-ABC1234",
      },
    });
  });

  it("loads both tags from the gateway path on the storefront's own origin", () => {
    expect(
      googleTagScripts(
        both({ gatewayPath: "_abcdefghijklmnop", mode: "gateway" }),
        ORIGIN
      )
    ).toEqual({
      ga4: {
        measurementId: "G-ABC123DEF4",
        src: "https://comics.example.com/_abcdefghijklmnop/?id=G-ABC123DEF4",
      },
      gtm: {
        src: "https://comics.example.com/_abcdefghijklmnop/?id=GTM-ABC1234",
      },
    });
  });

  it("loads nothing through a gateway whose origin is unknown", () => {
    expect(
      googleTagScripts(
        both({ gatewayPath: "_abcdefghijklmnop", mode: "gateway" }),
        null
      )
    ).toBeNull();
  });

  it("loads only the tag the tenant has an ID for", () => {
    expect(
      googleTagScripts(
        {
          consentMode: "not_required",
          ga4MeasurementId: "",
          gtmContainerId: "GTM-ABC1234",
          serving: { mode: "google" },
        },
        null
      )
    ).toEqual({
      gtm: { src: "https://www.googletagmanager.com/gtm.js?id=GTM-ABC1234" },
    });
    expect(
      googleTagScripts(
        {
          consentMode: "not_required",
          ga4MeasurementId: "G-ABC123DEF4",
          gtmContainerId: "",
          serving: { mode: "google" },
        },
        null
      )
    ).toEqual({
      ga4: {
        measurementId: "G-ABC123DEF4",
        src: "https://www.googletagmanager.com/gtag/js?id=G-ABC123DEF4",
      },
    });
  });
});

describe("loadsGoogleTagOn", () => {
  it.each([
    "/login",
    "/login/two-step",
    "/signup",
    "/signup/continue",
    "/signup/pending",
    "/reset-password",
    "/reset-password/requested",
    "/confirm-password",
    "/confirm-email",
    "/verify",
    "/resend-verification",
    "/resend-verification/requested",
    "/settings",
    "/settings/security",
    "/settings/agreement",
    "/pay/paidy/0123456789abcdef0123456789abcdef",
  ])("leaves the tag off %s", (path) => {
    expect(loadsGoogleTagOn(path)).toBe(false);
  });

  it.each([
    "/",
    "/series/01HSERIES",
    "/my",
    "/my/library",
    "/notifications",
    "/loginhelp",
    "/settingsguide",
    "/payments",
  ])("loads the tag on %s", (path) => {
    expect(loadsGoogleTagOn(path)).toBe(true);
  });
});
