import type { Interceptor, UnaryRequest } from "@connectrpc/connect";
import { describe, expect, it, vi } from "vitest";

import { createTenantHeaderInterceptor } from "./tenant-header";

interface TenantIdFields {
  tenantId?: string;
  tenant_id?: string;
}

interface RequestMessage extends TenantIdFields {
  tenant?: TenantIdFields;
  tenantPublicId?: string;
}

const TENANT_ID = "018f0e6a-1000-7000-8000-000000000001";
const OTHER_TENANT_ID = "018f0e6a-1000-7000-8000-000000000002";

/** Runs `interceptor` on a request with `header` and `message`, and returns the `next` it called. */
const run = async (
  interceptor: Interceptor | undefined,
  header: Headers,
  message: RequestMessage
) => {
  const next = vi.fn<Parameters<Interceptor>[0]>();
  // SAFETY: the interceptor reads only `header` and `message` from the request
  // and hands it to `next` as it is, which does not read it.
  await interceptor?.(next)({ header, message } as UnaryRequest);

  return next;
};

describe("createTenantHeaderInterceptor", () => {
  it.each<[string, RequestMessage]>([
    ["tenantId", { tenantId: TENANT_ID }],
    ["tenant_id", { tenant_id: TENANT_ID }],
    ["tenant.tenantId", { tenant: { tenantId: TENANT_ID } }],
    ["tenant.tenant_id", { tenant: { tenant_id: TENANT_ID } }],
  ])(
    "fills the header from the message's %s when the request has none",
    async (_field, message) => {
      const interceptor = createTenantHeaderInterceptor({});
      const header = new Headers();

      const next = await run(interceptor, header, message);

      expect(header.get("X-Publira-Tenant-Id")).toBe(TENANT_ID);
      expect(next).toHaveBeenCalledOnce();
    }
  );

  it.each<[string, RequestMessage]>([
    ["tenantId", { tenantId: ` ${TENANT_ID}\n` }],
    ["tenant_id", { tenant_id: ` ${TENANT_ID}\n` }],
    ["tenant.tenantId", { tenant: { tenantId: ` ${TENANT_ID}\n` } }],
  ])(
    "fills the header with the message's %s trimmed",
    async (_field, message) => {
      const interceptor = createTenantHeaderInterceptor({});
      const header = new Headers();

      await run(interceptor, header, message);

      expect(header.get("X-Publira-Tenant-Id")).toBe(TENANT_ID);
    }
  );

  it.each<[string, RequestMessage]>([
    [
      "tenantId over tenant_id",
      { tenantId: TENANT_ID, tenant_id: OTHER_TENANT_ID },
    ],
    [
      "tenant_id over a blank tenantId",
      { tenantId: "  ", tenant_id: TENANT_ID },
    ],
    [
      "tenant_id over tenant.tenantId",
      { tenant: { tenantId: OTHER_TENANT_ID }, tenant_id: TENANT_ID },
    ],
    [
      "tenant.tenantId over a blank tenantId and tenant_id",
      { tenant: { tenantId: TENANT_ID }, tenantId: " ", tenant_id: "\t" },
    ],
  ])("prefers the message's %s", async (_order, message) => {
    const interceptor = createTenantHeaderInterceptor({});
    const header = new Headers();

    await run(interceptor, header, message);

    expect(header.get("X-Publira-Tenant-Id")).toBe(TENANT_ID);
  });

  it("leaves the header unset when the message names only a tenant public ID", async () => {
    const interceptor = createTenantHeaderInterceptor({});
    const header = new Headers();

    const next = await run(interceptor, header, {
      tenantPublicId: "TENANT000001",
    });

    expect(header.get("X-Publira-Tenant-Id")).toBeNull();
    expect(next).toHaveBeenCalledOnce();
  });

  it("keeps an existing header", async () => {
    const interceptor = createTenantHeaderInterceptor({
      tenantId: OTHER_TENANT_ID,
    });

    const header = new Headers();
    header.set("X-Publira-Tenant-Id", TENANT_ID);

    await run(interceptor, header, {
      tenant: { tenantId: OTHER_TENANT_ID },
    });

    expect(header.get("X-Publira-Tenant-Id")).toBe(TENANT_ID);
  });

  // `Headers` already strips spaces and tabs from a value, so a no-break space
  // and a vertical tab are the whitespace that reaches the interceptor.
  it.each([" ", "\v"])(
    "fills the header when the existing one is only %j",
    async (blank) => {
      const interceptor = createTenantHeaderInterceptor({});

      const header = new Headers();
      header.set("X-Publira-Tenant-Id", blank);

      await run(interceptor, header, { tenantId: TENANT_ID });

      expect(header.get("X-Publira-Tenant-Id")).toBe(TENANT_ID);
    }
  );

  it.each([
    ["a fixed options.tenantId", TENANT_ID],
    ["the options.tenantId resolver's value", () => TENANT_ID],
  ])("prefers %s over the message", async (_source, tenantId) => {
    const interceptor = createTenantHeaderInterceptor({ tenantId });
    const header = new Headers();

    await run(interceptor, header, {
      tenant: { tenantId: OTHER_TENANT_ID },
    });

    expect(header.get("X-Publira-Tenant-Id")).toBe(TENANT_ID);
  });

  it("fills the header from the message when the options.tenantId resolver returns undefined", async () => {
    const tenantId = vi.fn<() => string | undefined>();
    const interceptor = createTenantHeaderInterceptor({ tenantId });
    const header = new Headers();

    await run(interceptor, header, { tenantId: TENANT_ID });

    expect(tenantId).toHaveBeenCalledOnce();
    expect(header.get("X-Publira-Tenant-Id")).toBe(TENANT_ID);
  });
});
