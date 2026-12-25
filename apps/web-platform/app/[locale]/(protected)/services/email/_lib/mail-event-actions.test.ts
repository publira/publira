import {
  BadRequestSchema,
  Code,
  ConnectError,
  RPC_FIELD_VIOLATION_REASON,
} from "@publira/api-client/errors";
import {
  SECRET_UPDATE_MODE_REPLACE,
  SECRET_UPDATE_MODE_UNCHANGED,
} from "@publira/utils/secret-update";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as LocaleModule from "#lib/locale";

import { updatePlatformMailEventSettingsAction } from "./mail-event-actions";

const { mockList, mockUpdate, mockUpdateTag } = vi.hoisted(() => ({
  mockList: vi.fn(),
  mockUpdate: vi.fn(),
  mockUpdateTag: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
  updateTag: mockUpdateTag,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: vi.fn() }));

vi.mock("#lib/auth-session", () => ({
  verifyPlatformSession: vi.fn(),
  withPlatformSessionReauth: <T>(run: () => Promise<T>) => run(),
}));

vi.mock("#lib/locale", async (importOriginal) => {
  const actual = await importOriginal<typeof LocaleModule>();

  return { ...actual, getPlatformLocale: () => Promise.resolve("en") };
});

vi.mock("#lib/reauthentication", () => ({
  isReauthenticationRequired: () => false,
  rethrowReauthenticationRequiredRpcError: vi.fn(),
  withReauthentication: <T>(
    _locale: string,
    _role: string,
    run: () => Promise<T>
  ) => run(),
}));

vi.mock("#lib/api-client", () => ({
  SHARED_READ_CACHE_LIFE: {},
  apiClient: {
    mailEventSettings: {
      listPlatformMailEventProviders: mockList,
      updatePlatformMailEventSettings: mockUpdate,
    },
  },
  buildSessionHeaders: vi.fn(),
  withServiceHeaders: vi.fn(),
}));

vi.mock("#lib/session", () => ({
  resolveAccessToken: () => Promise.resolve("session-token"),
}));

vi.mock("#lib/step-up", () => ({
  stepUpCallOptions: () =>
    Promise.resolve({ headers: { "Publira-Step-Up": "step-up" } }),
}));

const STEP_UP_OPTIONS = { headers: { "Publira-Step-Up": "step-up" } };
const TOPIC_ARN = "arn:aws:sns:us-east-1:123456789012:publira-mail-events";

const save = (fields: Record<string, string>) => {
  const formData = new FormData();

  for (const [name, value] of Object.entries(fields)) {
    formData.set(name, value);
  }

  return updatePlatformMailEventSettingsAction(null, formData);
};

const newSes = {
  credential_topic_arn: TOPIC_ARN,
  credential_topic_arn_configured: "0",
  credential_topic_arn_mode: "replace",
  credential_webhook_token: "a-token-of-at-least-32-characters",
  credential_webhook_token_configured: "0",
  credential_webhook_token_mode: "replace",
  enabled: "on",
  provider: "ses",
  revision: "0",
};

const fieldsRefusal = (reason: string) =>
  new ConnectError("refused", Code.InvalidArgument, undefined, [
    {
      desc: BadRequestSchema,
      value: { fieldViolations: [{ field: "fields", reason }] },
    },
  ]);

beforeEach(() => {
  vi.clearAllMocks();
  mockUpdate.mockResolvedValue({});
  mockList.mockResolvedValue({
    providers: [
      {
        displayName: "Amazon SES",
        fields: [
          {
            minLength: 32,
            name: "webhook_token",
            required: true,
            secret: true,
          },
          { minLength: 0, name: "topic_arn", required: true, secret: false },
        ],
        id: "ses",
        webhookPath: "/api/v1/webhook/mail-events/ses",
      },
    ],
  });
});

describe("updatePlatformMailEventSettingsAction", () => {
  it("saves what was entered against the revision the form was rendered at", async () => {
    const result = await save(newSes);

    expect(result).toEqual({
      message: "The bounce and complaint report settings were saved.",
      ok: true,
    });
    expect(mockUpdate).toHaveBeenCalledWith(
      {
        enabled: true,
        expectedRevision: 0n,
        fields: [
          {
            mode: SECRET_UPDATE_MODE_REPLACE,
            name: "webhook_token",
            value: "a-token-of-at-least-32-characters",
          },
          {
            mode: SECRET_UPDATE_MODE_REPLACE,
            name: "topic_arn",
            value: TOPIC_ARN,
          },
        ],
        provider: "ses",
      },
      STEP_UP_OPTIONS
    );
    expect(mockUpdateTag.mock.calls.flat()).toEqual([
      "platform:mail-event-settings",
      "platform:audit-logs",
    ]);
  });

  it("turns the reports off and keeps the stored credentials", async () => {
    await save({
      credential_topic_arn: TOPIC_ARN,
      credential_topic_arn_configured: "1",
      credential_topic_arn_mode: "keep",
      credential_webhook_token_configured: "1",
      credential_webhook_token_mode: "keep",
      provider: "ses",
      revision: "4",
    });

    expect(mockUpdate.mock.lastCall?.[0]).toMatchObject({
      enabled: false,
      expectedRevision: 4n,
      fields: [
        { mode: SECRET_UPDATE_MODE_UNCHANGED, name: "webhook_token" },
        { mode: SECRET_UPDATE_MODE_UNCHANGED, name: "topic_arn" },
      ],
    });
  });

  it("names a required credential that is missing, and saves nothing", async () => {
    await expect(
      save({ ...newSes, credential_topic_arn: "" })
    ).resolves.toMatchObject({
      fieldErrors: {
        credential_topic_arn: "Enter this value to turn the reports on.",
      },
      ok: false,
    });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("refuses a provider the server does not register", async () => {
    await expect(save({ ...newSes, provider: "other" })).resolves.toEqual({
      message: "Choose a mail provider.",
      ok: false,
    });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it.each([
    [
      new ConnectError("stale", Code.FailedPrecondition),
      "Another operator changed the bounce and complaint report settings, so nothing was saved. Reload the screen and try again.",
    ],
    [
      fieldsRefusal(RPC_FIELD_VIOLATION_REASON.credentialTooShort),
      "Enter a credential that meets the mail provider's minimum length.",
    ],
    [
      fieldsRefusal(RPC_FIELD_VIOLATION_REASON.credentialRequired),
      "Enter the credentials the mail provider requires.",
    ],
  ])("words the refusal %s for the operator", async (refusal, message) => {
    mockUpdate.mockRejectedValue(refusal);

    await expect(save(newSes)).resolves.toEqual({ message, ok: false });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});
