import { NextResponse } from "next/server";

import { forwardInboundEmailWebhook } from "#lib/inbound-email-webhook";
import { resolveWebhookTenantId } from "#lib/webhook";

/** The endpoint an inbound email provider posts a reader's reply to a tenant to. */
export const POST = async (
  request: Request,
  { params }: RouteContext<"/api/v1/webhook/email/[provider]">
) => {
  const tenantId = await resolveWebhookTenantId(request);

  if (tenantId instanceof NextResponse) {
    return tenantId;
  }

  const { provider } = await params;

  return forwardInboundEmailWebhook(request, { provider, tenantId });
};
