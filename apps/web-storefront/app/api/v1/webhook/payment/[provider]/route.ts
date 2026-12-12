import { NextResponse } from "next/server";

import { forwardPaymentWebhook } from "#lib/payment-webhook";
import { resolveWebhookTenantId } from "#lib/webhook";

/** The endpoint every payment provider posts a tenant's notifications to. */
export const POST = async (
  request: Request,
  { params }: RouteContext<"/api/v1/webhook/payment/[provider]">
) => {
  const tenantId = await resolveWebhookTenantId(request);

  if (tenantId instanceof NextResponse) {
    return tenantId;
  }

  const { provider } = await params;

  return forwardPaymentWebhook(request, { provider, tenantId });
};
