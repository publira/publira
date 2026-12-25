import { readBoundedBody } from "@publira/utils/bounded-body";
import { NextResponse } from "next/server";

import { apiClient, buildClientAddressHeaders } from "#lib/api-client";
import { tenantIdSchema } from "#lib/auth-input";
import {
  answerWebhook,
  invalidTenantPath,
  parseWebhookPath,
  payloadTooLarge,
} from "#lib/webhook";

/**
 * The largest notification forwarded, which is the largest payload the API
 * server's payment and store notification RPCs read. A larger one is answered
 * 413 here instead of being carried to an RPC that would refuse it.
 */
export const MAX_PAYMENT_NOTIFICATION_BYTES = 64 * 1024;

/**
 * Forward a payment provider's notification to the API server without
 * inspecting it: the exact bytes and every header go through, and the API
 * server picks the signature header the provider declares and verifies it.
 *
 * The same-origin check does not apply. A provider sends no browser session
 * cookie; the signature is what authenticates the request. A provider that
 * signs nothing is read back on the tenant's credentials instead, so the call
 * carries the sender's address for the API server to hold it to an allowance.
 */
export const forwardPaymentWebhook = async (
  request: Request,
  { provider, tenantId }: { provider: string; tenantId: string }
): Promise<NextResponse> => {
  const path = parseWebhookPath("payment", { provider, tenantId });

  if (path instanceof NextResponse) {
    return path;
  }

  const payload = await readBoundedBody(
    request,
    MAX_PAYMENT_NOTIFICATION_BYTES
  );

  if (!payload) {
    return payloadTooLarge();
  }

  const callOptions = await buildClientAddressHeaders();

  return answerWebhook("payment", () =>
    apiClient.purchase.processPaymentWebhook(
      {
        payload,
        headers: Object.fromEntries(request.headers),
        provider: path.provider,
        tenant: { tenantId: path.tenantId },
      },
      callOptions
    )
  );
};

/**
 * Forward an App Store Server Notifications V2 request to the API server
 * without inspecting it. The App Store is not one of the web payment providers
 * the tenant chooses between, so its notifications go to an RPC of their own,
 * which verifies the signed payload against Apple's root certificate.
 */
export const forwardAppStoreNotification = async (
  request: Request,
  { tenantId }: { tenantId: string }
): Promise<NextResponse> => {
  const tenant = tenantIdSchema.safeParse(tenantId);

  if (!tenant.success) {
    return invalidTenantPath();
  }

  const payload = await readBoundedBody(
    request,
    MAX_PAYMENT_NOTIFICATION_BYTES
  );

  if (!payload) {
    return payloadTooLarge();
  }

  return answerWebhook("payment", () =>
    apiClient.purchase.processAppStoreNotification({
      payload,
      tenant: { tenantId: tenant.data },
    })
  );
};

/**
 * Forward a Google Play real-time developer notification, which Cloud Pub/Sub
 * pushes, to the API server without inspecting it. The raw body and every
 * header go through: the API server verifies the OIDC token Google signed the
 * push with, which arrives in the `Authorization` header.
 */
export const forwardGooglePlayNotification = async (
  request: Request,
  { tenantId }: { tenantId: string }
): Promise<NextResponse> => {
  const tenant = tenantIdSchema.safeParse(tenantId);

  if (!tenant.success) {
    return invalidTenantPath();
  }

  const payload = await readBoundedBody(
    request,
    MAX_PAYMENT_NOTIFICATION_BYTES
  );

  if (!payload) {
    return payloadTooLarge();
  }

  return answerWebhook("payment", () =>
    apiClient.purchase.processGooglePlayNotification({
      payload,
      headers: Object.fromEntries(request.headers),
      tenant: { tenantId: tenant.data },
    })
  );
};
