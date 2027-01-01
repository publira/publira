/**
 * What the emulators' unit tests share: starting an emulator as the E2E stack
 * starts one, calling it, and receiving the notifications it sends.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { sign, verify } from "node:crypto";
import type { KeyObject } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { IncomingHttpHeaders } from "node:http";
import { createServer as createSocketServer } from "node:net";
import type { AddressInfo, Server } from "node:net";
import { text } from "node:stream/consumers";
import { after } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

/** How often a start is tried again when another process takes its port. */
const START_ATTEMPTS = 3;

/** How long an emulator may take to answer `/readyz`. */
const READY_TIMEOUT_MS = 20_000;

/** Listen on a free port of loopback, and answer which. */
const listen = async (server: Server): Promise<number> => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  // SAFETY: a server that listens on a TCP port has an AddressInfo.
  return (server.address() as AddressInfo).port;
};

const freePort = async (): Promise<number> => {
  const server = createSocketServer();
  const port = await listen(server);

  server.close();
  await once(server, "close");

  return port;
};

const isReady = async (origin: string): Promise<boolean> => {
  try {
    const response = await fetch(`${origin}/readyz`);

    return response.ok;
  } catch {
    return false;
  }
};

/** Whether `child` came to answer `/readyz` rather than exit. */
const becomesReady = async (
  child: ChildProcess,
  origin: string
): Promise<boolean> => {
  const deadline = performance.now() + READY_TIMEOUT_MS;

  while (child.exitCode === null && performance.now() < deadline) {
    // oxlint-disable-next-line no-await-in-loop -- each probe waits for the one before it
    if (await isReady(origin)) {
      return child.exitCode === null;
    }

    // oxlint-disable-next-line no-await-in-loop -- each probe waits for the one before it
    await sleep(50);
  }

  return false;
};

/**
 * Start the emulator whose process is the file `entry`, on a free port handed
 * to it in `portVariable`, and answer its origin. It sees `env` and nothing
 * else of the environment, and is stopped once the test file's tests are done.
 */
export const startEmulator = async (
  entry: string,
  portVariable: string,
  env: Record<string, string> = {}
): Promise<string> => {
  for (let attempt = 0; attempt < START_ATTEMPTS; attempt += 1) {
    // oxlint-disable-next-line no-await-in-loop -- an attempt follows the one that failed
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;

    const child = spawn(process.execPath, [entry], {
      env: { ...env, [portVariable]: String(port) },
      stdio: ["ignore", "ignore", "inherit"],
    });

    // oxlint-disable-next-line no-await-in-loop -- an attempt follows the one that failed
    if (await becomesReady(child, origin)) {
      after(() => {
        child.kill();
      });

      return origin;
    }

    child.kill();
  }

  throw new Error(`${entry} did not become ready`);
};

/** What an emulator answered a call. */
export interface Answer<Body> {
  body: Body;
  headers: Headers;
  status: number;
}

/** A value JSON can carry. */
export type JSONValue =
  | JSONObject
  | boolean
  | number
  | string
  | readonly JSONValue[]
  | null;

export interface JSONObject {
  readonly [key: string]: JSONValue;
}

/** A call of an emulator: `json` or `form` is its body, `GET` without one. */
export interface Call {
  form?: Record<string, string>;
  headers?: Record<string, string>;
  json?: JSONValue;
  method?: string;
}

/** What answers a call: `fetch`, or the `request` of an emulator's application. */
type Send = (url: string, init: RequestInit) => Promise<Response> | Response;

/** The ways to call an emulator through `send`. */
export const callsThrough = (send: Send) => {
  /** Call `url` and answer its body as text, following no redirect. */
  const callText = async (
    url: string,
    { form, headers = {}, json, method }: Call = {}
  ): Promise<Answer<string>> => {
    const body = json
      ? JSON.stringify(json)
      : form && new URLSearchParams(form);

    // A refusal is an answer a test reads, so no status is an error here.
    const response = await send(url, {
      body: body ?? null,
      headers: json
        ? { "content-type": "application/json", ...headers }
        : headers,
      method: method ?? (body === undefined ? "GET" : "POST"),
      redirect: "manual",
    });

    return {
      body: await response.text(),
      headers: response.headers,
      status: response.status,
    };
  };

  /** Call `url` and answer its JSON body, which the caller names the type of. */
  const callJSON = async <Body>(
    url: string,
    call: Call = {}
  ): Promise<Answer<Body>> => {
    const answer = await callText(url, call);

    // SAFETY: the test names the body the emulator answers, and asserts on it.
    return { ...answer, body: JSON.parse(answer.body) as Body };
  };

  return { callJSON, callText };
};

/** The calls that reach a process {@link startEmulator} started. */
export const { callJSON, callText } = callsThrough(fetch);

/** A notification an emulator sent. */
export interface Notification {
  body: string;
  headers: IncomingHttpHeaders;
  path: string;
}

/**
 * A storefront for an emulator to notify at `url`, whose host is a tenant's
 * `*.localhost` name as the stack's are. It answers each notification with
 * what `answers` holds next, and `200` once it is empty.
 */
export const startStorefront = async (): Promise<{
  answers: { body: string; status: number }[];
  notifications: Notification[];
  url: string;
}> => {
  const answers: { body: string; status: number }[] = [];
  const notifications: Notification[] = [];

  const server = createServer(async (request, response) => {
    notifications.push({
      body: await text(request),
      headers: request.headers,
      path: request.url ?? "",
    });

    const { body, status } = answers.shift() ?? { body: "", status: 200 };
    response.writeHead(status);
    response.end(body);
  });

  const port = await listen(server);

  after(() => {
    server.close();
  });

  return {
    answers,
    notifications,
    url: `http://tenant.localhost:${port}/webhooks`,
  };
};

const base64url = (value: Buffer | string): string =>
  Buffer.from(value).toString("base64url");

/** A JWT of `claims` signed with the PEM `key`, as publira server signs one. */
export const signJWT = (
  header: { alg: "ES256" | "RS256"; kid?: string },
  claims: JSONObject,
  key: string
): string => {
  const input = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claims))}`;

  const signature = sign("sha256", Buffer.from(input), {
    dsaEncoding: "ieee-p1363",
    key,
  });

  return `${input}.${base64url(signature)}`;
};

const decode = (part: string) =>
  JSON.parse(Buffer.from(part, "base64url").toString());

/**
 * The header and payload of `jws`, once its signature verified under the key
 * `keyOf` answers for its header. It is written apart from the emulators' own
 * signing, so that a mistake there does not pass its test.
 */
export const verifiedJWS = (
  jws: string,
  keyOf: (header: { x5c?: string[] }) => KeyObject
) => {
  const [header = "", payload = "", signature = ""] = jws.split(".");
  const decoded = decode(header);

  assert.ok(
    verify(
      "sha256",
      Buffer.from(`${header}.${payload}`),
      { dsaEncoding: "ieee-p1363", key: keyOf(decoded) },
      Buffer.from(signature, "base64url")
    )
  );

  return { header: decoded, payload: decode(payload) };
};
