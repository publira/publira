import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { StatusChip } from "@publira/ui-components/badge";
import * as ConfirmDialog from "@publira/ui-components/confirm-dialog";
import * as Field from "@publira/ui-components/field";
import * as Identifier from "@publira/ui-components/identifier";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";
import type { ReactNode } from "react";

import * as DangerConfirmButton from "#components/danger-confirm-button";
import { Message } from "#components/message";
import * as Reauthentication from "#components/reauthentication";
import { SIGN_IN_PROVIDER_NAMES } from "#lib/sign-in-provider";
import type { SignInProvider } from "#lib/sign-in-provider";

import { removeClientAction } from "../_lib/actions";
import { CallbackUrlCopy } from "./callback-url-copy";

/** One provider's section: whether it has a client, and the form in `children`. */
export const SignInClientSection = ({
  children,
  provider,
  registered,
}: {
  children: ReactNode;
  provider: SignInProvider;
  registered: boolean;
}) => (
  <ConsoleSection.Root>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          {SIGN_IN_PROVIDER_NAMES[provider]}
        </ConsoleSection.Title>
      </ConsoleSection.Heading>
      <Suspense fallback={<SkeletonLine className="h-5 w-20" />}>
        <StatusChip status={registered ? "success" : "muted"}>
          {registered ? (
            <Message message="platform.sign_in.registered" />
          ) : (
            <Message message="platform.sign_in.not_registered" />
          )}
        </StatusChip>
      </Suspense>
    </ConsoleSection.Header>
    {children}
  </ConsoleSection.Root>
);

/** The address to register with the provider, with where to enter it as `children`. */
export const CallbackUrl = ({
  children,
  value,
}: {
  children: ReactNode;
  value: string;
}) => (
  <Field.Root>
    <Field.Label>
      <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
        <Message message="platform.sign_in.callback_url" />
      </Suspense>
    </Field.Label>
    <Field.Content>
      <Identifier.Root>
        <Identifier.Value>{value}</Identifier.Value>
        <CallbackUrlCopy value={value} />
      </Identifier.Root>
    </Field.Content>
    <Field.Description>
      <Suspense fallback={<SkeletonLine className="h-3 w-64" />}>
        {children}
      </Suspense>
    </Field.Description>
  </Field.Root>
);

/** Removes the client of `provider` once the operator confirms. */
export const RemoveClient = ({
  passwordSignInDisabled,
  provider,
  revision,
}: {
  passwordSignInDisabled: boolean;
  provider: SignInProvider;
  revision: bigint;
}) => {
  const values = { provider: SIGN_IN_PROVIDER_NAMES[provider] };

  return (
    <div className="flex justify-end">
      <DangerConfirmButton.Root action={removeClientAction}>
        <Reauthentication.Request />
        <input name="provider" type="hidden" value={provider} />
        <input name="revision" type="hidden" value={String(revision)} />
        <Suspense fallback={<SkeletonButton className="w-32" />}>
          <DangerConfirmButton.Trigger>
            <Message message="platform.sign_in.remove" />
          </DangerConfirmButton.Trigger>
        </Suspense>
        <ConfirmDialog.Content>
          <ConfirmDialog.Header>
            <ConfirmDialog.Title>
              <Suspense fallback={<SkeletonLine className="h-6 w-48" />}>
                <Message
                  message="platform.sign_in.remove_title"
                  values={values}
                />
              </Suspense>
            </ConfirmDialog.Title>
            <ConfirmDialog.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                {passwordSignInDisabled ? (
                  <Message
                    message="platform.sign_in.remove_description_password_off"
                    values={values}
                  />
                ) : (
                  <Message
                    message="platform.sign_in.remove_description"
                    values={values}
                  />
                )}
              </Suspense>
            </ConfirmDialog.Description>
          </ConfirmDialog.Header>
          <ConfirmDialog.Footer>
            <Suspense fallback={<SkeletonButton className="w-20" />}>
              <ConfirmDialog.Cancel>
                <Message message="platform.common.cancel" />
              </ConfirmDialog.Cancel>
              <DangerConfirmButton.Action>
                <Message message="platform.sign_in.remove" />
              </DangerConfirmButton.Action>
            </Suspense>
          </ConfirmDialog.Footer>
        </ConfirmDialog.Content>
      </DangerConfirmButton.Root>
    </div>
  );
};
