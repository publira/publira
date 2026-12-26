import { isMissingResourceRpcError } from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import { cachedReadFailure } from "@publira/utils/cached-read";
import type { CachedReadResult } from "@publira/utils/cached-read";
import {
  parseRouteParams,
  routeParamString,
} from "@publira/utils/route-params";
import type { RouteParams } from "@publira/utils/route-params";
import { cacheLife, cacheTag } from "next/cache";
import { z } from "zod";

import { apiClient } from "./api-client";
import { getTenantSiteInfo } from "./tenant";
import { isTenantIdFormat } from "./tenant-id-format";

export interface AndroidAppAssociation {
  applicationId: string;
  sha256CertFingerprints: string[];
}

export interface IosAppAssociation {
  bundleIdentifier: string;
  teamId: string;
}

/** A platform is absent where the tenant has no app on it. */
export interface TenantMobileAppAssociation {
  android?: AndroidAppAssociation;
  ios?: IosAppAssociation;
}

/**
 * The apps the tenant's links open in, read by `/.well-known/assetlinks.json`
 * and `/.well-known/apple-app-site-association` alone.
 */
export const tenantMobileAppAssociationCacheTag = (tenantId: string): string =>
  `tenant:${tenantId.trim()}:mobile-app-association`;

/**
 * The apps the tenant's links open in. A tenant the API does not know has no
 * app on either platform; `ok: false` means the API could not be asked, which
 * the association documents must not publish as "no app".
 */
export const getTenantMobileAppAssociation = async (
  tenantId: string
): Promise<CachedReadResult<TenantMobileAppAssociation>> => {
  "use cache";
  cacheLife({ stale: 30 });

  const normalizedTenantId = tenantId.trim();
  cacheTag(tenantMobileAppAssociationCacheTag(normalizedTenantId));

  try {
    const response = await apiClient.tenant.getTenantMobileAppAssociation({
      tenant: { tenantId: normalizedTenantId },
    });

    return {
      ok: true,
      value: {
        android: response.android && {
          applicationId: response.android.applicationId,
          sha256CertFingerprints: response.android.sha256CertFingerprints,
        },
        ios: response.ios && {
          bundleIdentifier: response.ios.bundleIdentifier,
          teamId: response.ios.teamId,
        },
      },
    };
  } catch (error) {
    if (isMissingResourceRpcError(error)) {
      return { ok: true, value: {} };
    }

    console.warn(
      "[web-storefront] getTenantMobileAppAssociation failed",
      error
    );

    return cachedReadFailure("The mobile app association is unavailable.");
  }
};

/**
 * The Digital Asset Links statement that lets the app verify its App Links
 * and share the site's passkeys: Credential Manager offers a passkey bound to
 * the site in the app only where the site grants it `get_login_creds`.
 */
export const toAssetLinks = (android: AndroidAppAssociation) => [
  {
    relation: [
      "delegate_permission/common.handle_all_urls",
      "delegate_permission/common.get_login_creds",
    ],
    target: {
      namespace: "android_app",
      package_name: android.applicationId,
      sha256_cert_fingerprints: android.sha256CertFingerprints,
    },
  },
];

/**
 * The paths the app opens, the same ones its Android manifest claims as App
 * Links, which `mobile-app-association.test.ts` holds this list to. `*` in an
 * AASA component matches across segments, as `pathPrefix` does there.
 */
const APP_LINK_PATHS = [
  "/series/*",
  "/checkout/return",
  "/verify",
  "/reset-password",
  "/confirm-password",
  "/confirm-email",
  "/announcements",
] as const;

/**
 * Every claimed path, bare and under the prefix of each locale the tenant
 * offers. The tenant's default is the unprefixed one, and a prefix the tenant
 * does not offer redirects to the unprefixed path, which is claimed already.
 */
const appLinkComponents = (supportedLocales: readonly Locale[]) =>
  ["", ...supportedLocales.map((locale) => `/${locale}`)].flatMap((prefix) =>
    APP_LINK_PATHS.map((path) => ({ "/": `${prefix}${path}` }))
  );

/**
 * The apple-app-site-association document that lets the app open Universal
 * Links and share the site's passkeys: iOS offers a passkey bound to the site
 * in the app only where the site lists it under `webcredentials`.
 */
export const toAppleAppSiteAssociation = (
  ios: IosAppAssociation,
  supportedLocales: readonly Locale[]
) => {
  const appID = `${ios.teamId}.${ios.bundleIdentifier}`;

  return {
    applinks: {
      details: [
        {
          appIDs: [appID],
          components: appLinkComponents(supportedLocales),
        },
      ],
    },
    webcredentials: { apps: [appID] },
  };
};

/** Short, like `/theme.css`; a save in the console revalidates the read behind it. */
const CACHE_CONTROL =
  "public, max-age=30, s-maxage=30, stale-while-revalidate=60";

/**
 * The rewritten `[tenant_id]` segment. A value that is not a tenant UUID
 * means the request bypassed `proxy.ts`, so there is no tenant to ask about.
 */
const associationRouteParamsSchema = z.object({
  tenant_id: routeParamString().refine(isTenantIdFormat),
});

/**
 * Answer an association document for the tenant `proxy.ts` rewrote the
 * request onto. `readDocument` answers `undefined` where the tenant has no app
 * on the platform, which is a 404 rather than a document naming some other app.
 * An API that could not be asked is a 503, so a verifier retries instead of
 * recording that the site claims no app.
 */
const respondWithDocument = async (
  params: RouteParams,
  readDocument: (tenantId: string) => Promise<CachedReadResult<unknown>>
): Promise<Response> => {
  const parsed = parseRouteParams(associationRouteParamsSchema, params);

  if (!parsed) {
    return new Response("Not Found", { status: 404 });
  }

  const document = await readDocument(parsed.tenant_id);

  if (!document.ok) {
    return new Response("Service Unavailable", {
      headers: { "Cache-Control": "no-store", "Retry-After": "30" },
      status: 503,
    });
  }

  if (document.value === undefined) {
    return new Response("Not Found", {
      headers: { "Cache-Control": CACHE_CONTROL },
      status: 404,
    });
  }

  return Response.json(document.value, {
    headers: { "Cache-Control": CACHE_CONTROL },
  });
};

/**
 * `/.well-known/assetlinks.json`. It names the app and nothing about the site,
 * so it reads the association alone: Android's domain verification does not
 * wait on any other tenant setting.
 */
export const respondWithAssetLinks = (params: RouteParams): Promise<Response> =>
  respondWithDocument(params, async (tenantId) => {
    const association = await getTenantMobileAppAssociation(tenantId);

    if (!association.ok) {
      return association;
    }

    const { android } = association.value;

    return { ok: true, value: android ? toAssetLinks(android) : undefined };
  });

/**
 * `/.well-known/apple-app-site-association`, whose paths are claimed under the
 * prefix of each locale the tenant offers, so it also reads those locales.
 */
export const respondWithAppleAppSiteAssociation = (
  params: RouteParams
): Promise<Response> =>
  respondWithDocument(params, async (tenantId) => {
    const [association, tenant] = await Promise.all([
      getTenantMobileAppAssociation(tenantId),
      getTenantSiteInfo(tenantId),
    ]);

    if (!association.ok) {
      return association;
    }

    const { ios } = association.value;

    if (!ios) {
      return { ok: true, value: undefined };
    }

    if (!tenant) {
      return { message: "The tenant's locales are unavailable.", ok: false };
    }

    return {
      ok: true,
      value: toAppleAppSiteAssociation(ios, tenant.supportedLocales),
    };
  });
