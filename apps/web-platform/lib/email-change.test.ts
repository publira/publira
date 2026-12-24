import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { confirmPlatformEmailChange } from "./email-change";

const { mockBuildClientAddressHeaders, mockConfirmEmailChange } = vi.hoisted(
  () => ({
    mockBuildClientAddressHeaders: vi.fn(),
    mockConfirmEmailChange: vi.fn(),
  })
);

vi.mock("./api-client", () => ({
  apiClient: {
    auth: {
      confirmEmailChange: mockConfirmEmailChange,
    },
  },
  buildClientAddressHeaders: mockBuildClientAddressHeaders,
  buildSessionHeaders: vi.fn(),
}));

vi.mock("./session", () => ({
  resolveAccessToken: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  mockBuildClientAddressHeaders.mockResolvedValue({});
});

describe("confirmPlatformEmailChange", () => {
  it("returns the API's answer", async () => {
    mockConfirmEmailChange.mockResolvedValueOnce({
      changed: false,
      confirmed: true,
      pendingConfirmationFor: "new_email",
    });

    await expect(confirmPlatformEmailChange("token_abc")).resolves.toEqual({
      changed: false,
      confirmed: true,
      pendingConfirmationFor: "new_email",
    });
    expect(mockConfirmEmailChange).toHaveBeenCalledWith(
      { token: "token_abc" },
      {}
    );
  });

  it("answers null when the API refuses the token", async () => {
    mockConfirmEmailChange.mockRejectedValueOnce(
      new ConnectError("expired", Code.InvalidArgument)
    );

    await expect(confirmPlatformEmailChange("token_abc")).resolves.toBeNull();
  });

  it("lets a failure no screen copy describes reach the error boundary", async () => {
    const failure = new ConnectError("boom", Code.Internal);
    mockConfirmEmailChange.mockRejectedValueOnce(failure);

    await expect(confirmPlatformEmailChange("token_abc")).rejects.toBe(failure);
  });
});
