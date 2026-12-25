import {
  isMissingResourceRpcError,
  isTenantSuspendedRpcError,
} from "@publira/api-client/errors";
import type { PublicApiClient } from "@publira/api-client/public/client";
import { parseLocale } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import { readTagRevalidatedAt } from "@publira/next-cache-handlers/tags";
import { createRevalidatedCache } from "@publira/utils/revalidated-cache";

import { toSupportedLocales } from "./supported-locales";

/**
 * What the Host resolves to.
 *
 * `defaultLocale` and `supportedLocales` ride along because
 * `GetTenantByDomain` returns them: the proxy decides which locale a URL is
 * served in, and which prefixes it serves at all, from the tenant's settings
 * rather than from constants of this app. Carrying them here keeps that to the
 * one round trip the domain lookup already makes.
 */
export interface ResolvedTenant {
  defaultLocale: Locale;
  /** In registry order, and always holding `defaultLocale`. */
  supportedLocales: readonly Locale[];
  tenantId: string;
}

/**
 * What the Host resolves to while its tenant is suspended.
 *
 * It is never cached, unlike the answer for an unknown host: the API refuses
 * the lookup for as long as the tenant is suspended and answers it again the
 * moment it is resumed, and a cached refusal would keep the site down past
 * that moment.
 */
export const SUSPENDED_TENANT = "suspended";

const toResolvedTenant = (
  defaultLocale: string,
  supportedLocales: readonly string[],
  tenantId: string
): ResolvedTenant => {
  const locale = parseLocale(defaultLocale);

  if (locale === undefined) {
    throw new Error(
      `tenant default locale is not supported: ${defaultLocale} (${tenantId})`
    );
  }

  return {
    defaultLocale: locale,
    supportedLocales: toSupportedLocales(supportedLocales, locale),
    tenantId,
  };
};

/** The one call the resolver makes to the public API. */
interface TenantLookupClient {
  domain: Pick<PublicApiClient["domain"], "getTenantByDomain">;
}

/**
 * The tenant's site settings, read here for the proxy and in `lib/tenant.ts`
 * for the pages. It is exported from this side so that the proxy does not
 * import the cached reads.
 */
export const tenantSiteCacheTag = (tenantId: string): string =>
  `tenant:${tenantId.trim()}:site`;

/**
 * The tenant each set of Host candidates resolves to, held per instance for
 * the proxy, where no `"use cache"` runs.
 *
 * The locales ride on the answer, so a held tenant is read again once its
 * `tenant:<id>:site` tag — which the admin API revalidates when the languages
 * are saved — is revalidated after the lookup started: the proxy then agrees
 * with the switcher about which prefixes the site serves. The tag's time is
 * read back from the shared Redis on every call; when Redis cannot be read,
 * `ttl` bounds how stale the answer gets. An unknown host has no tag and
 * waits out `ttl`.
 */
export const createTenantResolver = (
  publicApiClient: TenantLookupClient,
  options?: {
    max?: number;
    now?: () => number;
    readRevalidatedAt?: (tag: string) => Promise<number | undefined>;
    ttl?: number;
  }
) => {
  const cache = createRevalidatedCache<
    ResolvedTenant | null,
    ResolvedTenant | typeof SUSPENDED_TENANT
  >({
    max: options?.max ?? 500,
    now: options?.now,
    readRevalidatedAt: options?.readRevalidatedAt ?? readTagRevalidatedAt,
    tagOf: (_key, tenant) =>
      tenant ? tenantSiteCacheTag(tenant.tenantId) : undefined,
    ttl: options?.ttl ?? 300_000,
  });

  const readTenant = async (
    domainCandidates: readonly string[]
  ): Promise<ResolvedTenant | null> => {
    try {
      const response = await publicApiClient.domain.getTenantByDomain({
        domains: [...domainCandidates],
      });

      const tenantId = response.tenantId?.trim() || null;

      // The API documents `default_locale` as never empty, and falls back to
      // the platform setting itself, so a value that fails to parse is one this
      // build does not serve. The proxy serves a path without a locale prefix
      // in this locale, and there is no second choice worth serving it in.
      return tenantId
        ? toResolvedTenant(
            response.defaultLocale,
            response.supportedLocales ?? [],
            tenantId
          )
        : null;
    } catch (error) {
      // Only an unknown domain is held as "no tenant"; a transient failure
      // must not pin every request on this host to 404 for the whole TTL.
      if (isMissingResourceRpcError(error)) {
        return null;
      }

      throw error;
    }
  };

  return async function resolveTenant(
    domainCandidates: readonly string[]
  ): Promise<ResolvedTenant | typeof SUSPENDED_TENANT | null> {
    if (domainCandidates.length === 0) {
      return null;
    }

    return await cache.get(domainCandidates.join("\0"), {
      onFailure: (error, held) => {
        if (isTenantSuspendedRpcError(error)) {
          return SUSPENDED_TENANT;
        }

        // A held tenant whose tag moved keeps serving what was read rather than
        // taking the host down until the API answers again.
        if (held) {
          return held;
        }

        throw error;
      },
      read: () => readTenant(domainCandidates),
    });
  };
};
