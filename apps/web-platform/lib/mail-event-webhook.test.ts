import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  MAIL_EVENT_AUTH_CHALLENGE,
  MAX_MAIL_EVENT_PAYLOAD_BYTES,
  forwardMailEventWebhook,
} from "./mail-event-webhook";

const { mockProcess } = vi.hoisted(() => ({ mockProcess: vi.fn() }));

vi.mock("./api-client", () => ({
  apiClient: {
    mailEventWebhook: { processPlatformMailEventWebhook: mockProcess },
  },
}));

const post = (
  provider: string,
  body: BodyInit = "[]",
  headers: Record<string, string> = {}
) =>
  forwardMailEventWebhook(
    new Request(
      `https://platform.example.com/api/v1/webhook/mail-events/${provider}`,
      { body, headers, method: "POST" }
    ),
    provider
  );

beforeEach(() => {
  mockProcess.mockReset();
  mockProcess.mockResolvedValue({});
});

describe("forwardMailEventWebhook", () => {
  it("forwards the exact bytes and every header", async () => {
    const body = '[{"event":"bounce",\r\n "reason":"é"}]';

    const headers = {
      authorization: "Basic ZXZlbnRzOnRva2Vu",
      "content-type": "application/json",
      "x-twilio-email-event-webhook-signature": "MEUCIQ==",
      "x-twilio-email-event-webhook-timestamp": "1791195151",
    };

    const response = await post("sendgrid", body, headers);

    expect(response.status).toBe(200);
    expect(mockProcess).toHaveBeenCalledExactlyOnceWith({
      headers,
      payload: new TextEncoder().encode(body),
      provider: "sendgrid",
    });
  });

  it("forwards SendGrid's largest batch", async () => {
    const response = await post("sendgrid", new Uint8Array(768 * 1024));

    expect(response.status).toBe(200);
    expect(mockProcess.mock.lastCall?.[0].payload).toHaveLength(768 * 1024);
  });

  it("refuses a body past the bound without calling the API server", async () => {
    const response = await post(
      "sendgrid",
      new Uint8Array(MAX_MAIL_EVENT_PAYLOAD_BYTES + 1)
    );

    expect(response.status).toBe(413);
    expect(mockProcess).not.toHaveBeenCalled();
  });

  it.each(["SendGrid", "1mail", "send-grid", "a".repeat(33)])(
    "answers 404 without calling the API server for the id %s",
    async (provider) => {
      const response = await post(provider);

      expect(response.status).toBe(404);
      expect(mockProcess).not.toHaveBeenCalled();
    }
  );

  it("challenges a request the API server refuses as unauthenticated", async () => {
    mockProcess.mockRejectedValue(new ConnectError("", Code.Unauthenticated));

    const response = await post("ses");

    expect(response.status).toBe(401);
    expect(response.headers.get("WWW-Authenticate")).toBe(
      MAIL_EVENT_AUTH_CHALLENGE
    );
  });

  it.each([
    [Code.NotFound, 404],
    [Code.InvalidArgument, 400],
    [Code.Unavailable, 503],
  ])("maps the RPC code %s to %i, with no challenge", async (code, status) => {
    mockProcess.mockRejectedValue(new ConnectError("", code));

    const response = await post("ses");

    expect(response.status).toBe(status);
    expect(response.headers.has("WWW-Authenticate")).toBe(false);
  });

  it("rethrows a failure the API server did not classify", async () => {
    const error = new ConnectError("", Code.Internal);
    mockProcess.mockRejectedValue(error);

    await expect(post("ses")).rejects.toBe(error);
  });
});
