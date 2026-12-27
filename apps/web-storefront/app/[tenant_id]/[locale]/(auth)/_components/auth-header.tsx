import * as AuthScreen from "@publira/layouts/auth-screen";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import type { ReactNode } from "react";
import { Suspense } from "react";

import { getLocale } from "#lib/locale";
import { getTenantSiteCopy, getTenantSiteLabel } from "#lib/tenant";
import { getTenantId } from "#lib/tenant-id";

/** The tenant's own name and tagline, which only the site read can supply. */
const TenantBrand = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const [{ siteTagline }, siteLabel] = await Promise.all([
    getTenantSiteCopy(tenantId, locale),
    getTenantSiteLabel(tenantId, locale),
  ]);

  return (
    <>
      <AuthScreen.BrandName>{siteLabel}</AuthScreen.BrandName>
      {siteTagline ? (
        <AuthScreen.Tagline>{siteTagline}</AuthScreen.Tagline>
      ) : null}
    </>
  );
};

/**
 * The header of every screen under `(auth)`: the tenant's brand, then the
 * screen's own name as the page's `<h1>`.
 *
 * `children` is that name, the message the screen's `<title>` is made of, so
 * the heading and the tab say the same thing.
 */
export const AuthHeader = ({ children }: { children: ReactNode }) => (
  <AuthScreen.Header>
    <AuthScreen.Brand>
      <Suspense fallback={<SkeletonLine className="h-6 w-40" />}>
        <TenantBrand />
      </Suspense>
    </AuthScreen.Brand>
    <AuthScreen.Title>
      <Suspense fallback={<SkeletonLine className="h-8 w-48" />}>
        {children}
      </Suspense>
    </AuthScreen.Title>
  </AuthScreen.Header>
);
