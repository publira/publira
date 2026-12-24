import { Code, ConnectError } from "@publira/api-client/errors";
import {
  createForwardedInterceptor,
  forwardedHeadersOf,
} from "@publira/api-client/forwarded";
import { createPublicApiClient } from "@publira/api-client/public/client";
import { buildBearerHeaders } from "@publira/web-session";
import { headers } from "next/headers";

const DEFAULT_GRPC_URL = "http://localhost:8000/rpc";

const readForwardedHeaders = async () => {
  const requestHeaders = await headers();

  return forwardedHeadersOf(requestHeaders);
};

export const apiClient = createPublicApiClient({
  baseUrl: process.env.PUBLIRA_GRPC_URL ?? DEFAULT_GRPC_URL,
  interceptors: [createForwardedInterceptor(readForwardedHeaders)],
  transport: "grpc",
});

/**
 * Call options for every call sent for one person without a session, outside
 * a shared `"use cache"` scope: sign-in, sign-up, a password reset, a link's
 * token, a guest's contact message, a signed-out checkout. Without them the
 * API takes the call for the app's own, made for every reader at once, and
 * holds no one client to it; only a call with a session gets the address from
 * the interceptor.
 */
export const buildClientAddressHeaders = async () => {
  const forwarded = await readForwardedHeaders();

  return { headers: forwarded };
};

/**
 * Call options for an RPC the reader's session authorizes. Without a token it
 * throws the `unauthenticated` the API would answer, so the call is never sent
 * and the caller's reauthentication handles it like a session the API rejects.
 */
export const buildSessionHeaders = (accessToken: string) => {
  if (!accessToken) {
    throw new ConnectError("no session", Code.Unauthenticated);
  }

  return buildBearerHeaders(accessToken);
};
