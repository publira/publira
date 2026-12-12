import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockResolveTenant } = vi.hoisted(() => ({
  mockResolveTenant: vi.fn(),
}));

vi.mock("#lib/api-client", () => ({ apiClient: {} }));

vi.mock("#lib/tenant-resolution", () => ({
  SUSPENDED_TENANT: "suspended",
  createTenantResolver: () => mockResolveTenant,
}));

const { resolveWebhookTenantId } = await import("./webhook");

const TENANT_ID = "11111111-1111-4111-8111-111111111111";

/** The answer the helper gave, failing the test when it resolved a tenant. */
const answerOf = async (request: Request): Promise<Response> => {
  const answer = await resolveWebhookTenantId(request);

  if (!(answer instanceof Response)) {
    throw new TypeError(`resolved tenant ${answer}, want an answer`);
  }

  return answer;
};

const notification = () =>
  new Request("https://shop.example.test/api/v1/webhook/payment/stripe", {
    body: "{}",
    headers: { host: "shop.example.test" },
    method: "POST",
  });

describe("resolveWebhookTenantId", () => {
  beforeEach(() => {
    mockResolveTenant.mockReset();
  });

  it("resolves the tenant the request's host names", async () => {
    mockResolveTenant.mockResolvedValue({
      defaultLocale: "en",
      supportedLocales: ["en"],
      tenantId: TENANT_ID,
    });

    await expect(resolveWebhookTenantId(notification())).resolves.toBe(
      TENANT_ID
    );
    expect(mockResolveTenant).toHaveBeenCalledWith(["shop.example.test"]);
  });

  it("answers 404 for a host no tenant has", async () => {
    mockResolveTenant.mockResolvedValue(null);

    const response = await answerOf(notification());

    expect(response.status).toBe(404);
  });

  it("answers a retryable 503 while the tenant is suspended", async () => {
    mockResolveTenant.mockResolvedValue("suspended");

    const response = await answerOf(notification());

    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("30");
  });

  it("answers a retryable 503 while the API cannot answer the lookup", async () => {
    mockResolveTenant.mockRejectedValue(
      new ConnectError("upstream is down", Code.Unavailable)
    );

    const response = await answerOf(notification());

    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("30");
  });

  it.each([
    ["an internal RPC error", new ConnectError("broken", Code.Internal)],
    ["a throw that is not an RPC error", new TypeError("bad mapping")],
  ])("throws %s rather than answer it as an outage", async (_, error) => {
    mockResolveTenant.mockRejectedValue(error);

    await expect(resolveWebhookTenantId(notification())).rejects.toBe(error);
  });
});
