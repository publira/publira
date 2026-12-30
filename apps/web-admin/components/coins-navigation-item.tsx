import { WalletIcon } from "@publira/icons";
import * as ConsoleSidebar from "@publira/layouts/admin/console-sidebar";
import { unstable_rethrow as rethrow } from "next/navigation";
import { Suspense } from "react";

import { getCoinSettings } from "#lib/coins";

import { Message } from "./message";

/**
 * The entry for the coin settings, shown only while the platform lets tenants
 * issue coins: until it does, nothing on that screen could take effect.
 */
export const CoinsNavigationItem = async () => {
  let allowed = false;

  try {
    const result = await getCoinSettings();
    allowed = result.ok && result.platformAllowsCoins;
  } catch (error) {
    rethrow(error);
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
