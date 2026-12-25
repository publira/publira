import { Code, ConnectError } from "@publira/api-client/errors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockProcessMailEventWebhook } = vi.hoisted(() => ({
  mockProcessMailEventWebhook: vi.fn(),
}));

vi.mock("#lib/api-client", () => ({
  apiClient: {
    notification: {
      processMailEventWebhook: mockProcessMailEventWebhook,
    },
  },
}));

const {
  forwardMailEventWebhook,
  MAIL_EVENT_AUTH_CHALLENGE,
  MAX_MAIL_EVENT_PAYLOAD_BYTES,
} = await import("./mail-event-webhook");

const TENANT_ID = "11111111-1111-4111-8111-111111111111";

/** A batch of SendGrid events, signed in the headers over the exact bytes. */
const sendGridPost = () => ({
  body: '[{"email":"alex.reader@example.net","event":"bounce","type":"bounce"}]\r\n',
  headers: {
    "content-type": "application/json",
    "x-twilio-email-event-webhook-signature": "MEUCIGHQVtGj+Y3LkG9fLcxf3qfI",
    "x-twilio-email-event-webhook-timestamp": "1798182245",
  },
});

/** An SNS delivery to a subscription with basic auth in its URL. */
const sesPost = () => ({
  body: JSON.stringify({
    Message: '{"notificationType":"Bounce"}',
    TopicArn: "arn:aws:sns:us-east-1:123456789012:publira-mail-events",
    Type: "Notification",
  }),
  headers: {
    authorization: "Basic ZXZlbnRzOnNlc190b2tlbg==",
    "content-type": "text/plain; charset=UTF-8",
    "x-amz-sns-message-type": "Notification",
  },
});

const post = (
  provider: string,
  { body, headers }: { body: BodyInit; headers: Record<string, string> }
) =>
  new Request(
    `https://shop.example.test/api/v1/webhook/mail-events/${provider}`,
    { body, headers, method: "POST" }
  );

describe("forwardMailEventWebhook", () => {
  beforeEach(() => {
    mockProcessMailEventWebhook.mockReset();
    mockProcessMailEventWebhook.mockResolvedValue({});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ["sendgrid", sendGridPost()],
    ["ses", sesPost()],
  ])(
    "forwards a %s post with its body and every header intact",
    async (provider, { body, headers }) => {
      const response = await forwardMailEventWebhook(
        post(provider, { body, headers }),
        { provider, tenantId: TENANT_ID }
      );

      expect(response.status).toBe(200);
      expect(mockProcessMailEventWebhook).toHaveBeenCalledWith({
        headers,
        provider,
        payload: new TextEncoder().encode(body),
        tenant: { tenantId: TENANT_ID },
      });
    }
  );

  it("answers 404 without calling the API server for an id no provider could have", async () => {
    const response = await forwardMailEventWebhook(
      post("send-grid", sendGridPost()),
      { provider: "send-grid", tenantId: TENANT_ID }
    );

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: "mail event provider not found",
    });
    expect(mockProcessMailEventWebhook).not.toHaveBeenCalled();
  });

  it("answers 400 for a malformed tenant path", async () => {
    const response = await forwardMailEventWebhook(
      post("sendgrid", sendGridPost()),
      { provider: "sendgrid", tenantId: "not-a-tenant" }
    );

    expect(response.status).toBe(400);
    expect(mockProcessMailEventWebhook).not.toHaveBeenCalled();
  });

  it("challenges a request refused as unauthenticated for basic auth", async () => {
    mockProcessMailEventWebhook.mockRejectedValue(
      new ConnectError("", Code.Unauthenticated)
    );

    const response = await forwardMailEventWebhook(post("ses", sesPost()), {
      provider: "ses",
      tenantId: TENANT_ID,
    });

    expect(response.status).toBe(401);
    expect(response.headers.get("WWW-Authenticate")).toBe(
      MAIL_EVENT_AUTH_CHALLENGE
    );
  });

  it.each([
    [Code.NotFound, 404],
    [Code.InvalidArgument, 400],
    [Code.Unavailable, 503],
  ])("maps the RPC code %s to %i without a challenge", async (code, status) => {
    mockProcessMailEventWebhook.mockRejectedValue(new ConnectError("", code));

    const response = await forwardMailEventWebhook(
      post("sendgrid", sendGridPost()),
      { provider: "sendgrid", tenantId: TENANT_ID }
    );

    expect(response.status).toBe(status);
    expect(response.headers.has("WWW-Authenticate")).toBe(false);
  });

  it("forwards a body of exactly the limit and acknowledges a larger one without forwarding it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { headers } = sendGridPost();

    const atLimit = await forwardMailEventWebhook(
      post("sendgrid", {
        body: new Uint8Array(MAX_MAIL_EVENT_PAYLOAD_BYTES),
        headers,
      }),
      { provider: "sendgrid", tenantId: TENANT_ID }
    );

    expect(atLimit.status).toBe(200);
    expect(
      mockProcessMailEventWebhook.mock.calls[0]?.[0].payload.byteLength
    ).toBe(MAX_MAIL_EVENT_PAYLOAD_BYTES);
    expect(warn).not.toHaveBeenCalled();

    mockProcessMailEventWebhook.mockClear();

    const pastLimit = await forwardMailEventWebhook(
      post("sendgrid", {
        body: new Uint8Array(MAX_MAIL_EVENT_PAYLOAD_BYTES + 1),
        headers,
      }),
      { provider: "sendgrid", tenantId: TENANT_ID }
    );

    expect(pastLimit.status).toBe(200);
    expect(mockProcessMailEventWebhook).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledOnce();
  });
});
