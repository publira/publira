import {
  Code,
  isRpcError,
  rethrowUnclassifiedRpcError,
} from "@publira/api-client/errors";
import { readBoundedBody } from "@publira/utils/bounded-body";
import { NextResponse } from "next/server";
import { z } from "zod";

import { apiClient } from "./api-client";

/**
 * The largest body forwarded. SendGrid posts a batch of up to 768 KB, and the
 * API server reads at most 1 MiB of a request, which the headers share.
 */
export const MAX_MAIL_EVENT_PAYLOAD_BYTES = 960 * 1024;

/**
 * The challenge of a request the API server refuses as unauthenticated: SNS
 * sends the credentials in its subscription URL only once it is challenged.
 */
export const MAIL_EVENT_AUTH_CHALLENGE = 'Basic realm="mail events"';

/** The shape the API server's provider registry accepts as an id. */
const providerIdSchema = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/u);

const refusal = (
  status: number,
  error: string,
  headers?: Record<string, string>
) => NextResponse.json({ error }, { headers, status });

const notFound = () => refusal(404, "mail event provider not found");

/**
 * Forward a mail provider's request to the API server without inspecting it:
 * the exact bytes and every header go through, and the API server verifies the
 * request with the credentials saved for the platform's relay.
 *
 * Neither the session nor the same-origin check applies: a provider has no
 * browser, and its signature or token is what authenticates the request.
 */
export const forwardMailEventWebhook = async (
  request: Request,
  provider: string
): Promise<NextResponse> => {
  if (!providerIdSchema.safeParse(provider).success) {
    return notFound();
  }

  const payload = await readBoundedBody(request, MAX_MAIL_EVENT_PAYLOAD_BYTES);

  if (!payload) {
    return refusal(413, "webhook payload too large");
  }

  try {
    await apiClient.mailEventWebhook.processPlatformMailEventWebhook({
      headers: Object.fromEntries(request.headers),
      payload,
      provider,
    });
  } catch (error) {
    if (isRpcError(error, Code.NotFound)) {
      return notFound();
    }

    if (isRpcError(error, Code.Unauthenticated)) {
      return refusal(401, "invalid webhook credentials", {
        "WWW-Authenticate": MAIL_EVENT_AUTH_CHALLENGE,
      });
    }

    if (isRpcError(error, Code.InvalidArgument)) {
      return refusal(400, "invalid webhook");
    }

    rethrowUnclassifiedRpcError(error);

    return refusal(503, "webhook processing is unavailable", {
      "Retry-After": "30",
    });
  }

  return new NextResponse(null, { status: 200 });
};
