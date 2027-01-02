import * as ConsolePage from "@publira/layouts/admin/console-page";
import * as SectionError from "@publira/ui-components/section-error";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import type { Metadata } from "next";
import { Suspense } from "react";

import { ConsoleHelpLink } from "#components/console-help-link";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import {
  TenantAdminRoute,
  TenantRoleRouteSkeleton,
} from "#components/tenant-role-gate";
import {
  isSignedInTenantAdmin,
  redirectToLoginIfSessionRejected,
} from "#lib/auth-session";
import { getConsoleOrigin } from "#lib/console-origin";
import { getTenantEmailSender } from "#lib/email-settings";
import { getMessages } from "#lib/get-messages";
import { getLocale } from "#lib/locale";
import { consoleSignInCallbackPath } from "#lib/sign-in-provider";
import type { ConsoleSignInProvider } from "#lib/sign-in-provider";
import { getSignInClients } from "#lib/sign-in-providers";
import {
  appleAndroidCallbackUrl,
  signInCallbackUrl,
} from "#lib/storefront-url";
import { getTenantConsoleSignInSettings } from "#lib/tenant-console-sign-in-settings";
import { getTenantForSession } from "#lib/tenant-detail";
import { getTenantId } from "#lib/tenant-id";
import { getTenantMobileAppAssociation } from "#lib/tenant-mobile-app-association";
import { getTenantSignInSettings } from "#lib/tenant-sign-in-settings";

import {
  ConsoleGoogleClientForm,
  ConsoleMicrosoftClientForm,
} from "./_components/console-client-forms";
import {
  ConsoleCallbackUrl,
  ConsoleClient,
  ConsoleClientsSection,
  RemoveConsoleClient,
} from "./_components/console-client-section";
import type { ConsoleClientSource } from "./_components/console-client-section";
import { PasswordSignInSection } from "./_components/password-sign-in-section";
import { ProviderMfaSection } from "./_components/provider-mfa-section";
import { TenantSignInSettingsForm } from "./_components/tenant-sign-in-settings-form";
import { microsoftAppRedirectUris } from "./_lib/microsoft-app-redirect-uris";

export const generateMetadata = async (): Promise<Metadata> => {
  const tenantId = await getTenantId();

  const [t, isAdmin] = await Promise.all([
    getMessages(),
    isSignedInTenantAdmin(tenantId),
  ]);

  return {
    title: isAdmin
      ? t("admin.integrations.sign_in_title")
      : t("admin.not_found.title"),
  };
};

const SignInSettingsSkeleton = () => (
  <div className="grid gap-4">
    <SkeletonLine className="h-5 w-40" />
    <div className="grid gap-3 sm:max-w-3xl">
      <Skeleton className="h-64" />
      <Skeleton className="h-40" />
      <Skeleton className="h-40" />
    </div>
  </div>
);

const SignInSettingsSection = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const [result, tenantResult, associationResult, senderResult] =
    await Promise.all([
      getTenantSignInSettings(tenantId, locale),
      getTenantForSession(tenantId),
      getTenantMobileAppAssociation(),
      getTenantEmailSender(tenantId, locale),
    ]);

  await redirectToLoginIfSessionRejected(result, tenantResult, senderResult);
  const domain = tenantResult.ok ? tenantResult.tenant.domain : "";

  return (
    <TenantSignInSettingsForm
      androidApplicationId={
        associationResult.ok
          ? (associationResult.association.android?.applicationId ?? "")
          : undefined
      }
      appLinksErrorMessage={
        associationResult.ok ? undefined : associationResult.message
      }
      appRedirectUris={
        associationResult.ok
          ? microsoftAppRedirectUris(associationResult.association)
          : undefined
      }
      callbackUrls={{
        apple: signInCallbackUrl(domain, "apple"),
        appleAndroid: appleAndroidCallbackUrl(domain),
        google: signInCallbackUrl(domain, "google"),
        microsoft: signInCallbackUrl(domain, "microsoft"),
      }}
      emailSender={senderResult.ok ? senderResult.fromAddress : undefined}
      emailSenderErrorMessage={
        senderResult.ok ? undefined : senderResult.message
      }
      initialSettings={result.ok ? result.settings : undefined}
      loadErrorMessage={result.ok ? undefined : result.message}
      tenantId={tenantId}
    />
  );
};

const ConsoleSignInSkeleton = () => (
  <div className="grid gap-4">
    <SkeletonLine className="h-5 w-40" />
    <div className="grid gap-3 sm:max-w-3xl">
      <Skeleton className="h-40" />
      <Skeleton className="h-40" />
    </div>
  </div>
);

const ConsoleSignIn = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const [result, clients, origin] = await Promise.all([
    getTenantConsoleSignInSettings(tenantId, locale),
    getSignInClients(tenantId),
    getConsoleOrigin(),
  ]);

  await redirectToLoginIfSessionRejected(result);

  if (!result.ok) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="admin.integrations.sign_in_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>{result.message}</SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  const { settings } = result;

  const sourceOf = (
    provider: ConsoleSignInProvider,
    ownClientId: string
  ): ConsoleClientSource => {
    if (ownClientId) {
      return "own";
    }

    return clients.some((client) => client.provider === provider)
      ? "site"
      : "none";
  };

  return (
    <>
      <ConsoleClientsSection>
        <ConsoleClient
          provider="google"
          source={sourceOf("google", settings.googleClientId)}
        >
          <ConsoleCallbackUrl
            value={`${origin}${consoleSignInCallbackPath("google")}`}
          >
            <Message message="admin.settings.console_sign_in.google_callback_url_description" />
          </ConsoleCallbackUrl>
          <ConsoleGoogleClientForm settings={settings} tenantId={tenantId} />
          {settings.googleClientId ? (
            <RemoveConsoleClient
              passwordSignInDisabled={settings.passwordSignInDisabled}
              provider="google"
              revision={settings.revision}
              tenantId={tenantId}
            />
          ) : null}
        </ConsoleClient>
        <ConsoleClient
          provider="microsoft"
          source={sourceOf("microsoft", settings.microsoftClientId)}
        >
          <ConsoleCallbackUrl
            value={`${origin}${consoleSignInCallbackPath("microsoft")}`}
          >
            <Message message="admin.settings.console_sign_in.microsoft_callback_url_description" />
          </ConsoleCallbackUrl>
          <ConsoleMicrosoftClientForm settings={settings} tenantId={tenantId} />
          {settings.microsoftClientId ? (
            <RemoveConsoleClient
              passwordSignInDisabled={settings.passwordSignInDisabled}
              provider="microsoft"
              revision={settings.revision}
              tenantId={tenantId}
            />
          ) : null}
        </ConsoleClient>
      </ConsoleClientsSection>
      <ProviderMfaSection
        accepted={settings.providerMfaAccepted}
        hasOwnClient={Boolean(
          settings.googleClientId || settings.microsoftClientId
        )}
        revision={settings.revision}
        tenantId={tenantId}
      />
      <PasswordSignInSection
        disabled={settings.passwordSignInDisabled}
        hasClient={
          clients.length > 0 ||
          Boolean(settings.googleClientId || settings.microsoftClientId)
        }
        revision={settings.revision}
        tenantId={tenantId}
      />
    </>
  );
};

const IntegrationsSignInPage = () => (
  <ConsolePage.Root>
    <Suspense fallback={<TenantRoleRouteSkeleton />}>
      <TenantAdminRoute>
        <ConsolePage.Header>
          <ConsolePage.Heading>
            <ConsolePage.TitleRow>
              <ConsolePage.Title>
                <Suspense fallback={<SkeletonLine className="h-7 w-24" />}>
                  <Message message="admin.integrations.sign_in_title" />
                </Suspense>
              </ConsolePage.Title>
              <Suspense fallback={<SkeletonButton size="icon" />}>
                <ConsoleHelpLink href="/console/sign-in">
                  <Message message="admin.integrations.sign_in_title" />
                </ConsoleHelpLink>
              </Suspense>
            </ConsolePage.TitleRow>
            <ConsolePage.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
                <Message message="admin.integrations.sign_in_description" />
              </Suspense>
            </ConsolePage.Description>
          </ConsolePage.Heading>
        </ConsolePage.Header>
        <ConsolePage.Content>
          <SectionErrorBoundary
            title={
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="admin.integrations.sign_in_error" />
              </Suspense>
            }
          >
            <Suspense fallback={<SignInSettingsSkeleton />}>
              <SignInSettingsSection />
            </Suspense>
          </SectionErrorBoundary>
          <SectionErrorBoundary
            title={
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="admin.integrations.sign_in_error" />
              </Suspense>
            }
          >
            <Suspense fallback={<ConsoleSignInSkeleton />}>
              <ConsoleSignIn />
            </Suspense>
          </SectionErrorBoundary>
        </ConsolePage.Content>
      </TenantAdminRoute>
    </Suspense>
  </ConsolePage.Root>
);

export default IntegrationsSignInPage;
