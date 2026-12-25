import { readBoundedBody } from "@publira/utils/bounded-body";
import { NextResponse } from "next/server";

import { apiClient } from "#lib/api-client";
import { answerWebhook, parseWebhookPath } from "#lib/webhook";

/**
 * The largest body forwarded. The API server reads 1 MiB of a request, and what
 * this leaves of it holds the request's headers. SendGrid, whose batches are
 * the largest, posts one once it reaches 768 KB.
 */
export const MAX_MAIL_EVENT_PAYLOAD_BYTES = 960 * 1024;

/**
 * The challenge a request the API server refuses as unauthenticated is
 * answered with. SNS, which delivers Amazon SES's notifications, sends the
 * basic auth credentials in its subscription's URL only once a response
 * challenges it for them.
 */
export const MAIL_EVENT_AUTH_CHALLENGE = 'Basic realm="mail events"';

/**
 * Forward a mail provider's bounce and complaint reports to the API server
 * without inspecting them: the exact bytes and every header go through, and
 * the API server verifies the request with the credentials the provider
 * declares.
 *
 * A body past {@link MAX_MAIL_EVENT_PAYLOAD_BYTES} is acknowledged and dropped:
 * the provider would deliver a refused one again, and it would be refused every
 * time.
 *
 * The same-origin check does not apply. A provider sends no browser session
 * cookie; the token or the signature is what authenticates the request.
 */
export const forwardMailEventWebhook = async (
  request: Request,
  { provider, tenantId }: { provider: string; tenantId: string }
): Promise<NextResponse> => {
  const path = parseWebhookPath("mail-events", { provider, tenantId });

  if (path instanceof NextResponse) {
    return path;
  }

  const payload = await readBoundedBody(request, MAX_MAIL_EVENT_PAYLOAD_BYTES);

  if (!payload) {
    console.warn(
      "[web-storefront] mail event webhook body exceeds the payload limit and was dropped",
      { provider: path.provider, tenantId: path.tenantId }
    );

    return new NextResponse(null, { status: 200 });
  }

  const response = await answerWebhook("mail-events", () =>
    apiClient.notification.processMailEventWebhook({
      payload,
      headers: Object.fromEntries(request.headers),
      provider: path.provider,
      tenant: { tenantId: path.tenantId },
    })
  );

  if (response.status === 401) {
    response.headers.set("WWW-Authenticate", MAIL_EVENT_AUTH_CHALLENGE);
  }

  return response;
};
