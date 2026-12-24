import { describe, expect, it } from "vitest";

import { microsoftAppRedirectUris } from "./microsoft-app-redirect-uris";

describe("microsoftAppRedirectUris", () => {
  it("writes each app's identifier in lower case, as the app sends it", () => {
    expect(
      microsoftAppRedirectUris({
        android: {
          applicationId: "com.example.My_Reader",
          sha256CertFingerprints: [],
        },
        ios: { bundleIdentifier: "com.example.Reader", teamId: "ABCDE12345" },
      })
    ).toStrictEqual({
      android: "msauth://com.example.my_reader/auth",
      ios: "msauth.com.example.reader://auth",
    });
  });

  it("has no address for a platform App links names no app for", () => {
    expect(microsoftAppRedirectUris({})).toStrictEqual({
      android: undefined,
      ios: undefined,
    });
  });
});
