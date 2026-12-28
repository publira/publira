import { once } from "node:events";
import { connect, createServer } from "node:net";
import type { AddressInfo, Server } from "node:net";
import { pipeline } from "node:stream";

import { expect, test } from "@playwright/test";
import type { Browser } from "@playwright/test";

import { createGenreViaUi, signInAsAdmin } from "../src/admin";
import { deleteGenresByNames, querySql, quoteSqlLiteral } from "../src/db";
import { SEED_ADMIN } from "../src/scenarios/admin-publish";
import { uniqueSuffix } from "../src/unique-suffix";
import { WEB_ADMIN_BASE_URL } from "../src/urls";

/**
 * The address the browser reaches the edge from, and so the one the edge names.
 * Every other hop connects from `127.0.0.1`, which is what the server would
 * record if the console did not pass the edge's word on.
 */
const OPERATOR_ADDRESS = "127.0.0.7";

/** The address the browser claims. The server trusts no proxy at it. */
const FORGED_ADDRESS = "203.0.113.7";

/**
 * Relays connections to the edge from {@link OPERATOR_ADDRESS}. The browser
 * takes it for an HTTP proxy, and it passes the bytes on unread: a request to a
 * proxy names its host in the request line, which the edge routes by as well.
 */
const startOperatorRelay = async (): Promise<Server> => {
  const relay = createServer((socket) => {
    const edge = connect({
      host: "127.0.0.1",
      localAddress: OPERATOR_ADDRESS,
      port: Number(new URL(WEB_ADMIN_BASE_URL).port),
    });

    // A failed connection closes the browser's, which fails the navigation.
    pipeline(socket, edge, socket, () => {});
  });

  relay.listen(0, "127.0.0.1");
  await once(relay, "listening");

  return relay;
};

const auditedClientAddress = (genreName: string): string =>
  querySql(`
    SELECT COALESCE(a.client_ip, '')
    FROM audit_logs a
    JOIN genres g ON g.public_id = a.target_id
    JOIN genre_translations gt ON gt.genre_id = g.id
    WHERE a.action = 'genre_created' AND gt.name = ${quoteSqlLiteral(genreName)};
  `);

test.describe("console audit log client address", () => {
  const suffix = uniqueSuffix();
  const genreName = `E2E Audit Address ${suffix}`;
  const forgedGenreName = `E2E Audit Forged Address ${suffix}`;

  let relay: Server;

  test.beforeAll(async () => {
    relay = await startOperatorRelay();
  });

  test.afterAll(() => {
    relay.close();
    deleteGenresByNames([genreName, forgedGenreName]);
  });

  const createGenreAsOperator = async (
    browser: Browser,
    name: string,
    extraHTTPHeaders: Record<string, string> = {}
  ): Promise<void> => {
    // SAFETY: `beforeAll` left the relay listening on a TCP port.
    const { port } = relay.address() as AddressInfo;

    const context = await browser.newContext({
      extraHTTPHeaders,
      proxy: { server: `http://127.0.0.1:${port}` },
    });

    try {
      const page = await context.newPage();

      await signInAsAdmin(page, SEED_ADMIN, "/genres");
      await createGenreViaUi(page, name);
    } finally {
      await context.close();
    }
  };

  test("records the operator's address the edge named for a console action", async ({
    browser,
  }) => {
    await createGenreAsOperator(browser, genreName);

    await expect
      .poll(() => auditedClientAddress(genreName), { timeout: 15_000 })
      .toBe(OPERATOR_ADDRESS);
  });

  test("records the address the edge named over the one the browser claimed", async ({
    browser,
  }) => {
    await createGenreAsOperator(browser, forgedGenreName, {
      Forwarded: `for=${FORGED_ADDRESS}`,
      "X-Forwarded-For": FORGED_ADDRESS,
    });

    await expect
      .poll(() => auditedClientAddress(forgedGenreName), { timeout: 15_000 })
      .toBe(OPERATOR_ADDRESS);
  });
});
