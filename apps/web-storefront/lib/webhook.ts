import {
  Code,
  ConnectError,
  isRpcError,
  rethrowUnclassifiedRpcError,
} from "@publira/api-client/errors";
import { getTenantDomainCandidates } from "@publira/utils/request-host";
import { NextResponse } from "next/server";
import { z } from "zod";

import { apiClient } from "#lib/api-client";
import { tenantIdSchema } from "#lib/auth-input";
import { createTenantResolver, SUSPENDED_TENANT } from "#lib/tenant-resolution";
import type { ResolvedTenant } from "#lib/tenant-resolution";

const resolveTenantByDomain = createTenantResolver(apiClient);

/** The shape the API server's provider registries accept as an id. */
const providerIdSchema = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/u);

const webhookPathSchema = z.object({
  provider: providerIdSchema,
  tenantId: tenantIdSchema,
});

/**
 * The kind segment of `/api/v1/webhook/<kind>/<provider>`, which names the
 * registry the provider is looked up in.
 */
export type WebhookKind = "email" | "mail-events" | "payment";

const NOT_FOUND_MESSAGES: Record<WebhookKind, string> = {
  email: "inbound email provider not found",
  "mail-events": "mail event provider not found",
  payment: "payment provider not found",
};

const notFound = (kind: WebhookKind) =>
  NextResponse.json({ error: NOT_FOUND_MESSAGES[kind] }, { status: 404 });

export const invalidTenantPath = () =>
  NextResponse.json({ error: "invalid tenant path" }, { status: 400 });

/** The answer for a body larger than the API server would read. */
export const payloadTooLarge = () =>
  NextResponse.json({ error: "webhook payload too large" }, { status: 413 });

const unavailable = () =>
  NextResponse.json(
    { error: "webhook processing is unavailable" },
    { headers: { "Retry-After": "30" }, status: 503 }
  );

/**
 * The tenant the host of a webhook request names, or the answer for a host
 * that names none: 404 for a host no tenant has, and 503, which every sender
 * retries, while the API cannot answer the lookup or the tenant is suspended.
 * A failure no RPC code accounts for is thrown, so that it is logged as the
 * defect it is rather than answered as an outage.
 *
 * The webhooks are left out of `proxy.ts`, which resolves the tenant for every
 * other path, because Next.js copies the body of every request the proxy sees
 * before the route reads any of it; out of it, a route holds no more of a body
 * than the bound it reads it up to.
 */
export const resolveWebhookTenantId = async (
  request: Request
): Promise<string | NextResponse> => {
  let tenant: ResolvedTenant | typeof SUSPENDED_TENANT | null;

  try {
    tenant = await resolveTenantByDomain(
      getTenantDomainCandidates(request.headers)
    );
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    return unavailable();
  }

  if (!tenant) {
    return NextResponse.json({ error: "tenant not found" }, { status: 404 });
  }

  return tenant === SUSPENDED_TENANT ? unavailable() : tenant.tenantId;
};

/**
 * The provider and tenant of a webhook path, or the answer for a path that
 * cannot name one: 404 for a provider id the API server could never have
 * registered, 400 for a malformed tenant segment.
 */
export const parseWebhookPath = (
  kind: WebhookKind,
  { provider, tenantId }: { provider: string; tenantId: string }
): { provider: string; tenantId: string } | NextResponse => {
  const path = webhookPathSchema.safeParse({ provider, tenantId });

  if (path.success) {
    return path.data;
  }

  return path.error.issues.some((issue) => issue.path[0] === "provider")
    ? notFound(kind)
    : invalidTenantPath();
};

/**
 * Answer the sender of a webhook from the API server's verdict: a status it
 * will not retry for a request that can never be accepted, and one it retries
 * while the tenant or the server cannot take it yet.
 *
 * An accepted request is answered 200: a Mailgun Route retries any other
 * status but 406 for 8 hours, and every other provider takes any 2xx.
 */
export const answerWebhook = async <TResponse>(
  kind: WebhookKind,
  forward: () => Promise<TResponse>
): Promise<NextResponse> => {
  try {
    await forward();
  } catch (error) {
    if (isRpcError(error, Code.NotFound)) {
      return notFound(kind);
    }

    // A payment notification whose signature does not verify stays a 400: its
    // sender has no HTTP credentials to answer a 401's challenge with, where
    // the providers of the other kinds send basic auth once one challenges it.
    if (
      isRpcError(error, Code.InvalidArgument) ||
      (kind === "payment" && isRpcError(error, Code.Unauthenticated))
    ) {
      return NextResponse.json({ error: "invalid webhook" }, { status: 400 });
    }

    if (isRpcError(error, Code.Unauthenticated)) {
      return NextResponse.json(
        { error: "invalid webhook credentials" },
        { status: 401 }
      );
    }

    if (isRpcError(error, Code.ResourceExhausted)) {
      const retryAfter =
        error instanceof ConnectError
          ? error.metadata.get("retry-after")
          : null;

      return NextResponse.json(
        { error: "too many webhook requests" },
        {
          headers: retryAfter ? { "Retry-After": retryAfter } : undefined,
          status: 429,
        }
      );
    }

    if (
      isRpcError(error, Code.FailedPrecondition) ||
      isRpcError(error, Code.Unavailable)
    ) {
      return NextResponse.json(
        { error: "webhook processing is unavailable" },
        { status: 503 }
      );
    }

    rethrowUnclassifiedRpcError(error);

    return NextResponse.json(
      { error: "webhook processing failed" },
      { status: 500 }
    );
  }

  return new NextResponse(null, { status: 200 });
};
