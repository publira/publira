import { rethrowUnclassifiedRpcError } from "@publira/api-client/errors";
import {
  GoogleTagConsentMode,
  GoogleTagServingMode,
} from "@publira/api-client/public/types";
import type { TenantGoogleTag } from "@publira/api-client/public/types";
import { readTagRevalidatedAt } from "@publira/next-cache-handlers/tags";
import { createRevalidatedCache } from "@publira/utils/revalidated-cache";

/**
 * A gateway path as `publira server` generates it (`NewGatewayPath` in
 * `server/internal/googletag`): an underscore and 16 characters of lowercase
 * base32. Only a first segment of this shape is looked up, so no other path of
 * the site waits on the tenant's Google tag settings, and none of the
 * `/_next/…` paths the proxy sees can be taken for one.
 */
const GATEWAY_PATH_SEGMENT = /^\/(?<path>_[a-z2-7]{16})(?:\/|$)/u;

/** The first segment of `pathname` when it has the shape of a gateway path. */
export const gatewayPathSegmentOf = (pathname: string): string | null =>
  GATEWAY_PATH_SEGMENT.exec(pathname)?.groups?.path ?? null;

/** Where the gateway forwards to. */
export type GoogleTagGatewayUpstream =
  /** Google's gateway for the tag, `https://<tagId>.fps.goog`. */
  | { mode: "google"; tagId: string }
  /** The tenant's server container, an `https` origin the tenant typed. */
  | { mode: "server_container"; origin: string };

/** The gateway a tenant in `GATEWAY` mode has Publira run on its site. */
export interface GoogleTagGateway {
  /** The first path segment it answers on, without slashes. */
  path: string;
  upstream: GoogleTagGatewayUpstream;
}

type RawTenantGoogleTag = Pick<
  TenantGoogleTag,
  | "ga4MeasurementId"
  | "gatewayPath"
  | "gtmContainerId"
  | "serverContainerUrl"
  | "servingMode"
> &
  Partial<Pick<TenantGoogleTag, "consentMode">>;

/**
 * The gateway the settings describe, or `null` for a tenant that is not in
 * `GATEWAY` mode or names no tag.
 *
 * Google's gateway is addressed by one tag, and the Tag Manager container is
 * the one that covers every tag it fires, so it is preferred to the GA4
 * measurement ID. A tenant with both loads both scripts from the one path;
 * the container's gateway serves the GA4 loader as well.
 */
export const toGoogleTagGateway = (
  tag: RawTenantGoogleTag | undefined
): GoogleTagGateway | null => {
  if (tag?.servingMode !== GoogleTagServingMode.GATEWAY) {
    return null;
  }

  const path = tag.gatewayPath?.trim() ?? "";

  const tagId =
    tag.gtmContainerId?.trim() || tag.ga4MeasurementId?.trim() || "";

  if (gatewayPathSegmentOf(`/${path}`) !== path || !tagId) {
    return null;
  }

  const serverContainerUrl = tag.serverContainerUrl?.trim() ?? "";

  if (!serverContainerUrl) {
    return { path, upstream: { mode: "google", tagId } };
  }

  let origin: URL;

  try {
    origin = new URL(serverContainerUrl);
  } catch {
    return null;
  }

  return origin.protocol === "https:"
    ? { path, upstream: { mode: "server_container", origin: origin.origin } }
    : null;
};

interface GoogleTagRouting {
  enforceScriptCsp: boolean;
  gateway: GoogleTagGateway | null;
  serverContainerOrigin: string | undefined;
}

/** The one call the resolver makes to the public API, and what it reads back. */
interface AnalyticsSettingsClient {
  tenant: {
    getTenantAnalyticsSettings: (request: {
      tenant: { tenantId: string };
    }) => Promise<{
      enforceScriptCsp?: boolean;
      googleTag?: RawTenantGoogleTag;
    }>;
  };
}

const readServerContainerOrigin = (
  tag: RawTenantGoogleTag | undefined
): string | undefined => {
  if (
    tag?.servingMode !== GoogleTagServingMode.SERVER_CONTAINER ||
    tag.consentMode === GoogleTagConsentMode.EXTERNAL ||
    !tag.ga4MeasurementId?.trim()
  ) {
    return undefined;
  }

  const url = URL.parse(tag.serverContainerUrl?.trim() ?? "");

  // URL accepts characters such as * and ; in hosts that have a meaning
  // of their own in a CSP header.
  return url &&
    url.href === `${url.origin}/` &&
    /^https:\/\/[a-z0-9.-]+(?::[0-9]+)?$/u.test(url.origin)
    ? url.origin
    : undefined;
};

/**
 * The Google tag the tenant's pages load and the search engine verification
 * codes they carry, both answered by one public read. The console's save of
 * either drops it, so a changed ID, serving mode, or code reaches the next page
 * a reader opens.
 *
 * It is exported here rather than from `lib/google-tag.ts` so that the proxy
 * does not import the cached reads.
 */
export const tenantAnalyticsSettingsCacheTag = (tenantId: string): string =>
  `tenant:${tenantId.trim()}:analytics-settings`;

/**
 * A tenant's Google tag routing settings, held per instance for the proxy, where no
 * `"use cache"` runs. The console's save revalidates
 * `tenantAnalyticsSettingsCacheTag`, which is read back from the shared Redis
 * on every call, so a regenerated path stops answering on the next request;
 * when Redis cannot be read, `ttl` bounds how stale the answer gets.
 */
export const createGoogleTagRoutingResolver = (
  publicApiClient: AnalyticsSettingsClient,
  options?: {
    max?: number;
    now?: () => number;
    readRevalidatedAt?: (tag: string) => Promise<number | undefined>;
    ttl?: number;
  }
) => {
  const cache = createRevalidatedCache<GoogleTagRouting, GoogleTagRouting>({
    max: options?.max ?? 500,
    now: options?.now,
    readRevalidatedAt: options?.readRevalidatedAt ?? readTagRevalidatedAt,
    tagOf: tenantAnalyticsSettingsCacheTag,
    ttl: options?.ttl ?? 60_000,
  });

  const resolveRouting = (tenantId: string): Promise<GoogleTagRouting> =>
    cache.get(tenantId, {
      onFailure: (error, held) => {
        // A failure the client cannot classify is reported rather than taken
        // for a tenant with no gateway, which would send its path to the 404.
        rethrowUnclassifiedRpcError(error);

        // Keep the gateway reachable during a transient failure. Only current
        // settings may loosen or extend the document's script policy.
        return {
          enforceScriptCsp: true,
          gateway: held?.gateway ?? null,
          serverContainerOrigin: undefined,
        };
      },
      read: async () => {
        const { enforceScriptCsp, googleTag } =
          await publicApiClient.tenant.getTenantAnalyticsSettings({
            tenant: { tenantId },
          });

        return {
          enforceScriptCsp: enforceScriptCsp ?? false,
          gateway: toGoogleTagGateway(googleTag),
          serverContainerOrigin: readServerContainerOrigin(googleTag),
        };
      },
    });

  return {
    resolveGateway: async (tenantId: string) => {
      const { gateway } = await resolveRouting(tenantId);

      return gateway;
    },
    resolveScriptPolicy: async (tenantId: string) => {
      const { enforceScriptCsp, serverContainerOrigin } =
        await resolveRouting(tenantId);

      return { enforceScriptCsp, serverContainerOrigin };
    },
  };
};
