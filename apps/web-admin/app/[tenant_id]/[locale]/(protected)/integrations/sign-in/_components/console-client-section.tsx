import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { StatusChip } from "@publira/ui-components/badge";
import * as Field from "@publira/ui-components/field";
import * as Identifier from "@publira/ui-components/identifier";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";
import type { ReactNode } from "react";

import * as ConfirmButton from "#components/confirm-button";
import { Message } from "#components/message";
import * as Reauthentication from "#components/reauthentication";
import { SIGN_IN_PROVIDER_NAMES } from "#lib/sign-in-provider";
import type { ConsoleSignInProvider } from "#lib/sign-in-provider";

import { removeConsoleClientAction } from "../_lib/console-client-actions";
import { CallbackUrlCopy } from "./callback-url-copy";

/**
 * Which client the console signs in with at a provider: one of its own, the
 * one readers sign in to the site with, or none, which offers no button.
 */
export type ConsoleClientSource = "none" | "own" | "site";

const SourceLabel = ({ source }: { source: ConsoleClientSource }) => {
  switch (source) {
    case "own": {
      return <Message message="admin.settings.console_sign_in.source.own" />;
    }

    case "site": {
      return <Message message="admin.settings.console_sign_in.source.site" />;
    }

    default: {
      return <Message message="admin.settings.console_sign_in.source.none" />;
    }
  }
};

const SourceDescription = ({
  provider,
  source,
}: {
  provider: ConsoleSignInProvider;
  source: ConsoleClientSource;
}) => {
  const values = { provider: SIGN_IN_PROVIDER_NAMES[provider] };

  switch (source) {
    case "own": {
      return (
        <Message
          message="admin.settings.console_sign_in.source.own_description"
          values={values}
        />
      );
    }

    case "site": {
      return (
        <Message
          message="admin.settings.console_sign_in.source.site_description"
          values={values}
        />
      );
    }

    default: {
      return (
        <Message
          message="admin.settings.console_sign_in.source.none_description"
          values={values}
        />
      );
    }
  }
};

/** The section and its heading, around one {@link ConsoleClient} a provider. */
export const ConsoleClientsSection = ({
  children,
}: {
  children: ReactNode;
}) => (
  <ConsoleSection.Root>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
            <Message message="admin.settings.console_sign_in.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="admin.settings.console_sign_in.description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    <div className="grid gap-8 sm:max-w-3xl">{children}</div>
  </ConsoleSection.Root>
);

/** One provider: which client the console uses, and the form in `children`. */
export const ConsoleClient = ({
  children,
  provider,
  source,
}: {
  children: ReactNode;
  provider: ConsoleSignInProvider;
  source: ConsoleClientSource;
}) => (
  <div className="grid gap-5">
    <div className="grid gap-1">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-base font-semibold text-foreground">
          {SIGN_IN_PROVIDER_NAMES[provider]}
        </h3>
        <Suspense fallback={<SkeletonLine className="h-5 w-20" />}>
          <StatusChip status={source === "none" ? "muted" : "success"}>
            <SourceLabel source={source} />
          </StatusChip>
        </Suspense>
      </div>
      <p className="text-sm text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
          <SourceDescription provider={provider} source={source} />
        </Suspense>
      </p>
    </div>
    {children}
  </div>
);

/** The address to register with the provider, with where to enter it as `children`. */
export const ConsoleCallbackUrl = ({
  children,
  value,
}: {
  children: ReactNode;
  value: string;
}) => (
  <Field.Root>
    <Field.Label>
      <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
        <Message message="admin.settings.sign_in.callback_url" />
      </Suspense>
    </Field.Label>
    <Field.Content>
      <Identifier.Root>
        <Identifier.Value>{value}</Identifier.Value>
        <CallbackUrlCopy value={value} />
      </Identifier.Root>
      <Field.Description>
        <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
          {children}
        </Suspense>
      </Field.Description>
    </Field.Content>
  </Field.Root>
);

/** Removes the console's own client of `provider` once the operator confirms. */
export const RemoveConsoleClient = ({
  passwordSignInDisabled,
  provider,
  revision,
  tenantId,
}: {
  passwordSignInDisabled: boolean;
  provider: ConsoleSignInProvider;
  revision: bigint;
  tenantId: string;
}) => {
  const values = { provider: SIGN_IN_PROVIDER_NAMES[provider] };

  return (
    <div className="flex justify-end">
      <ConfirmButton.Root
        action={removeConsoleClientAction}
        className="max-w-sm justify-items-end gap-2"
      >
        <Reauthentication.Request />
        <input name="tenant_id" type="hidden" value={tenantId} />
        <input name="provider" type="hidden" value={provider} />
        <input name="revision" type="hidden" value={String(revision)} />
        <Suspense fallback={<SkeletonButton className="w-32" />}>
          <ConfirmButton.Trigger>
            <Message message="admin.settings.console_sign_in.remove" />
          </ConfirmButton.Trigger>
        </Suspense>
        <ConfirmButton.Content>
          <ConfirmButton.Header>
            <ConfirmButton.Title>
              <Suspense fallback={<SkeletonLine className="h-6 w-48" />}>
                <Message
                  message="admin.settings.console_sign_in.remove_title"
                  values={values}
                />
              </Suspense>
            </ConfirmButton.Title>
            <ConfirmButton.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                {passwordSignInDisabled ? (
                  <Message
                    message="admin.settings.console_sign_in.remove_description_password_off"
                    values={values}
                  />
                ) : (
                  <Message
                    message="admin.settings.console_sign_in.remove_description"
                    values={values}
                  />
                )}
              </Suspense>
            </ConfirmButton.Description>
          </ConfirmButton.Header>
          <ConfirmButton.Footer>
            <Suspense fallback={<SkeletonButton className="w-20" />}>
              <ConfirmButton.Action>
                <Message message="admin.settings.console_sign_in.remove" />
              </ConfirmButton.Action>
            </Suspense>
          </ConfirmButton.Footer>
        </ConfirmButton.Content>
      </ConfirmButton.Root>
    </div>
  );
};
