import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getMessagesFor } from "./messages";
import type { AdminMessageAccessor } from "./messages";
import {
  settingsFieldViolation,
  unstructuredSettingsError,
} from "./settings-error.test-helpers";

const {
  mockGetAccessToken,
  mockGetTenantPublicInfo,
  mockUpdateTenantTimezoneApi,
} = vi.hoisted(() => ({
  mockGetAccessToken: vi.fn(),
  mockGetTenantPublicInfo: vi.fn(),
  mockUpdateTenantTimezoneApi: vi.fn(),
}));

vi.mock("./session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("./public-api", () => ({
  getTenantPublicInfo: mockGetTenantPublicInfo,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    tenantSettings: {
      updateTenantTimezone: mockUpdateTenantTimezoneApi,
    },
  },
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

describe("tenant-timezone", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("returns the time zone the public tenant read answered with", async () => {
    mockGetTenantPublicInfo.mockResolvedValueOnce({
      timezone: "America/Los_Angeles",
    });

    const { getTenantTimezone } = await import("./tenant-timezone");

    const result = await getTenantTimezone("TENANT001", "en");

    expect(result).toEqual({ ok: true, timezone: "America/Los_Angeles" });
    expect(mockGetTenantPublicInfo).toHaveBeenCalledWith("TENANT001");
    expect(mockGetAccessToken).not.toHaveBeenCalled();
  });

  it("returns no stand-in zone alongside the failure", async () => {
    mockGetTenantPublicInfo.mockResolvedValueOnce(null);

    const { getTenantTimezone } = await import("./tenant-timezone");

    const result = await getTenantTimezone("TENANT001", "en");

    expect(result).toEqual({
      message: "Could not load the time zone. Please try again later.",
      ok: false,
    });
  });

  it("reports a response without a time zone as a failed read", async () => {
    mockGetTenantPublicInfo.mockResolvedValueOnce({ timezone: null });

    const { getTenantTimezone } = await import("./tenant-timezone");

    const result = await getTenantTimezone("TENANT001", "en");

    expect(result.ok).toBe(false);
  });

  it("returns the saved time zone on a successful update", async () => {
    mockUpdateTenantTimezoneApi.mockResolvedValueOnce({
      timezone: "Europe/Paris",
    });

    const { updateTenantTimezone } = await import("./tenant-timezone");

    const result = await updateTenantTimezone(
      {
        tenantId: "TENANT001",
        timezone: "Europe/Paris",
      },
      "en"
    );

    expect(result).toEqual({ ok: true, timezone: "Europe/Paris" });
    expect(mockUpdateTenantTimezoneApi).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" }, timezone: "Europe/Paris" },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it.each([
    [
      "a time zone field violation",
      settingsFieldViolation("timezone"),
      (t: AdminMessageAccessor) =>
        t("admin.settings.timezone.validation.invalid"),
    ],
    [
      "an unstructured validation error",
      unstructuredSettingsError(Code.InvalidArgument),
      (t: AdminMessageAccessor) => t("errors.rpc.invalid_argument"),
    ],
  ] as const)("localizes %s", async (_name, error, message) => {
    mockUpdateTenantTimezoneApi.mockRejectedValueOnce(error);

    const { updateTenantTimezone } = await import("./tenant-timezone");

    const t = await getMessagesFor("ja");

    await expect(
      updateTenantTimezone(
        { tenantId: "TENANT001", timezone: "Asia/Nowhere" },
        "ja"
      )
    ).resolves.toEqual({ message: message(t), ok: false });
  });

  it("returns the shared permission error message without the permission", async () => {
    mockUpdateTenantTimezoneApi.mockRejectedValueOnce(
      new ConnectError("admin role required", Code.PermissionDenied)
    );

    const { updateTenantTimezone } = await import("./tenant-timezone");

    const result = await updateTenantTimezone(
      {
        tenantId: "TENANT001",
        timezone: "Europe/Paris",
      },
      "en"
    );

    expect(result).toEqual({
      message:
        "You do not have permission to perform this action. Go back or use an account that does.",
      ok: false,
    });
  });

  it("returns the time zone of the tenant as the display time zone", async () => {
    mockGetTenantPublicInfo.mockResolvedValueOnce({
      timezone: "America/Los_Angeles",
    });

    const { getTenantDisplayTimeZone } = await import("./tenant-timezone");

    await expect(getTenantDisplayTimeZone("TENANT001")).resolves.toBe(
      "America/Los_Angeles"
    );
    expect(mockGetAccessToken).not.toHaveBeenCalled();
  });

  it("answers null rather than a stand-in for a zone that could not be read", async () => {
    mockGetTenantPublicInfo.mockResolvedValueOnce(null);

    const { readTenantTimeZone } = await import("./tenant-timezone");

    await expect(readTenantTimeZone("TENANT001")).resolves.toBeNull();
  });

  it("still renders in the default time zone when the tenant cannot be read", async () => {
    // Degrading to the host's zone would make the rendered wall clock depend on
    // where the container runs, which is exactly what the tenant zone removes.
    mockGetTenantPublicInfo.mockResolvedValueOnce(null);

    const { getTenantDisplayTimeZone } = await import("./tenant-timezone");

    await expect(getTenantDisplayTimeZone("TENANT001")).resolves.toBe("UTC");
  });
});
