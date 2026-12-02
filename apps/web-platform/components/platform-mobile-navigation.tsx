import * as ConsoleLayout from "@publira/layouts/admin/console-layout";

import { getMessages } from "#lib/get-messages";

/**
 * The drawer the console's navigation opens in below `md`, and the button that
 * opens it. The navigation itself is the sidebar's, which the drawer shows
 * through a portal rather than as a second copy.
 */
export const PlatformMobileNavigation = async () => {
  const t = await getMessages();

  return (
    <>
      <ConsoleLayout.MobileNavigation>
        <ConsoleLayout.MobileNavigationHeader>
          <ConsoleLayout.MobileNavigationTitle>
            {t("platform.shell.navigation_title")}
          </ConsoleLayout.MobileNavigationTitle>
          <ConsoleLayout.MobileNavigationCloseButton
            aria-label={t("platform.shell.navigation_close")}
          />
        </ConsoleLayout.MobileNavigationHeader>
      </ConsoleLayout.MobileNavigation>
      <ConsoleLayout.MobileNavigationOpenButton
        aria-label={t("platform.shell.navigation_open")}
      />
    </>
  );
};
