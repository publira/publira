import {
  WebhookDeliveryStatus,
  WebhookEventType,
} from "@publira/api-client/admin/webhook";
import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import type * as WebhooksModule from "./webhooks";

const {
  mockCacheLife,
  mockCacheTag,
  mockCreateApi,
  mockDeleteApi,
  mockGetAccessToken,
  mockListDeliveriesApi,
  mockListEndpointsApi,
  mockResendApi,
  mockRotateApi,
  mockSendTestApi,
  mockUpdateApi,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockCreateApi: vi.fn(),
  mockDeleteApi: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockListDeliveriesApi: vi.fn(),
  mockListEndpointsApi: vi.fn(),
  mockResendApi: vi.fn(),
  mockRotateApi: vi.fn(),
  mockSendTestApi: vi.fn(),
  mockUpdateApi: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    webhooks: {
      createWebhookEndpoint: mockCreateApi,
      deleteWebhookEndpoint: mockDeleteApi,
      listWebhookDeliveries: mockListDeliveriesApi,
      listWebhookEndpoints: mockListEndpointsApi,
      resendWebhookDelivery: mockResendApi,
      rotateWebhookSecret: mockRotateApi,
      sendTestWebhook: mockSendTestApi,
      updateWebhookEndpoint: mockUpdateApi,
    },
  },
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

// The RPCs that ask for a re-authentication carry the session alone here: the
// step-up token beside it is read from a cookie these tests do not set.
vi.mock("./step-up", () => ({
  stepUpCallOptions: (sessionId: string) =>
    Promise.resolve({ headers: { Authorization: `Bearer ${sessionId}` } }),
}));

const SESSION_HEADERS = { headers: { Authorization: "Bearer session-token" } };
const ENDPOINT_ID = "018f2000-0001-7000-8000-000000000001";

const storedEndpoint = {
  createdAt: "2026-11-01T00:00:00Z",
  enabled: true,
  eventTypes: [
    WebhookEventType.PURCHASE_COMPLETED,
    WebhookEventType.SUBSCRIPTION_ENDED,
    WebhookEventType.EPISODE_PUBLISHED,
  ],
  id: ENDPOINT_ID,
  secretHint: "whsec_••••••••abcd",
  updatedAt: "2026-11-02T00:00:00Z",
  url: "https://hooks.example.com/publira",
};

const storedDelivery = {
  attempts: 3,
  createdAt: "2026-11-03T00:00:00Z",
  deliveredAt: "",
  endpointId: ENDPOINT_ID,
  endpointUrl: "https://hooks.example.com/publira",
  eventId: "evt_1",
  eventType: WebhookEventType.TEST,
  id: "018f2000-0002-7000-8000-000000000001",
  lastError: "the endpoint answered HTTP 500",
  lastStatusCode: 500,
  status: WebhookDeliveryStatus.DEAD,
  updatedAt: "2026-11-03T00:10:00Z",
};

const endpointInput = {
  enabled: true,
  eventTypes: ["purchase.completed", "reader.signed_up"] as const,
  tenantId: "TENANT001",
  unknownEventTypes: [],
  url: "https://hooks.example.com/publira",
};

describe("webhooks", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("lists the endpoints under the tenant's tag", async () => {
    mockListEndpointsApi.mockResolvedValueOnce({
      endpoints: [storedEndpoint],
    });
    const { listWebhookEndpoints } = await import("./webhooks");

    const result = await listWebhookEndpoints("TENANT001", "en");

    expect(result).toEqual({
      endpoints: [
        {
          createdAt: "2026-11-01T00:00:00Z",
          enabled: true,
          eventTypes: [
            "purchase.completed",
            "subscription.ended",
            "episode.published",
          ],
          id: ENDPOINT_ID,
          secretHint: "whsec_••••••••abcd",
          unknownEventTypes: [],
          updatedAt: "2026-11-02T00:00:00Z",
          url: "https://hooks.example.com/publira",
        },
      ],
      ok: true,
    });
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:webhook-endpoints"
    );
    expect(mockCacheLife).not.toHaveBeenCalled();
  });

  it("asks for the deliveries in the status the filter names", async () => {
    mockListDeliveriesApi.mockResolvedValueOnce({
      deliveries: [storedDelivery],
      nextToken: "next",
      previousToken: "",
    });
    const { listWebhookDeliveries } = await import("./webhooks");

    const result = await listWebhookDeliveries("TENANT001", "en", {
      status: "dead",
      token: "page-2",
    });

    expect(mockListDeliveriesApi).toHaveBeenCalledWith(
      {
        limit: 20,
        status: WebhookDeliveryStatus.DEAD,
        tenant: { tenantId: "TENANT001" },
        token: "page-2",
      },
      SESSION_HEADERS
    );
    expect(result).toEqual({
      deliveries: [
        {
          attempts: 3,
          createdAt: "2026-11-03T00:00:00Z",
          deliveredAt: "",
          endpointId: ENDPOINT_ID,
          endpointUrl: "https://hooks.example.com/publira",
          eventType: "webhook.test",
          id: "018f2000-0002-7000-8000-000000000001",
          lastError: "the endpoint answered HTTP 500",
          lastStatusCode: 500,
          status: "dead",
          updatedAt: "2026-11-03T00:10:00Z",
        },
      ],
      nextToken: "next",
      ok: true,
      previousToken: "",
    });
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:webhook-deliveries"
    );
    expect(mockCacheLife).toHaveBeenCalledWith({ stale: 60 });
  });

  it("asks for every delivery when no status is named", async () => {
    mockListDeliveriesApi.mockResolvedValueOnce({ deliveries: [] });
    const { listWebhookDeliveries } = await import("./webhooks");

    await listWebhookDeliveries("TENANT001", "en");

    expect(mockListDeliveriesApi).toHaveBeenCalledWith(
      expect.objectContaining({ status: WebhookDeliveryStatus.UNSPECIFIED }),
      SESSION_HEADERS
    );
  });

  it("keeps an event this console has no word for by its number", async () => {
    mockListEndpointsApi.mockResolvedValueOnce({
      endpoints: [
        {
          ...storedEndpoint,
          eventTypes: [
            WebhookEventType.UNSPECIFIED,
            WebhookEventType.TEST,
            WebhookEventType.PURCHASE_COMPLETED,
            99,
          ],
        },
      ],
    });
    const { listWebhookEndpoints } = await import("./webhooks");

    const result = await listWebhookEndpoints("TENANT001", "en");

    expect(result).toMatchObject({
      endpoints: [
        { eventTypes: ["purchase.completed"], unknownEventTypes: [99] },
      ],
      ok: true,
    });
  });

  it("sends an event this console has no word for back with the ones it names", async () => {
    mockUpdateApi.mockResolvedValueOnce({ endpoint: storedEndpoint });
    const { updateWebhookEndpoint } = await import("./webhooks");

    const result = await updateWebhookEndpoint(
      ENDPOINT_ID,
      {
        ...endpointInput,
        eventTypes: ["purchase.completed"],
        unknownEventTypes: [99, WebhookEventType.PURCHASE_COMPLETED],
      },
      "en"
    );

    expect(result).toMatchObject({ ok: true });
    expect(mockUpdateApi).toHaveBeenCalledWith(
      expect.objectContaining({
        eventTypes: [WebhookEventType.PURCHASE_COMPLETED, 99],
      }),
      SESSION_HEADERS
    );
  });

  it("creates an endpoint and answers its secret once", async () => {
    mockCreateApi.mockResolvedValueOnce({
      endpoint: storedEndpoint,
      secret: "whsec_secret",
    });
    const { createWebhookEndpoint } = await import("./webhooks");

    const result = await createWebhookEndpoint(endpointInput, "en");

    expect(result).toMatchObject({ ok: true, secret: "whsec_secret" });
    expect(mockCreateApi).toHaveBeenCalledWith(
      {
        enabled: true,
        eventTypes: [
          WebhookEventType.PURCHASE_COMPLETED,
          WebhookEventType.READER_SIGNED_UP,
        ],
        tenant: { tenantId: "TENANT001" },
        url: "https://hooks.example.com/publira",
      },
      SESSION_HEADERS
    );
  });

  it("says a sixth endpoint is past the limit", async () => {
    mockCreateApi.mockRejectedValueOnce(
      new ConnectError("limit", Code.FailedPrecondition, undefined, [
        {
          desc: ErrorInfoSchema,
          value: { domain: "publira", reason: "WEBHOOK_ENDPOINT_LIMIT" },
        },
      ])
    );
    const { createWebhookEndpoint } = await import("./webhooks");

    const result = await createWebhookEndpoint(endpointInput, "en");

    expect(result).toEqual({
      message:
        "This tenant keeps 5 endpoints, the most it may. Delete one to add another.",
      ok: false,
    });
  });

  it("says why a secret cannot be stored when no key seals it", async () => {
    mockCreateApi.mockRejectedValueOnce(
      new ConnectError("no key", Code.FailedPrecondition)
    );
    const { createWebhookEndpoint } = await import("./webhooks");

    const result = await createWebhookEndpoint(endpointInput, "en");

    expect(result).toMatchObject({
      message: expect.stringContaining("PUBLIRA_SECRET_ENCRYPTION_KEYS"),
      ok: false,
    });
  });

  it("words a URL the API refused", async () => {
    mockUpdateApi.mockRejectedValueOnce(
      new ConnectError("invalid", Code.InvalidArgument, undefined, [
        {
          desc: BadRequestSchema,
          value: { fieldViolations: [{ field: "url" }] },
        },
      ])
    );
    const { updateWebhookEndpoint } = await import("./webhooks");

    const result = await updateWebhookEndpoint(
      ENDPOINT_ID,
      endpointInput,
      "en"
    );

    expect(result).toEqual({
      message:
        "Enter an https URL with a host name, and without a user name, a password, or a fragment.",
      ok: false,
    });
  });

  it("says only a dead delivery can be resent", async () => {
    mockResendApi.mockRejectedValueOnce(
      new ConnectError("not dead", Code.FailedPrecondition)
    );
    const { resendWebhookDelivery } = await import("./webhooks");

    const result = await resendWebhookDelivery(
      "TENANT001",
      storedDelivery.id,
      "en"
    );

    expect(result).toEqual({
      message:
        "Only a dead delivery can be resent. Reload the page to see where it stands.",
      ok: false,
    });
  });
});

describe("rotateWebhookSecret", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("names the endpoint and answers its new secret once", async () => {
    mockRotateApi.mockResolvedValueOnce({
      endpoint: storedEndpoint,
      secret: "whsec_rotated",
    });
    const { rotateWebhookSecret } = await import("./webhooks");

    const result = await rotateWebhookSecret("TENANT001", ENDPOINT_ID, "en");

    expect(result).toMatchObject({
      endpoint: { id: ENDPOINT_ID, secretHint: "whsec_••••••••abcd" },
      ok: true,
      secret: "whsec_rotated",
    });
    expect(mockRotateApi).toHaveBeenCalledWith(
      { endpointId: ENDPOINT_ID, tenant: { tenantId: "TENANT001" } },
      SESSION_HEADERS
    );
  });

  it("says why a secret cannot be stored when no key seals it", async () => {
    mockRotateApi.mockRejectedValueOnce(
      new ConnectError("no key", Code.FailedPrecondition)
    );
    const { rotateWebhookSecret } = await import("./webhooks");

    const result = await rotateWebhookSecret("TENANT001", ENDPOINT_ID, "en");

    expect(result).toEqual({
      message: expect.stringContaining("PUBLIRA_SECRET_ENCRYPTION_KEYS"),
      ok: false,
    });
  });

  // The secret is answered this once, so an answer without it is not a
  // rotation the operator can act on.
  it.each([
    ["the secret", { endpoint: storedEndpoint, secret: "" }],
    ["the endpoint", { secret: "whsec_rotated" }],
  ])(
    "reports the failure when the API answers without %s",
    async (_, response) => {
      mockRotateApi.mockResolvedValueOnce(response);
      const { rotateWebhookSecret } = await import("./webhooks");

      const result = await rotateWebhookSecret("TENANT001", ENDPOINT_ID, "en");

      expect(result).toEqual({
        message: "Could not rotate the signing secret. Please try again later.",
        ok: false,
      });
    }
  );
});

describe("deleteWebhookEndpoint", () => {
  it("names the endpoint it deletes", async () => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
    mockDeleteApi.mockResolvedValueOnce({});
    const { deleteWebhookEndpoint } = await import("./webhooks");

    await expect(
      deleteWebhookEndpoint("TENANT001", ENDPOINT_ID, "en")
    ).resolves.toEqual({ ok: true });
    expect(mockDeleteApi).toHaveBeenCalledWith(
      { endpointId: ENDPOINT_ID, tenant: { tenantId: "TENANT001" } },
      SESSION_HEADERS
    );
  });
});

describe("sendTestWebhook", () => {
  it("names the endpoint and answers the delivery owed to it", async () => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
    mockSendTestApi.mockResolvedValueOnce({
      delivery: { ...storedDelivery, status: WebhookDeliveryStatus.PENDING },
    });
    const { sendTestWebhook } = await import("./webhooks");

    await expect(
      sendTestWebhook("TENANT001", ENDPOINT_ID, "en")
    ).resolves.toMatchObject({
      delivery: {
        eventType: "webhook.test",
        id: storedDelivery.id,
        status: "pending",
      },
      ok: true,
    });
    expect(mockSendTestApi).toHaveBeenCalledWith(
      { endpointId: ENDPOINT_ID, tenant: { tenantId: "TENANT001" } },
      SESSION_HEADERS
    );
  });
});

describe("every write", () => {
  interface Write {
    /** The answer to a response without the record; absent where none is read. */
    failure?: string;
    /** The wording of a record that is gone; absent where the RPC names none. */
    gone?: string;
    name: string;
    rpc: Mock;
    /** The RPC asks for a recent re-authentication. */
    stepUp?: true;
    write: (lib: typeof WebhooksModule) => Promise<{ ok: boolean }>;
  }

  const ENDPOINT_GONE =
    "This endpoint no longer exists. Reload the page to see the current list.";

  const writes: Write[] = [
    {
      failure: "Could not add the endpoint. Please try again later.",
      name: "createWebhookEndpoint",
      rpc: mockCreateApi,
      stepUp: true,
      write: (lib) => lib.createWebhookEndpoint(endpointInput, "en"),
    },
    {
      gone: ENDPOINT_GONE,
      name: "deleteWebhookEndpoint",
      rpc: mockDeleteApi,
      write: (lib) => lib.deleteWebhookEndpoint("TENANT001", ENDPOINT_ID, "en"),
    },
    {
      failure: "Could not resend the delivery. Please try again later.",
      gone: "This delivery no longer exists. Reload the page to see the current list.",
      name: "resendWebhookDelivery",
      rpc: mockResendApi,
      write: (lib) =>
        lib.resendWebhookDelivery("TENANT001", storedDelivery.id, "en"),
    },
    {
      failure: "Could not rotate the signing secret. Please try again later.",
      gone: ENDPOINT_GONE,
      name: "rotateWebhookSecret",
      rpc: mockRotateApi,
      stepUp: true,
      write: (lib) => lib.rotateWebhookSecret("TENANT001", ENDPOINT_ID, "en"),
    },
    {
      failure: "Could not send a test event. Please try again later.",
      gone: ENDPOINT_GONE,
      name: "sendTestWebhook",
      rpc: mockSendTestApi,
      write: (lib) => lib.sendTestWebhook("TENANT001", ENDPOINT_ID, "en"),
    },
    {
      failure: "Could not save the endpoint. Please try again later.",
      gone: ENDPOINT_GONE,
      name: "updateWebhookEndpoint",
      rpc: mockUpdateApi,
      stepUp: true,
      write: (lib) =>
        lib.updateWebhookEndpoint(ENDPOINT_ID, endpointInput, "en"),
    },
  ];

  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it.each(writes)(
    "$name answers a missing session without calling the API",
    async ({ rpc, write }) => {
      mockGetAccessToken.mockResolvedValue("");

      await expect(write(await import("./webhooks"))).resolves.toEqual({
        message: "Your session is no longer valid. Please sign in again.",
        ok: false,
      });
      expect(rpc).not.toHaveBeenCalled();
    }
  );

  it.each(writes)(
    "$name rethrows a session the API rejects",
    async ({ rpc, write }) => {
      const error = new ConnectError("session expired", Code.Unauthenticated);
      rpc.mockRejectedValueOnce(error);

      await expect(write(await import("./webhooks"))).rejects.toBe(error);
    }
  );

  it.each(writes)(
    "$name rethrows an error it cannot classify",
    async ({ rpc, write }) => {
      const error = new ConnectError("boom", Code.Internal);
      rpc.mockRejectedValueOnce(error);

      await expect(write(await import("./webhooks"))).rejects.toBe(error);
    }
  );

  it.each(writes.filter(({ stepUp }) => stepUp))(
    "$name rethrows a refusal for want of a re-authentication",
    async ({ rpc, write }) => {
      const error = new ConnectError(
        "re-authenticate",
        Code.PermissionDenied,
        undefined,
        [
          {
            desc: ErrorInfoSchema,
            value: { domain: "publira", reason: "REAUTHENTICATION_REQUIRED" },
          },
        ]
      );

      rpc.mockRejectedValueOnce(error);

      await expect(write(await import("./webhooks"))).rejects.toBe(error);
    }
  );

  it.each(writes.filter(({ gone }) => gone !== undefined))(
    "$name says the record is gone",
    async ({ gone, rpc, write }) => {
      rpc.mockRejectedValueOnce(new ConnectError("not found", Code.NotFound));

      await expect(write(await import("./webhooks"))).resolves.toEqual({
        message: gone,
        ok: false,
      });
    }
  );

  it.each(writes.filter(({ failure }) => failure !== undefined))(
    "$name reports the failure when the API answers no record",
    async ({ failure, rpc, write }) => {
      rpc.mockResolvedValueOnce({});

      await expect(write(await import("./webhooks"))).resolves.toEqual({
        message: failure,
        ok: false,
      });
    }
  );
});
