import * as ConsolePage from "@publira/layouts/admin/console-page";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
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
import { redirectToLoginIfSessionRejected } from "#lib/auth-session";
import { getConsoleOrigin } from "#lib/console-origin";
import { getMessages } from "#lib/get-messages";
import { signInCallbackPath } from "#lib/sign-in-provider";
import { getPlatformSignInSettings } from "#lib/sign-in-settings";

import { PasswordSignInSection } from "./_components/password-sign-in-section";
import { ProviderMfaSection } from "./_components/provider-mfa-section";
import {
  GoogleClientForm,
  MicrosoftClientForm,
} from "./_components/sign-in-client-forms";
import {
  CallbackUrl,
  RemoveClient,
  SignInClientSection,
} from "./_components/sign-in-client-section";
import { SuperAdminFieldset } from "./_components/super-admin-fieldset";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("platform.sign_in.title") };
};

const SectionsSkeleton = () => (
  <ConsoleSection.Root>
    <SkeletonLine className="h-5 w-24" />
    <Skeleton className="h-9 w-full" />
    <Skeleton className="h-9 w-full" />
    <Skeleton className="h-9 w-40 justify-self-end" />
  </ConsoleSection.Root>
);

const SignInSettings = async () => {
  const [result, origin] = await Promise.all([
    getPlatformSignInSettings(),
    getConsoleOrigin(),
  ]);

  await redirectToLoginIfSessionRejected(result);

  if (!result.ok) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="platform.settings.section_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>{result.message}</SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  const { settings } = result;

  return (
    <SuperAdminFieldset>
      <SignInClientSection
        provider="google"
        registered={settings.googleClientId !== ""}
      >
        <CallbackUrl value={`${origin}${signInCallbackPath("google")}`}>
          <Message message="platform.sign_in.google.callback_url_description" />
        </CallbackUrl>
        <GoogleClientForm settings={settings} />
        {settings.googleClientId ? (
          <RemoveClient
            passwordSignInDisabled={settings.passwordSignInDisabled}
            provider="google"
            revision={settings.revision}
          />
        ) : null}
      </SignInClientSection>
      <SignInClientSection
        provider="microsoft"
        registered={settings.microsoftClientId !== ""}
      >
        <CallbackUrl value={`${origin}${signInCallbackPath("microsoft")}`}>
          <Message message="platform.sign_in.microsoft.callback_url_description" />
        </CallbackUrl>
        <MicrosoftClientForm settings={settings} />
        {settings.microsoftClientId ? (
          <RemoveClient
            passwordSignInDisabled={settings.passwordSignInDisabled}
            provider="microsoft"
            revision={settings.revision}
          />
        ) : null}
      </SignInClientSection>
      <ProviderMfaSection settings={settings} />
      <PasswordSignInSection settings={settings} />
    </SuperAdminFieldset>
  );
};

const PlatformSignInSettingsPage = () => (
  <ConsolePage.Root>
    <ConsolePage.Header>
      <ConsolePage.Heading>
        <ConsolePage.TitleRow>
          <ConsolePage.Title>
            <Suspense fallback={<SkeletonLine className="h-8 w-56" />}>
              <Message message="platform.sign_in.title" />
            </Suspense>
          </ConsolePage.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/operations/platform-console#signing-in-with-google-or-microsoft">
              <Message message="platform.sign_in.title" />
            </ConsoleHelpLink>
          </Suspense>
        </ConsolePage.TitleRow>
        <ConsolePage.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="platform.sign_in.description" />
          </Suspense>
        </ConsolePage.Description>
      </ConsolePage.Heading>
    </ConsolePage.Header>
    <ConsolePage.Content>
      <SectionErrorBoundary
        title={
          <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
            <Message message="platform.settings.section_error" />
          </Suspense>
        }
      >
        <Suspense fallback={<SectionsSkeleton />}>
          <div className="grid gap-6">
            <SignInSettings />
          </div>
        </Suspense>
      </SectionErrorBoundary>
    </ConsolePage.Content>
  </ConsolePage.Root>
);

export default PlatformSignInSettingsPage;
