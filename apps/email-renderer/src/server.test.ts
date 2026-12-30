import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

import { Code, createClient } from "@connectrpc/connect";
import type { Client } from "@connectrpc/connect";
import { createConnectTransport } from "@connectrpc/connect-node";
import { EmailRendererService } from "@publira/api-client/email/renderer";
import { describe, expect, it } from "vitest";

import {
  createEmailRendererServer,
  listenOptionsFromEnv,
  parsePort,
} from "./server.ts";

const startServer = async (): Promise<Server> => {
  const server = createEmailRendererServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  return server;
};

const baseUrlOf = (server: Server): string => {
  // SAFETY: a server listening on a TCP port reports its address as an
  // `AddressInfo`; only a pipe or a socket file reports a string.
  const address = server.address() as AddressInfo;

  return `http://127.0.0.1:${address.port}`;
};

const clientOf = (server: Server): Client<typeof EmailRendererService> =>
  createClient(
    EmailRendererService,
    createConnectTransport({ baseUrl: baseUrlOf(server), httpVersion: "1.1" })
  );

const passwordResetData = {
  expires_at: "2030-01-15T12:00:00Z",
  reset_url: "https://reader.example.test/confirm-password?token=reset",
  tenant_name: "Aoto Press",
};

describe("email renderer server", () => {
  it("renders a template into HTML", async () => {
    await using server = await startServer();
    const client = clientOf(server);

    const response = await client.renderEmail({
      data: passwordResetData,
      locale: "en",
      template: "reader_password_reset",
      timeZone: "America/New_York",
    });

    expect(response.html).toContain("Reset your password");
    expect(response.html).toContain(
      "https://reader.example.test/confirm-password?token=reset"
    );
  });

  it("refuses an unknown template with invalid_argument", async () => {
    await using server = await startServer();
    const client = clientOf(server);

    await expect(
      client.renderEmail({
        data: {},
        locale: "ja",
        template: "unknown",
        timeZone: "UTC",
      })
    ).rejects.toMatchObject({
      code: Code.InvalidArgument,
      rawMessage: "unknown template: unknown",
    });
  });

  it("refuses a locale the build does not serve with invalid_argument", async () => {
    await using server = await startServer();
    const client = clientOf(server);

    await expect(
      client.renderEmail({
        data: passwordResetData,
        locale: "xx",
        template: "reader_password_reset",
        timeZone: "UTC",
      })
    ).rejects.toMatchObject({
      code: Code.InvalidArgument,
      rawMessage: "unsupported locale: xx",
    });
  });

  it("refuses a known template without its required data with invalid_argument", async () => {
    await using server = await startServer();
    const client = clientOf(server);

    await expect(
      client.renderEmail({
        data: {},
        locale: "en",
        template: "reader_password_reset",
        timeZone: "UTC",
      })
    ).rejects.toMatchObject({ code: Code.InvalidArgument });
  });

  it("serves liveness and readiness", async () => {
    await using server = await startServer();
    const baseUrl = baseUrlOf(server);

    const livez = await fetch(`${baseUrl}/livez`);
    const readyz = await fetch(`${baseUrl}/readyz`);

    expect(livez.status).toBe(200);
    await expect(livez.text()).resolves.toBe("ok");
    expect(readyz.status).toBe(200);
    await expect(readyz.json()).resolves.toEqual({
      checks: {},
      status: "ok",
    });
  });

  it.each([
    ["POST", "/livez"],
    ["GET", "/unknown"],
  ])("answers 404 to %s %s", async (method, path) => {
    await using server = await startServer();

    const response = await fetch(`${baseUrlOf(server)}${path}`, { method });

    expect(response.status).toBe(404);
  });
});

describe("listenOptionsFromEnv", () => {
  it("listens on every interface at 8080 when nothing is set", () => {
    expect(listenOptionsFromEnv({})).toEqual({ host: "0.0.0.0", port: 8080 });
  });

  it("binds the address PUBLIRA_EMAIL_RENDERER_HOST names", () => {
    expect(
      listenOptionsFromEnv({
        PORT: "8081",
        PUBLIRA_EMAIL_RENDERER_HOST: "127.0.0.1",
      })
    ).toEqual({ host: "127.0.0.1", port: 8081 });
  });
});

describe("parsePort", () => {
  it.each([
    [undefined, 8080],
    ["8081", 8081],
  ])("parses %s as %i", (value, expected) => {
    expect(parsePort(value)).toBe(expected);
  });

  it.each(["0", "65536", "invalid"])("rejects %s", (value) => {
    expect(() => parsePort(value)).toThrow(
      "PORT must be an integer between 1 and 65535"
    );
  });
});
