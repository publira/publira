import {
  Code,
  ConnectError,
  rpcErrorHasFieldViolation,
  RPC_ERROR_REASON,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  settingsErrorInfo,
  settingsFieldViolation,
} from "./settings-error.test-helpers";
import {
  readSettings,
  readSettingsUncached,
  readSharedSettings,
  requestSettings,
  settleSettingsRead,
  settleSharedSettingsRead,
} from "./settings-request";

const {
  mockCacheLife,
  mockCacheTag,
  mockGetAccessToken,
  mockRequest,
  mockStepUpCallOptions,
  mockVerifyAdminPageSession,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockRequest: vi.fn(),
  mockStepUpCallOptions: vi.fn(),
  mockVerifyAdminPageSession: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./admin-page-session", () => ({
  verifyAdminPageSession: mockVerifyAdminPageSession,
}));

vi.mock("./session", () => ({ getAccessToken: mockGetAccessToken }));

vi.mock("./step-up", () => ({ stepUpCallOptions: mockStepUpCallOptions }));

vi.mock("./api-client", () => ({
  apiClient: {},
  withServiceHeaders: () => ({
    headers: { Authorization: "Bearer service-token" },
  }),
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

const LOAD_FAILED =
  "Could not load the review setting. Please try again later.";

const SESSION_ENDED = "Your session is no longer valid. Please sign in again.";
const SESSION_OPTIONS = { headers: { Authorization: "Bearer session-token" } };
const SERVICE_OPTIONS = { headers: { Authorization: "Bearer service-token" } };
const DROPPED = { expire: 0, revalidate: 0, stale: 0 };

const unauthenticated = new ConnectError("no session", Code.Unauthenticated);
const denied = new ConnectError("not yours", Code.PermissionDenied);
const unexpected = new ConnectError("boom", Code.Internal);
const refusedField = settingsFieldViolation("value");

const reauthenticationRequired = settingsErrorInfo(
  RPC_ERROR_REASON.reauthenticationRequired,
  Code.PermissionDenied
);

const rpc = {
  failed: (t: (key: "admin.settings.episode_review.load_failed") => string) =>
    t("admin.settings.episode_review.load_failed"),
  locale: "en" as const,
  request: mockRequest,
  toData: (response: { value?: string }) =>
    response.value === undefined ? undefined : { value: response.value },
};

const read = (sessionId: string) =>
  readSettings({ ...rpc, sessionId, tags: ["tag-a", "tag-b"] });

beforeEach(() => {
  vi.resetAllMocks();
  mockGetAccessToken.mockResolvedValue("session-token");
  mockVerifyAdminPageSession.mockResolvedValue({
    locale: "en",
    tenantId: "TENANT001",
  });
});

describe("readSettings", () => {
  it("answers the mapped response and keeps the entry under every tag", async () => {
    mockRequest.mockResolvedValueOnce({ value: "stored" });

    await expect(read("session-token")).resolves.toEqual({
      ok: true,
      value: "stored",
    });
    expect(mockRequest).toHaveBeenCalledWith(SESSION_OPTIONS);
    expect(mockCacheTag).toHaveBeenCalledWith("tag-a", "tag-b");
    expect(mockCacheLife).not.toHaveBeenCalled();
  });

  it("files the tags before anything is awaited", () => {
    mockRequest.mockResolvedValueOnce({ value: "stored" });

    void read("session-token");

    expect(mockCacheTag).toHaveBeenCalledOnce();
    expect(mockRequest).not.toHaveBeenCalled();
  });

  it("asks for a sign-in without calling the API when there is no session", async () => {
    await expect(read("")).resolves.toEqual({
      message: SESSION_ENDED,
      ok: false,
      requiresSignIn: true,
    });
    expect(mockRequest).not.toHaveBeenCalled();
    expect(mockCacheTag).toHaveBeenCalledWith("tag-a", "tag-b");
    expect(mockCacheLife).toHaveBeenCalledWith(DROPPED);
  });

  it("asks for a sign-in when the API rejects the session", async () => {
    mockRequest.mockRejectedValueOnce(unauthenticated);

    await expect(read("session-token")).resolves.toMatchObject({
      message: SESSION_ENDED,
      ok: false,
      requiresSignIn: true,
      unexpected: false,
    });
    expect(mockCacheLife).toHaveBeenCalledWith(DROPPED);
  });

  it("words a classified failure and drops the entry", async () => {
    mockRequest.mockRejectedValueOnce(denied);

    await expect(read("session-token")).resolves.toEqual({
      message: expect.any(String),
      ok: false,
      requiresSignIn: false,
      unexpected: false,
    });
    expect(mockCacheLife).toHaveBeenCalledWith(DROPPED);
  });

  it("marks an unexpected failure instead of throwing inside the scope", async () => {
    mockRequest.mockRejectedValueOnce(unexpected);

    await expect(read("session-token")).resolves.toEqual({
      message: LOAD_FAILED,
      ok: false,
      requiresSignIn: false,
      unexpected: true,
    });
    expect(mockCacheLife).toHaveBeenCalledWith(DROPPED);
  });

  it("reports a response that says nothing as a failed read", async () => {
    mockRequest.mockResolvedValueOnce({});

    await expect(read("session-token")).resolves.toEqual({
      message: LOAD_FAILED,
      ok: false,
      requiresSignIn: false,
    });
    expect(mockCacheLife).toHaveBeenCalledWith(DROPPED);
  });
});

describe("settleSettingsRead", () => {
  it("reads with the operator's session", async () => {
    mockRequest.mockResolvedValueOnce({ value: "stored" });

    await expect(settleSettingsRead(read)).resolves.toEqual({
      ok: true,
      value: "stored",
    });
    expect(mockRequest).toHaveBeenCalledWith(SESSION_OPTIONS);
  });

  it("answers a classified failure without the cache's own verdict", async () => {
    mockRequest.mockRejectedValueOnce(unauthenticated);

    await expect(settleSettingsRead(read)).resolves.toEqual({
      message: SESSION_ENDED,
      ok: false,
      requiresSignIn: true,
    });
  });

  it("throws an unexpected failure outside the scope", async () => {
    mockRequest.mockRejectedValueOnce(unexpected);

    await expect(settleSettingsRead(read)).rejects.toThrow();
  });
});

const readShared = () =>
  readSharedSettings({ ...rpc, tags: ["tag-a", "tag-b"] });

describe("readSharedSettings", () => {
  it("answers the mapped response, read with the service credential, under every tag", async () => {
    mockRequest.mockResolvedValueOnce({ value: "stored" });

    await expect(readShared()).resolves.toEqual({ ok: true, value: "stored" });
    expect(mockRequest).toHaveBeenCalledWith(SERVICE_OPTIONS);
    expect(mockGetAccessToken).not.toHaveBeenCalled();
    expect(mockCacheTag).toHaveBeenCalledWith("tag-a", "tag-b");
    expect(mockCacheLife).not.toHaveBeenCalled();
  });

  it("files the tags before anything is awaited", () => {
    mockRequest.mockResolvedValueOnce({ value: "stored" });

    void readShared();

    expect(mockCacheTag).toHaveBeenCalledOnce();
    expect(mockRequest).not.toHaveBeenCalled();
  });

  it.each([
    ["words a classified failure", denied, false],
    ["marks an unexpected failure", unexpected, true],
  ])("%s and drops the entry", async (_, error, isUnexpected) => {
    mockRequest.mockRejectedValueOnce(error);

    await expect(readShared()).resolves.toEqual({
      message: expect.any(String),
      ok: false,
      unexpected: isUnexpected,
    });
    expect(mockCacheLife).toHaveBeenCalledWith(DROPPED);
  });

  it("reports a response that says nothing as a failed read", async () => {
    mockRequest.mockResolvedValueOnce({});

    await expect(readShared()).resolves.toEqual({
      message: LOAD_FAILED,
      ok: false,
    });
    expect(mockCacheLife).toHaveBeenCalledWith(DROPPED);
  });
});

describe("settleSharedSettingsRead", () => {
  it("reads for the tenant and the locale of the screen", async () => {
    const cached = vi.fn(readShared);
    mockRequest.mockResolvedValueOnce({ value: "stored" });

    await expect(settleSharedSettingsRead(cached)).resolves.toEqual({
      ok: true,
      value: "stored",
    });
    expect(cached).toHaveBeenCalledWith("TENANT001", "en");
  });

  it("confirms the operator before the cached read", async () => {
    const cached = vi.fn(readShared);
    const redirect = new Error("NEXT_REDIRECT");
    mockVerifyAdminPageSession.mockRejectedValueOnce(redirect);

    await expect(settleSharedSettingsRead(cached)).rejects.toBe(redirect);
    expect(cached).not.toHaveBeenCalled();
  });

  it("throws an unexpected failure outside the scope", async () => {
    mockRequest.mockRejectedValueOnce(unexpected);

    await expect(settleSharedSettingsRead(readShared)).rejects.toThrow();
  });
});

describe("readSettingsUncached", () => {
  it("answers the mapped response without touching the cache", async () => {
    mockRequest.mockResolvedValueOnce({ value: "stored" });

    await expect(readSettingsUncached(rpc)).resolves.toEqual({
      ok: true,
      value: "stored",
    });
    expect(mockCacheTag).not.toHaveBeenCalled();
    expect(mockCacheLife).not.toHaveBeenCalled();
  });

  it("asks for a sign-in without calling the API when there is no session", async () => {
    mockGetAccessToken.mockResolvedValue("");

    await expect(readSettingsUncached(rpc)).resolves.toEqual({
      message: SESSION_ENDED,
      ok: false,
      requiresSignIn: true,
    });
    expect(mockRequest).not.toHaveBeenCalled();
  });

  it.each([
    ["a rejected session", unauthenticated, true],
    ["a classified failure", denied, false],
  ])("answers %s", async (_, error, requiresSignIn) => {
    mockRequest.mockRejectedValueOnce(error);

    await expect(readSettingsUncached(rpc)).resolves.toEqual({
      message: expect.any(String),
      ok: false,
      requiresSignIn,
    });
    expect(mockCacheLife).not.toHaveBeenCalled();
  });

  it("throws an unexpected failure as it came", async () => {
    mockRequest.mockRejectedValueOnce(unexpected);

    await expect(readSettingsUncached(rpc)).rejects.toBe(unexpected);
  });
});

describe("requestSettings", () => {
  it("answers the mapped response", async () => {
    mockRequest.mockResolvedValueOnce({ value: "stored" });

    await expect(requestSettings(rpc)).resolves.toEqual({
      ok: true,
      value: "stored",
    });
    expect(mockRequest).toHaveBeenCalledWith(SESSION_OPTIONS);
    expect(mockStepUpCallOptions).not.toHaveBeenCalled();
  });

  it("refuses without calling the API when there is no session", async () => {
    mockGetAccessToken.mockResolvedValue("");

    await expect(requestSettings(rpc)).resolves.toEqual({
      message: SESSION_ENDED,
      ok: false,
    });
    expect(mockRequest).not.toHaveBeenCalled();
  });

  it.each([
    ["a rejected session", unauthenticated],
    ["an unexpected failure", unexpected],
  ])("throws %s as it came", async (_, error) => {
    const refused = vi.fn();
    mockRequest.mockRejectedValueOnce(error);

    await expect(requestSettings({ ...rpc, refused })).rejects.toBe(error);
    expect(refused).not.toHaveBeenCalled();
  });

  it("reports a response that says nothing as a failure", async () => {
    mockRequest.mockResolvedValueOnce({});

    await expect(requestSettings(rpc)).resolves.toEqual({
      message: LOAD_FAILED,
      ok: false,
    });
  });

  it("words a classified failure by its category", async () => {
    mockRequest.mockRejectedValueOnce(denied);

    await expect(
      requestSettings({
        ...rpc,
        overrides: () => ({ forbidden: "Not yours to change." }),
      })
    ).resolves.toEqual({ message: "Not yours to change.", ok: false });
  });

  it("answers a refusal with what the RPC adds to it", async () => {
    mockRequest.mockRejectedValueOnce(refusedField);

    await expect(
      requestSettings({
        ...rpc,
        overrides: () => ({ "invalid-argument": "Not this one." }),
        refused: (cause) =>
          rpcErrorHasFieldViolation(cause, "value")
            ? { fieldErrors: { value: "Too long." }, message: "Check it." }
            : undefined,
      })
    ).resolves.toEqual({
      fieldErrors: { value: "Too long." },
      message: "Check it.",
      ok: false,
    });
  });

  it("falls back to the category when no refusal applies", async () => {
    mockRequest.mockRejectedValueOnce(refusedField);

    await expect(
      requestSettings({
        ...rpc,
        overrides: () => ({ "invalid-argument": "Check the value." }),
        refused: vi.fn(),
      })
    ).resolves.toEqual({ message: "Check the value.", ok: false });
  });

  it("sends the step-up proof and throws the request for a new one", async () => {
    const options = { headers: { Authorization: "Bearer stepped-up" } };
    mockStepUpCallOptions.mockResolvedValueOnce(options);
    mockRequest.mockRejectedValueOnce(reauthenticationRequired);

    await expect(requestSettings({ ...rpc, stepUp: true })).rejects.toBe(
      reauthenticationRequired
    );
    expect(mockStepUpCallOptions).toHaveBeenCalledWith("session-token");
    expect(mockRequest).toHaveBeenCalledWith(options);
  });
});
