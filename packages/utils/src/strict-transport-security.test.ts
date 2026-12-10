import { afterEach, describe, expect, it, vi } from "vitest";

import { FORWARDED_HEADER_ENABLED_ENV } from "./request-host";
import {
  applyStrictTransportSecurity,
  STRICT_TRANSPORT_SECURITY,
} from "./strict-transport-security";

afterEach(() => {
  vi.unstubAllEnvs();
});

const headerFor = (headers: Record<string, string>): string | null =>
  applyStrictTransportSecurity(
    { headers: new Headers(headers) },
    new Response(null)
  ).headers.get("strict-transport-security");

describe("applyStrictTransportSecurity", () => {
  it("sets the header when Forwarded names HTTPS", () => {
    expect(headerFor({ Forwarded: "for=192.0.2.1;proto=https" })).toBe(
      STRICT_TRANSPORT_SECURITY
    );
  });

  it("sets the header when X-Forwarded-Proto names HTTPS", () => {
    expect(headerFor({ "X-Forwarded-Proto": "https" })).toBe(
      STRICT_TRANSPORT_SECURITY
    );
  });

  it("leaves a response over plain HTTP alone", () => {
    expect(headerFor({ "X-Forwarded-Proto": "http" })).toBeNull();
    expect(headerFor({ Host: "localhost:3000" })).toBeNull();
  });

  it("reads X-Forwarded-Proto alone when Forwarded is switched off", () => {
    vi.stubEnv(FORWARDED_HEADER_ENABLED_ENV, "false");

    expect(
      headerFor({ Forwarded: "proto=https", "X-Forwarded-Proto": "http" })
    ).toBeNull();
  });
});
