import { NextResponse } from "next/server";

import { forwardInboundEmailWebhook } from "#lib/inbound-email-webhook";
import { resolveWebhookTenantId } from "#lib/webhook";

/**
 * The endpoint a Mailgun Route forwards a reader's reply to. Mailgun posts the
 * mail as JSON, signed over the whole body, only to a URL ending in `json`.
 */
export const POST = async (request: Request) => {
  const tenantId = await resolveWebhookTenantId(request);

  if (tenantId instanceof NextResponse) {
    return tenantId;
  }

  return forwardInboundEmailWebhook(request, {
    provider: "mailgun",
    tenantId,
  });
};
