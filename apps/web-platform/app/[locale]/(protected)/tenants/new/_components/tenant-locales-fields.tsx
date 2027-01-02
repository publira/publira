import { FormMessage } from "@publira/ui-components/form-message";

import { getPlatformSettings } from "#lib/platform-settings";

import { TenantLocalesPicker } from "./tenant-locales-picker";

/**
 * The new tenant's default language and the languages its site offers.
 *
 * The default opens on the platform's saved one. When that cannot be read, the
 * field opens with nothing chosen instead of on a guess the operator could
 * submit unnoticed, and the Server Action refuses the form until a language is
 * picked.
 */
export const TenantLocalesFields = async () => {
  const settings = await getPlatformSettings();

  if (!settings.ok) {
    return (
      <>
        <FormMessage variant="destructive">{settings.message}</FormMessage>
        <TenantLocalesPicker />
      </>
    );
  }

  return <TenantLocalesPicker initialDefaultLocale={settings.defaultLocale} />;
};
