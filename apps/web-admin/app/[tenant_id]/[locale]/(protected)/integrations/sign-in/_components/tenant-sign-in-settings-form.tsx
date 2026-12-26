import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import { StatusChip } from "@publira/ui-components/badge";
import type { BadgeTone } from "@publira/ui-components/badge";
import * as Field from "@publira/ui-components/field";
import { FormMessage } from "@publira/ui-components/form-message";
import * as Identifier from "@publira/ui-components/identifier";
import { Input } from "@publira/ui-components/input";
import * as ProviderEnabled from "@publira/ui-components/provider-enabled";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import * as Reauthentication from "#components/reauthentication";
import * as SecretKey from "#components/secret-key";
import { storeStatus } from "#lib/store-payment-settings-shared";
import type { StoreStatus } from "#lib/store-payment-settings-shared";
import type { SignInProvider } from "#lib/storefront-url";
import type {
  TenantMicrosoftSignInSettings,
  TenantSignInSettings,
} from "#lib/tenant-sign-in-settings";

import { updateTenantSignInSettingsAction } from "../_lib/actions";
import type { MicrosoftAppRedirectUris } from "../_lib/microsoft-app-redirect-uris";
import { signInOffers } from "../_lib/offers";
import type { SignInOffer, SignInSurface } from "../_lib/offers";
import { AppRedirectUriCopy } from "./app-redirect-uri-copy";
import { CallbackUrlCopy } from "./callback-url-copy";
import { EmailSenderCopy } from "./email-sender-copy";

const statusTone: Record<StoreStatus, BadgeTone> = {
  disabled: "muted",
  incomplete: "warning",
  ready: "success",
  unset: "muted",
};

const ProviderStatusLabel = ({ status }: { status: StoreStatus }) => {
  switch (status) {
    case "disabled": {
      return <Message message="admin.settings.sign_in.status.disabled" />;
    }

    case "incomplete": {
      return <Message message="admin.settings.sign_in.status.incomplete" />;
    }

    case "ready": {
      return <Message message="admin.settings.sign_in.status.ready" />;
    }

    default: {
      return <Message message="admin.settings.sign_in.status.unset" />;
    }
  }
};

const ProviderStatusDescription = ({ status }: { status: StoreStatus }) => {
  switch (status) {
    case "disabled": {
      return (
        <Message message="admin.settings.sign_in.status.disabled_description" />
      );
    }

    case "incomplete": {
      return (
        <Message message="admin.settings.sign_in.status.incomplete_description" />
      );
    }

    case "ready": {
      return (
        <Message message="admin.settings.sign_in.status.ready_description" />
      );
    }

    default: {
      return (
        <Message message="admin.settings.sign_in.status.unset_description" />
      );
    }
  }
};

const ProviderStatusLine = ({ status }: { status: StoreStatus }) => (
  <div className="flex flex-wrap items-center gap-3">
    <StatusChip status={statusTone[status]}>
      <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
        <ProviderStatusLabel status={status} />
      </Suspense>
    </StatusChip>
    <p className="text-sm text-muted-foreground">
      <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
        <ProviderStatusDescription status={status} />
      </Suspense>
    </p>
  </div>
);

const SurfaceLabel = ({ surface }: { surface: SignInSurface }) => {
  switch (surface) {
    case "android": {
      return <Message message="admin.settings.sign_in.offers.android" />;
    }

    case "ios": {
      return <Message message="admin.settings.sign_in.offers.ios" />;
    }

    default: {
      return <Message message="admin.settings.sign_in.offers.site" />;
    }
  }
};

/** What a surface still needs before it shows the Apple button. */
const AppleNotOffered = ({ surface }: { surface: SignInSurface }) => {
  switch (surface) {
    case "android": {
      return (
        <Message message="admin.settings.sign_in.apple.not_offered.android" />
      );
    }

    case "ios": {
      return <Message message="admin.settings.sign_in.apple.not_offered.ios" />;
    }

    default: {
      return (
        <Message message="admin.settings.sign_in.apple.not_offered.site" />
      );
    }
  }
};

/** What a surface still needs before it shows the Google button. */
const GoogleNotOffered = ({ surface }: { surface: SignInSurface }) => {
  switch (surface) {
    case "android": {
      return (
        <Message message="admin.settings.sign_in.google.not_offered.android" />
      );
    }

    case "ios": {
      return (
        <Message message="admin.settings.sign_in.google.not_offered.ios" />
      );
    }

    default: {
      return (
        <Message message="admin.settings.sign_in.google.not_offered.site" />
      );
    }
  }
};

/** What a surface still needs before it shows the Microsoft button. */
const MicrosoftNotOffered = ({ surface }: { surface: SignInSurface }) =>
  // A provider that is ready is on the site and in the Android app, and one
  // that is not lists no surface.
  surface === "ios" ? (
    <Message message="admin.settings.sign_in.microsoft.not_offered.ios" />
  ) : null;

const Shown = ({
  provider,
  surface,
}: {
  provider: SignInProvider;
  surface: SignInSurface;
}) =>
  // The iOS app also has to be built with the iOS client ID, which the console
  // cannot see, so that row says so instead of claiming the button.
  provider === "google" && surface === "ios" ? (
    <Message message="admin.settings.sign_in.google.shown_ios" />
  ) : (
    <Message message="admin.settings.sign_in.offers.shown" />
  );

const NotOffered = ({
  provider,
  surface,
}: {
  provider: SignInProvider;
  surface: SignInSurface;
}) => {
  switch (provider) {
    case "apple": {
      return <AppleNotOffered surface={surface} />;
    }

    case "google": {
      return <GoogleNotOffered surface={surface} />;
    }

    default: {
      return <MicrosoftNotOffered surface={surface} />;
    }
  }
};

/**
 * Where an offered provider's button appears. A provider that is offered can
 * still be missing from the site, which its state alone does not say.
 */
const ProviderOffers = ({
  appLinksErrorMessage,
  offers,
  provider,
}: {
  /**
   * Why the Android app named under App links could not be read, which leaves
   * the Android app's row without an answer.
   */
  appLinksErrorMessage?: string;
  offers: SignInOffer[];
  provider: SignInProvider;
}) => (
  <div className="grid gap-2">
    <p className="text-sm font-medium text-foreground">
      <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
        <Message message="admin.settings.sign_in.offers.title" />
      </Suspense>
    </p>
    <dl className="grid gap-2 text-sm">
      {offers.map(({ offered, surface }) => (
        <div className="grid gap-1 sm:grid-cols-[8rem_1fr]" key={surface}>
          <dt className="text-muted-foreground">
            <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
              <SurfaceLabel surface={surface} />
            </Suspense>
          </dt>
          <dd className={offered ? "text-foreground" : "text-muted-foreground"}>
            <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
              {offered ? (
                <Shown provider={provider} surface={surface} />
              ) : (
                <NotOffered provider={provider} surface={surface} />
              )}
            </Suspense>
          </dd>
        </div>
      ))}
      {appLinksErrorMessage ? (
        <div className="grid gap-1 sm:grid-cols-[8rem_1fr]">
          <dt className="text-muted-foreground">
            <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
              <SurfaceLabel surface="android" />
            </Suspense>
          </dt>
          <dd>
            <FormMessage variant="destructive">
              {appLinksErrorMessage}
            </FormMessage>
          </dd>
        </div>
      ) : null}
    </dl>
  </div>
);

const EmailSenderValue = ({
  errorMessage,
  fromAddress,
}: {
  errorMessage?: string;
  fromAddress?: string;
}) => {
  if (errorMessage) {
    return <FormMessage variant="destructive">{errorMessage}</FormMessage>;
  }

  if (!fromAddress) {
    return (
      <p className="text-sm text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
          <Message message="admin.settings.sign_in.apple.email_sender_unset" />
        </Suspense>
      </p>
    );
  }

  return (
    <Identifier.Root>
      <Identifier.Value>{fromAddress}</Identifier.Value>
      <EmailSenderCopy value={fromAddress} />
    </Identifier.Root>
  );
};

/**
 * The sender Apple's private email relay has to know, or why it could not be
 * read. A Hide My Email address only receives mail from a registered sender.
 */
const AppleEmailSender = ({
  errorMessage,
  fromAddress,
}: {
  errorMessage?: string;
  fromAddress?: string;
}) =>
  fromAddress === undefined && !errorMessage ? null : (
    <Field.Root>
      <Field.Label>
        <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
          <Message message="admin.settings.sign_in.apple.email_sender" />
        </Suspense>
      </Field.Label>
      <Field.Content>
        <EmailSenderValue
          errorMessage={errorMessage}
          fromAddress={fromAddress}
        />
        <Field.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="admin.settings.sign_in.apple.email_sender_description" />
          </Suspense>
        </Field.Description>
      </Field.Content>
    </Field.Root>
  );

/**
 * The redirect URI of each app named under App links, or why they could not be
 * read. Microsoft shows its own error page to a reader whose app it cannot
 * return to.
 */
const MicrosoftAppRedirectUriList = ({
  errorMessage,
  redirectUris,
}: {
  errorMessage?: string;
  redirectUris?: MicrosoftAppRedirectUris;
}) => {
  const platforms = (["ios", "android"] as const).flatMap((platform) => {
    const value = redirectUris?.[platform];

    return value ? [{ platform, value }] : [];
  });

  if (platforms.length === 0 && !errorMessage) {
    return null;
  }

  return (
    <Field.Root>
      <Field.Label>
        <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
          <Message message="admin.settings.sign_in.microsoft.app_redirect_uris" />
        </Suspense>
      </Field.Label>
      <Field.Content>
        {errorMessage ? (
          <FormMessage variant="destructive">{errorMessage}</FormMessage>
        ) : (
          <dl className="grid gap-2 text-sm">
            {platforms.map(({ platform, value }) => (
              <div
                className="grid items-center gap-1 sm:grid-cols-[8rem_1fr]"
                key={platform}
              >
                <dt className="text-muted-foreground">
                  <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
                    <SurfaceLabel surface={platform} />
                  </Suspense>
                </dt>
                <dd>
                  <Identifier.Root>
                    <Identifier.Value>{value}</Identifier.Value>
                    <AppRedirectUriCopy platform={platform} value={value} />
                  </Identifier.Root>
                </dd>
              </div>
            ))}
          </dl>
        )}
        <Field.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="admin.settings.sign_in.microsoft.app_redirect_uris_description" />
          </Suspense>
        </Field.Description>
      </Field.Content>
    </Field.Root>
  );
};

/**
 * Each provider's callback URL on the storefront, and the one Apple answers
 * the Android app's sign-in at.
 */
type SignInCallbackUrls = Partial<
  Record<SignInProvider | "appleAndroid", string>
>;

interface TenantSignInSettingsFormProps {
  /**
   * The Android app named under App links, empty where none is named, and
   * absent where that read failed.
   */
  androidApplicationId?: string;
  /** Why App links could not be read, absent when they were. */
  appLinksErrorMessage?: string;
  /**
   * Where Microsoft returns the apps named under App links to, absent where
   * that read failed.
   */
  appRedirectUris?: MicrosoftAppRedirectUris;
  /** The callback URLs to register, absent while the tenant has no domain. */
  callbackUrls?: SignInCallbackUrls;
  /**
   * The address the tenant's mail is sent from, empty where the settings in
   * force name none, and absent where that read failed.
   */
  emailSender?: string;
  /** Why the email sender could not be read, absent when it was. */
  emailSenderErrorMessage?: string;
  /** The saved settings, absent when the read failed. */
  initialSettings?: TenantSignInSettings;
  loadErrorMessage?: string;
  tenantId: string;
}

/**
 * The Microsoft section: an app registration's ID, and a client secret that is
 * kept but never read back.
 */
const MicrosoftSettings = ({
  appLinksErrorMessage,
  appRedirectUris,
  callbackUrl,
  offers,
  settings,
}: {
  appLinksErrorMessage?: string;
  appRedirectUris?: MicrosoftAppRedirectUris;
  callbackUrl?: string;
  offers?: SignInOffer[];
  settings: TenantMicrosoftSignInSettings;
}) => (
  <ProviderEnabled.Root initialEnabled={settings.enabled}>
    <fieldset className="grid gap-5">
      <legend className="mb-3 text-base font-semibold text-foreground">
        <Suspense fallback={<SkeletonLine className="h-5 w-20" />}>
          <Message message="admin.settings.sign_in.microsoft.title" />
        </Suspense>
      </legend>
      <ProviderStatusLine
        status={storeStatus({
          enabled: settings.enabled,
          keyConfigured: settings.clientId !== "",
          ready: settings.ready,
        })}
      />
      {settings.ready && offers ? (
        <ProviderOffers offers={offers} provider="microsoft" />
      ) : null}
      {callbackUrl ? (
        <Field.Root>
          <Field.Label>
            <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
              <Message message="admin.settings.sign_in.callback_url" />
            </Suspense>
          </Field.Label>
          <Field.Content>
            <Identifier.Root>
              <Identifier.Value>{callbackUrl}</Identifier.Value>
              <CallbackUrlCopy value={callbackUrl} />
            </Identifier.Root>
            <Field.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                <Message message="admin.settings.sign_in.microsoft.callback_url_description" />
              </Suspense>
            </Field.Description>
          </Field.Content>
        </Field.Root>
      ) : null}
      <MicrosoftAppRedirectUriList
        errorMessage={appLinksErrorMessage}
        redirectUris={appRedirectUris}
      />
      <ActionForm.Fieldset className="grid gap-5">
        <ProviderEnabled.Checkbox name="microsoft_enabled">
          <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
            <Message message="admin.settings.sign_in.microsoft.enabled" />
          </Suspense>
        </ProviderEnabled.Checkbox>
        <Field.Root>
          <ProviderEnabled.RequiredLabel>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="admin.settings.sign_in.microsoft.client_id" />
            </Suspense>
          </ProviderEnabled.RequiredLabel>
          <Field.Content>
            <Input
              autoCapitalize="off"
              autoComplete="off"
              defaultValue={settings.clientId}
              name="microsoft_client_id"
              placeholder="11111111-2222-3333-4444-555555555555"
              spellCheck={false}
              type="text"
            />
            <ActionForm.FieldError name="microsoftClientId" />
            <Field.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                <Message message="admin.settings.sign_in.microsoft.client_id_description" />
              </Suspense>
            </Field.Description>
          </Field.Content>
        </Field.Root>
        <SecretKey.Root
          configured={settings.clientSecretConfigured}
          name="microsoft_client_secret"
        >
          <Field.Root>
            <Field.Label>
              <Suspense fallback={<SkeletonLine className="h-4 w-28" />}>
                <Message message="admin.settings.sign_in.microsoft.client_secret" />
              </Suspense>
            </Field.Label>
            <Field.Content>
              <SecretKey.While mode="keep">
                <div className="flex flex-wrap items-center gap-3">
                  <Input
                    disabled
                    readOnly
                    type="text"
                    value={settings.clientSecretHint}
                  />
                  <Suspense fallback={<SkeletonButton className="w-24" />}>
                    <SecretKey.ModeButton mode="replace">
                      <Message message="admin.settings.credentials.secret_change" />
                    </SecretKey.ModeButton>
                  </Suspense>
                  <Suspense fallback={<SkeletonButton className="w-24" />}>
                    <SecretKey.ModeButton mode="clear">
                      <Message message="admin.settings.credentials.secret_remove" />
                    </SecretKey.ModeButton>
                  </Suspense>
                </div>
              </SecretKey.While>
              <SecretKey.While mode="replace">
                <div className="flex flex-wrap items-center gap-3">
                  <SecretKey.Input />
                  {settings.clientSecretConfigured ? (
                    <Suspense fallback={<SkeletonButton className="w-36" />}>
                      <SecretKey.ModeButton mode="keep">
                        <Message message="admin.settings.credentials.secret_change_cancel" />
                      </SecretKey.ModeButton>
                    </Suspense>
                  ) : null}
                </div>
              </SecretKey.While>
              <SecretKey.While mode="clear">
                <div className="flex flex-wrap items-center gap-3">
                  <p className="text-sm text-muted-foreground">
                    <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
                      <Message message="admin.settings.credentials.secret_removed" />
                    </Suspense>
                  </p>
                  <Suspense fallback={<SkeletonButton className="w-36" />}>
                    <SecretKey.ModeButton mode="keep">
                      <Message message="admin.settings.credentials.secret_remove_cancel" />
                    </SecretKey.ModeButton>
                  </Suspense>
                </div>
              </SecretKey.While>
              <ActionForm.FieldError name="microsoftClientSecret" />
              <Field.Description>
                <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                  <Message message="admin.settings.sign_in.microsoft.client_secret_description" />
                </Suspense>
              </Field.Description>
            </Field.Content>
          </Field.Root>
        </SecretKey.Root>
      </ActionForm.Fieldset>
    </fieldset>
  </ProviderEnabled.Root>
);

export const TenantSignInSettingsForm = ({
  androidApplicationId,
  appLinksErrorMessage,
  appRedirectUris,
  callbackUrls,
  emailSender,
  emailSenderErrorMessage,
  initialSettings: settings,
  loadErrorMessage,
  tenantId,
}: TenantSignInSettingsFormProps) => {
  const offers =
    settings === undefined
      ? undefined
      : signInOffers(settings, androidApplicationId);

  return (
    <ConsoleSection.Root>
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
              <Message message="admin.settings.sign_in.description" />
            </Suspense>
          </ConsoleSection.Description>
        </ConsoleSection.Heading>
      </ConsoleSection.Header>
      <ActionForm.Root
        action={updateTenantSignInSettingsAction}
        className="grid gap-8 sm:max-w-3xl"
      >
        <Reauthentication.Request />
        <input name="tenant_id" type="hidden" value={tenantId} />

        {settings === undefined ? null : (
          // A save refreshes the settings; keying on them remounts the fields
          // on what the API stored instead of changing a mounted default.
          <div className="grid gap-8" key={JSON.stringify(settings)}>
            <ProviderEnabled.Root initialEnabled={settings.apple.enabled}>
              <fieldset className="grid gap-5">
                <legend className="mb-3 text-base font-semibold text-foreground">
                  <Suspense fallback={<SkeletonLine className="h-5 w-16" />}>
                    <Message message="admin.settings.sign_in.apple.title" />
                  </Suspense>
                </legend>
                <ProviderStatusLine
                  status={storeStatus({
                    enabled: settings.apple.enabled,
                    keyConfigured: settings.apple.privateKeyConfigured,
                    ready: settings.apple.ready,
                  })}
                />
                {settings.apple.ready && offers ? (
                  <ProviderOffers
                    appLinksErrorMessage={appLinksErrorMessage}
                    offers={offers.apple}
                    provider="apple"
                  />
                ) : null}
                {/* Registered with the provider rather than saved here, so it
                    sits outside the fieldset, which closes while a save is in
                    flight. */}
                {callbackUrls?.apple ? (
                  <Field.Root>
                    <Field.Label>
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-24" />}
                      >
                        <Message message="admin.settings.sign_in.callback_url" />
                      </Suspense>
                    </Field.Label>
                    <Field.Content>
                      <Identifier.Root>
                        <Identifier.Value>
                          {callbackUrls.apple}
                        </Identifier.Value>
                        <CallbackUrlCopy value={callbackUrls.apple} />
                      </Identifier.Root>
                      <Field.Description>
                        <Suspense
                          fallback={<SkeletonLine className="h-4 w-3/4" />}
                        >
                          <Message message="admin.settings.sign_in.apple.callback_url_description" />
                        </Suspense>
                      </Field.Description>
                    </Field.Content>
                  </Field.Root>
                ) : null}
                {callbackUrls?.appleAndroid ? (
                  <Field.Root>
                    <Field.Label>
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-40" />}
                      >
                        <Message message="admin.settings.sign_in.apple.android_callback_url" />
                      </Suspense>
                    </Field.Label>
                    <Field.Content>
                      <Identifier.Root>
                        <Identifier.Value>
                          {callbackUrls.appleAndroid}
                        </Identifier.Value>
                        <CallbackUrlCopy value={callbackUrls.appleAndroid} />
                      </Identifier.Root>
                      <Field.Description>
                        <Suspense
                          fallback={<SkeletonLine className="h-4 w-3/4" />}
                        >
                          <Message message="admin.settings.sign_in.apple.android_callback_url_description" />
                        </Suspense>
                      </Field.Description>
                    </Field.Content>
                  </Field.Root>
                ) : null}
                <AppleEmailSender
                  errorMessage={emailSenderErrorMessage}
                  fromAddress={emailSender}
                />
                <ActionForm.Fieldset className="grid gap-5">
                  <ProviderEnabled.Checkbox name="apple_enabled">
                    <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
                      <Message message="admin.settings.sign_in.apple.enabled" />
                    </Suspense>
                  </ProviderEnabled.Checkbox>
                  <Field.Root>
                    <Field.Label>
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-24" />}
                      >
                        <Message message="admin.settings.sign_in.apple.services_id" />
                      </Suspense>
                    </Field.Label>
                    <Field.Content>
                      <Input
                        autoCapitalize="off"
                        autoComplete="off"
                        defaultValue={settings.apple.servicesId}
                        name="apple_services_id"
                        placeholder="com.example.web"
                        spellCheck={false}
                        type="text"
                      />
                      <ActionForm.FieldError name="servicesId" />
                      <Field.Description>
                        <Suspense
                          fallback={<SkeletonLine className="h-4 w-3/4" />}
                        >
                          <Message message="admin.settings.sign_in.apple.services_id_description" />
                        </Suspense>
                      </Field.Description>
                    </Field.Content>
                  </Field.Root>
                  <Field.Root>
                    <ProviderEnabled.RequiredLabel>
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-20" />}
                      >
                        <Message message="admin.settings.sign_in.apple.team_id" />
                      </Suspense>
                    </ProviderEnabled.RequiredLabel>
                    <Field.Content>
                      <Input
                        autoCapitalize="characters"
                        autoComplete="off"
                        defaultValue={settings.apple.teamId}
                        maxLength={10}
                        name="apple_team_id"
                        placeholder="ABCDE12345"
                        spellCheck={false}
                        type="text"
                      />
                      <ActionForm.FieldError name="teamId" />
                      <Field.Description>
                        <Suspense
                          fallback={<SkeletonLine className="h-4 w-3/4" />}
                        >
                          <Message message="admin.settings.sign_in.apple.team_id_description" />
                        </Suspense>
                      </Field.Description>
                    </Field.Content>
                  </Field.Root>
                  <Field.Root>
                    <ProviderEnabled.RequiredLabel>
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-16" />}
                      >
                        <Message message="admin.settings.sign_in.apple.key_id" />
                      </Suspense>
                    </ProviderEnabled.RequiredLabel>
                    <Field.Content>
                      <Input
                        autoCapitalize="characters"
                        autoComplete="off"
                        defaultValue={settings.apple.keyId}
                        maxLength={10}
                        name="apple_key_id"
                        placeholder="2X9R4HXF34"
                        spellCheck={false}
                        type="text"
                      />
                      <ActionForm.FieldError name="keyId" />
                      <Field.Description>
                        <Suspense
                          fallback={<SkeletonLine className="h-4 w-3/4" />}
                        >
                          <Message message="admin.settings.sign_in.apple.key_id_description" />
                        </Suspense>
                      </Field.Description>
                    </Field.Content>
                  </Field.Root>
                  <SecretKey.Root
                    accept=".p8"
                    configured={settings.apple.privateKeyConfigured}
                    name="apple_private_key"
                  >
                    <SecretKey.While mode="keep">
                      <Field.Root>
                        <Field.Label>
                          <Suspense
                            fallback={<SkeletonLine className="h-4 w-28" />}
                          >
                            <Message message="admin.settings.sign_in.apple.private_key" />
                          </Suspense>
                        </Field.Label>
                        <Field.Content>
                          <div className="flex flex-wrap items-center gap-3">
                            <Input
                              disabled
                              readOnly
                              type="text"
                              value={settings.apple.privateKeyHint}
                            />
                            <Suspense
                              fallback={<SkeletonButton className="w-24" />}
                            >
                              <SecretKey.ModeButton mode="replace">
                                <Message message="admin.settings.sign_in.key_change" />
                              </SecretKey.ModeButton>
                            </Suspense>
                            <Suspense
                              fallback={<SkeletonButton className="w-24" />}
                            >
                              <SecretKey.ModeButton mode="clear">
                                <Message message="admin.settings.sign_in.key_clear" />
                              </SecretKey.ModeButton>
                            </Suspense>
                          </div>
                          <ActionForm.FieldError name="privateKey" />
                          <Field.Description>
                            <Suspense
                              fallback={<SkeletonLine className="h-4 w-3/4" />}
                            >
                              <Message message="admin.settings.sign_in.apple.private_key_description" />
                            </Suspense>
                          </Field.Description>
                        </Field.Content>
                      </Field.Root>
                    </SecretKey.While>
                    <SecretKey.While mode="replace">
                      <Field.Root>
                        <ProviderEnabled.RequiredLabel>
                          <Suspense
                            fallback={<SkeletonLine className="h-4 w-28" />}
                          >
                            <Message message="admin.settings.sign_in.apple.private_key" />
                          </Suspense>
                        </ProviderEnabled.RequiredLabel>
                        <Field.Content>
                          <SecretKey.File />
                          <Field.Description>
                            <Suspense
                              fallback={<SkeletonLine className="h-4 w-3/4" />}
                            >
                              <Message message="admin.settings.sign_in.apple.private_key_description" />
                            </Suspense>
                          </Field.Description>
                        </Field.Content>
                      </Field.Root>
                      <Field.Root>
                        <Field.Label>
                          <Suspense
                            fallback={<SkeletonLine className="h-4 w-32" />}
                          >
                            <Message message="admin.settings.sign_in.key_text" />
                          </Suspense>
                        </Field.Label>
                        <Field.Content>
                          <SecretKey.Text />
                          <ActionForm.FieldError name="privateKey" />
                          {settings.apple.privateKeyConfigured ? (
                            <div>
                              <Suspense
                                fallback={<SkeletonButton className="w-32" />}
                              >
                                <SecretKey.ModeButton mode="keep">
                                  <Message message="admin.settings.sign_in.key_change_cancel" />
                                </SecretKey.ModeButton>
                              </Suspense>
                            </div>
                          ) : null}
                        </Field.Content>
                      </Field.Root>
                    </SecretKey.While>
                    <SecretKey.While mode="clear">
                      <Field.Root>
                        <Field.Label>
                          <Suspense
                            fallback={<SkeletonLine className="h-4 w-28" />}
                          >
                            <Message message="admin.settings.sign_in.apple.private_key" />
                          </Suspense>
                        </Field.Label>
                        <Field.Content>
                          <div className="flex flex-wrap items-center gap-3">
                            <p className="text-sm text-foreground">
                              <Suspense
                                fallback={<SkeletonLine className="h-4 w-48" />}
                              >
                                <Message message="admin.settings.sign_in.key_cleared" />
                              </Suspense>
                            </p>
                            <Suspense
                              fallback={<SkeletonButton className="w-32" />}
                            >
                              <SecretKey.ModeButton mode="keep">
                                <Message message="admin.settings.sign_in.key_clear_cancel" />
                              </SecretKey.ModeButton>
                            </Suspense>
                          </div>
                          <ActionForm.FieldError name="privateKey" />
                        </Field.Content>
                      </Field.Root>
                    </SecretKey.While>
                  </SecretKey.Root>
                  <Field.Root>
                    <Field.Label>
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-24" />}
                      >
                        <Message message="admin.settings.sign_in.apple.bundle_identifier" />
                      </Suspense>
                    </Field.Label>
                    <Field.Content>
                      {settings.apple.bundleIdentifier ? (
                        <Input
                          disabled
                          readOnly
                          type="text"
                          value={settings.apple.bundleIdentifier}
                        />
                      ) : (
                        <p className="text-sm text-muted-foreground">
                          <Suspense
                            fallback={<SkeletonLine className="h-4 w-48" />}
                          >
                            <Message message="admin.settings.sign_in.not_set" />
                          </Suspense>
                        </p>
                      )}
                      <Field.Description>
                        <Suspense
                          fallback={<SkeletonLine className="h-4 w-3/4" />}
                        >
                          <Message message="admin.settings.sign_in.apple.bundle_identifier_description" />
                        </Suspense>
                      </Field.Description>
                    </Field.Content>
                  </Field.Root>
                </ActionForm.Fieldset>
              </fieldset>
            </ProviderEnabled.Root>

            <ProviderEnabled.Root initialEnabled={settings.google.enabled}>
              <fieldset className="grid gap-5">
                <legend className="mb-3 text-base font-semibold text-foreground">
                  <Suspense fallback={<SkeletonLine className="h-5 w-16" />}>
                    <Message message="admin.settings.sign_in.google.title" />
                  </Suspense>
                </legend>
                <ProviderStatusLine
                  status={storeStatus({
                    enabled: settings.google.enabled,
                    keyConfigured: Boolean(
                      settings.google.webClientId || settings.google.iosClientId
                    ),
                    ready: settings.google.ready,
                  })}
                />
                {settings.google.ready && offers ? (
                  <ProviderOffers offers={offers.google} provider="google" />
                ) : null}
                {callbackUrls?.google ? (
                  <Field.Root>
                    <Field.Label>
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-24" />}
                      >
                        <Message message="admin.settings.sign_in.callback_url" />
                      </Suspense>
                    </Field.Label>
                    <Field.Content>
                      <Identifier.Root>
                        <Identifier.Value>
                          {callbackUrls.google}
                        </Identifier.Value>
                        <CallbackUrlCopy value={callbackUrls.google} />
                      </Identifier.Root>
                      <Field.Description>
                        <Suspense
                          fallback={<SkeletonLine className="h-4 w-3/4" />}
                        >
                          <Message message="admin.settings.sign_in.google.callback_url_description" />
                        </Suspense>
                      </Field.Description>
                    </Field.Content>
                  </Field.Root>
                ) : null}
                <ActionForm.Fieldset className="grid gap-5">
                  <ProviderEnabled.Checkbox name="google_enabled">
                    <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
                      <Message message="admin.settings.sign_in.google.enabled" />
                    </Suspense>
                  </ProviderEnabled.Checkbox>
                  <Field.Root>
                    <Field.Label>
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-28" />}
                      >
                        <Message message="admin.settings.sign_in.google.web_client_id" />
                      </Suspense>
                    </Field.Label>
                    <Field.Content>
                      <Input
                        autoCapitalize="off"
                        autoComplete="off"
                        defaultValue={settings.google.webClientId}
                        name="google_web_client_id"
                        placeholder="123456789012-abc123.apps.googleusercontent.com"
                        spellCheck={false}
                        type="text"
                      />
                      <ActionForm.FieldError name="webClientId" />
                      <Field.Description>
                        <Suspense
                          fallback={<SkeletonLine className="h-4 w-3/4" />}
                        >
                          <Message message="admin.settings.sign_in.google.web_client_id_description" />
                        </Suspense>
                      </Field.Description>
                    </Field.Content>
                  </Field.Root>
                  <Field.Root>
                    <Field.Label>
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-28" />}
                      >
                        <Message message="admin.settings.sign_in.google.ios_client_id" />
                      </Suspense>
                    </Field.Label>
                    <Field.Content>
                      <Input
                        autoCapitalize="off"
                        autoComplete="off"
                        defaultValue={settings.google.iosClientId}
                        name="google_ios_client_id"
                        placeholder="123456789012-def456.apps.googleusercontent.com"
                        spellCheck={false}
                        type="text"
                      />
                      <ActionForm.FieldError name="iosClientId" />
                      <Field.Description>
                        <Suspense
                          fallback={<SkeletonLine className="h-4 w-3/4" />}
                        >
                          <Message message="admin.settings.sign_in.google.ios_client_id_description" />
                        </Suspense>
                      </Field.Description>
                    </Field.Content>
                  </Field.Root>
                </ActionForm.Fieldset>
              </fieldset>
            </ProviderEnabled.Root>

            <MicrosoftSettings
              appLinksErrorMessage={appLinksErrorMessage}
              appRedirectUris={appRedirectUris}
              callbackUrl={callbackUrls?.microsoft}
              offers={offers?.microsoft}
              settings={settings.microsoft}
            />
          </div>
        )}

        {loadErrorMessage ? (
          <FormMessage variant="destructive">{loadErrorMessage}</FormMessage>
        ) : null}

        <div className="flex flex-wrap gap-3">
          <Suspense fallback={<SkeletonButton className="w-56" />}>
            {/* A failed read leaves nothing to seed the fields with, and a save
                from that state would write over what is stored. */}
            <ActionForm.Submit disabled={settings === undefined}>
              <ActionForm.Idle>
                <Message message="admin.settings.sign_in.submit" />
              </ActionForm.Idle>
              <ActionForm.Pending>
                <Message message="admin.settings.saving" />
              </ActionForm.Pending>
            </ActionForm.Submit>
          </Suspense>
        </div>
      </ActionForm.Root>
    </ConsoleSection.Root>
  );
};
