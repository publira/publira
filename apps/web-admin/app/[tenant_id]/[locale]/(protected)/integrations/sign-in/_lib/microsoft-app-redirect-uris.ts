import type { TenantMobileAppAssociation } from "#lib/tenant-mobile-app-association";

/** Absent on a platform App links names no app for. */
export interface MicrosoftAppRedirectUris {
  android?: string;
  ios?: string;
}

/**
 * The addresses Microsoft returns the tenant's apps to, each registered on the
 * app registration in Microsoft Entra.
 *
 * This repeats `microsoftRedirectUri` in
 * `mobile/lib/auth/provider_sign_in.dart`, which is not reachable from here,
 * so a change to it changes this as well. The app sends the identifier in
 * lower case, whichever way App links has it.
 */
export const microsoftAppRedirectUris = ({
  android,
  ios,
}: TenantMobileAppAssociation): MicrosoftAppRedirectUris => ({
  android: android?.applicationId
    ? `msauth://${android.applicationId.toLowerCase()}/auth`
    : undefined,
  ios: ios?.bundleIdentifier
    ? `msauth.${ios.bundleIdentifier.toLowerCase()}://auth`
    : undefined,
});
