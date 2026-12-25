import { NextResponse } from "next/server";

import { forwardMailEventWebhook } from "#lib/mail-event-webhook";
import { resolveWebhookTenantId } from "#lib/webhook";

/**
 * The endpoint the provider behind a tenant's own SMTP settings reports the
 * bounces and complaints of its mail to.
 */
export const POST = async (
  request: Request,
  { params }: RouteContext<"/api/v1/webhook/mail-events/[provider]">
) => {
  const tenantId = await resolveWebhookTenantId(request);

  if (tenantId instanceof NextResponse) {
    return tenantId;
  }

  const { provider } = await params;

  return forwardMailEventWebhook(request, { provider, tenantId });
};
