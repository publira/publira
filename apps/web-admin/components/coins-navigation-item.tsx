import { WalletIcon } from "@publira/icons";
import * as ConsoleSidebar from "@publira/layouts/admin/console-sidebar";
import { Suspense } from "react";

import { getCoinSettings } from "#lib/coins";
import { getLocale } from "#lib/locale";
import { getTenantId } from "#lib/tenant-id";

import { Message } from "./message";

/**
 * The entry for the coin settings, shown only while the platform lets tenants
 * issue coins: until it does, nothing on that screen could take effect.
 */
export const CoinsNavigationItem = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);
  let allowed = false;

  try {
    const result = await getCoinSettings(tenantId, locale);
    allowed = result.ok && result.platformAllowsCoins;
  } catch {
    // Navigation chrome: a failed read leaves the entry out rather than the
    // sidebar, and the screen itself reports the failure when it is opened.
  }

  return allowed ? (
    <Suspense
      fallback={<ConsoleSidebar.NavigationItemSkeleton className="w-12" />}
    >
      <ConsoleSidebar.NavigationItem href="/coins">
        <ConsoleSidebar.NavigationItemIcon>
          <WalletIcon className="size-4" />
        </ConsoleSidebar.NavigationItemIcon>
        <ConsoleSidebar.NavigationItemHeading>
          <ConsoleSidebar.NavigationItemLabel>
            <Message message="admin.nav.coins_label" />
          </ConsoleSidebar.NavigationItemLabel>
        </ConsoleSidebar.NavigationItemHeading>
      </ConsoleSidebar.NavigationItem>
    </Suspense>
  ) : null;
};
