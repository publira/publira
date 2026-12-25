import { ConnectError } from "@publira/api-client/errors";
import { readBoundedBody } from "@publira/utils/bounded-body";
import { toFormDataInput } from "@publira/utils/form-data";
import { NextResponse } from "next/server";
import { z } from "zod";

import { tenantIdSchema } from "#lib/auth-input";
import {
  unsubscribeNotificationEmail,
  unsubscribeTokenSearchParamSchema,
} from "#lib/email-unsubscribe";

/**
 * The page a reader who opens the link confirms on. It sits under
 * `/settings`, whose first segment no published page may take, and the proxy
 * opens it without a session.
 */
const CONFIRMATION_PATH = "/settings/notifications/unsubscribe";

/**
 * An RFC 8058 body is the one field, and its multipart framing a few hundred
 * bytes more; anything past this is not a one-click request.
 */
const ONE_CLICK_BODY_MAX_BYTES = 4096;

const oneClickBodySchema = z.object({
  "List-Unsubscribe": z.literal("One-Click"),
});

const invalidRequest = () =>
  NextResponse.json({ error: "invalid unsubscribe request" }, { status: 400 });

const invalidLink = () =>
  NextResponse.json({ error: "invalid unsubscribe link" }, { status: 400 });

const tokenOf = (request: Request): string =>
  unsubscribeTokenSearchParamSchema.parse(
    new URL(request.url).searchParams.get("token") ?? undefined
  );

/**
 * Whether the body is the `List-Unsubscribe=One-Click` RFC 8058 has a mail
 * client send, in either of the two encodings it allows. `null` for a body
 * past the bound.
 */
const isOneClickBody = async (request: Request): Promise<boolean | null> => {
  const contentType = request.headers.get("content-type") ?? "";
  const body = await readBoundedBody(request, ONE_CLICK_BODY_MAX_BYTES);

  if (!body) {
    return null;
  }

  let formData: FormData;

  try {
    formData = await new Response(body, {
      headers: { "content-type": contentType },
    }).formData();
  } catch {
    return false;
  }

  return oneClickBodySchema.safeParse(
    toFormDataInput(formData, { "List-Unsubscribe": "value" })
  ).success;
};

/**
 * Opening the link changes nothing, because mail scanners and link previews
 * follow links too: the reader is sent to the page that turns the mail off
 * once they confirm there.
 *
 * The `Location` is relative and unprefixed, so the reader stays on the host
 * they asked and the proxy settles the locale.
 */
export const GET = (request: Request) => {
  const token = tokenOf(request);
  const query = token ? `?${new URLSearchParams({ token }).toString()}` : "";

  return new Response(null, {
    headers: { Location: `${CONFIRMATION_PATH}${query}` },
    status: 302,
  });
};

/**
 * The one-click unsubscribe a mail client posts for the reader (RFC 8058).
 *
 * The request comes from the mail provider's servers, so there is no session,
 * no cookie, and no same-origin check to hold it to: the token alone names
 * the reader, and the tenant comes from the segment the proxy rewrote onto
 * this request rather than from anything the sender chose. A refusal is a
 * status the provider can act on and nothing a reader would follow.
 */
export const POST = async (
  request: Request,
  { params }: RouteContext<"/[tenant_id]/api/v1/unsubscribe">
) => {
  const { tenant_id } = await params;
  const tenantId = tenantIdSchema.safeParse(tenant_id);

  if (!tenantId.success) {
    return NextResponse.json({ error: "invalid tenant path" }, { status: 400 });
  }

  const token = tokenOf(request);

  if (!token) {
    return invalidLink();
  }

  const oneClick = await isOneClickBody(request);

  if (oneClick === null) {
    return NextResponse.json(
      { error: "unsubscribe request too large" },
      { status: 413 }
    );
  }

  if (!oneClick) {
    return invalidRequest();
  }

  const result = await unsubscribeNotificationEmail(tenantId.data, token);

  if (result.ok) {
    return new NextResponse(null, { status: 200 });
  }

  switch (result.reason) {
    case "invalid_link": {
      return invalidLink();
    }

    case "account_gone": {
      return NextResponse.json(
        { error: "the account no longer exists" },
        { status: 404 }
      );
    }

    case "rate_limited": {
      const retryAfter =
        result.cause instanceof ConnectError
          ? result.cause.metadata.get("retry-after")
          : null;

      return NextResponse.json(
        { error: "too many unsubscribe requests" },
        {
          headers: retryAfter ? { "Retry-After": retryAfter } : undefined,
          status: 429,
        }
      );
    }

    default: {
      return NextResponse.json(
        { error: "unsubscribe is unavailable" },
        { headers: { "Retry-After": "30" }, status: 503 }
      );
    }
  }
};
