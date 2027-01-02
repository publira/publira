import type { Locale } from "@publira/i18n";
import * as ActionForm from "@publira/ui-components/action-form";
import { Button } from "@publira/ui-components/button";
import * as ConfirmDialog from "@publira/ui-components/confirm-dialog";
import * as Dialog from "@publira/ui-components/dialog";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { formatDateTime, MISSING_VALUE } from "@publira/utils";
import type { FormatDateTimeOptions } from "@publira/utils";
import { Suspense, useId } from "react";

import { Message } from "#components/message";
import type { PlatformPasskey } from "#lib/mfa";

import {
  deleteAccountPasskeyAction,
  renameAccountPasskeyAction,
} from "../_lib/mfa-actions";
import { MfaConfirmationField } from "./mfa-confirmation-field";
import type { MfaConfirmationFactors } from "./mfa-confirmation-field";
import { MfaConfirmedForm } from "./mfa-confirmed-form";
import * as MfaSettingsOutcome from "./mfa-settings-outcome";
import * as PasskeyAddition from "./passkey-addition";
import { PasskeyRegenerateForm } from "./passkey-regeneration";

const PasskeyNameField = ({
  defaultValue,
  form,
}: {
  defaultValue?: string;
  /** The form the field joins from a dialog's portal. */
  form?: string;
}) => (
  <Field.Root>
    <Field.Label>
      <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
        <Message message="platform.settings.mfa.passkey_name_label" />
      </Suspense>
    </Field.Label>
    <Field.Content>
      <Input
        autoComplete="off"
        defaultValue={defaultValue}
        form={form}
        name="name"
      />
    </Field.Content>
    <Field.Description>
      <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
        <Message message="platform.settings.mfa.passkey_name_description" />
      </Suspense>
    </Field.Description>
  </Field.Root>
);

/**
 * Names one passkey from its row. The form wraps the dialog rather than
 * sitting in its popup, and the field joins it through `form=`, so saving
 * submits a form that is still mounted while the popup is being torn down.
 */
const PasskeyRenameButton = ({ passkey }: { passkey: PlatformPasskey }) => {
  const formId = useId();

  return (
    <ActionForm.Root
      action={renameAccountPasskeyAction}
      className="grid gap-1"
      id={formId}
      showSuccess={false}
    >
      <input name="passkey_id" type="hidden" value={passkey.id} />
      <MfaSettingsOutcome.Report />
      <ActionForm.Fieldset className="grid">
        <Dialog.Root>
          <Suspense fallback={<SkeletonButton className="w-18" size="sm" />}>
            <Dialog.Trigger
              render={<Button size="sm" type="button" variant="outline" />}
            >
              <ActionForm.Idle>
                <Message message="platform.settings.mfa.passkey_rename" />
              </ActionForm.Idle>
              <ActionForm.Pending>
                <Message message="platform.settings.mfa.passkey_name_submitting" />
              </ActionForm.Pending>
            </Dialog.Trigger>
          </Suspense>
          <Dialog.Portal>
            <Dialog.Backdrop />
            <Dialog.Viewport>
              <Dialog.Popup>
                <Dialog.Header>
                  <Dialog.Title className="text-lg font-semibold">
                    <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
                      <Message message="platform.settings.mfa.passkey_name_title" />
                    </Suspense>
                  </Dialog.Title>
                </Dialog.Header>
                <div className="mt-4">
                  <PasskeyNameField defaultValue={passkey.name} form={formId} />
                </div>
                <Dialog.Footer>
                  <Suspense fallback={<SkeletonButton className="w-20" />}>
                    <Dialog.Close
                      render={<Button type="button" variant="outline" />}
                    >
                      <Message message="platform.common.cancel" />
                    </Dialog.Close>
                  </Suspense>
                  <Suspense fallback={<SkeletonButton className="w-20" />}>
                    <Dialog.Close
                      form={formId}
                      render={<Button />}
                      type="submit"
                    >
                      <Message message="platform.settings.mfa.passkey_name_submit" />
                    </Dialog.Close>
                  </Suspense>
                </Dialog.Footer>
              </Dialog.Popup>
            </Dialog.Viewport>
          </Dialog.Portal>
        </Dialog.Root>
      </ActionForm.Fieldset>
    </ActionForm.Root>
  );
};

/**
 * Removes one passkey, once the operator has confirmed it with a factor they
 * hold — this passkey among them. The refusals worth reading are a confirmation
 * that was not accepted and the last second factor of an operator the platform
 * requires one of, and they stay on the row. Success is reported to
 * the card instead, since the row is gone, and the card is what drops a batch
 * an earlier addition left on screen once the last factor, and the codes with
 * it, are gone.
 */
const PasskeyRemoveButton = ({
  factors,
  passkeyId,
}: {
  factors: MfaConfirmationFactors;
  passkeyId: string;
}) => {
  const formId = useId();

  return (
    <MfaConfirmedForm
      action={deleteAccountPasskeyAction}
      className="grid gap-1"
      id={formId}
    >
      <input name="passkey_id" type="hidden" value={passkeyId} />
      <MfaSettingsOutcome.Report />
      <ActionForm.Fieldset className="contents">
        <ConfirmDialog.Root>
          <Suspense fallback={<SkeletonButton className="w-18" size="sm" />}>
            <ConfirmDialog.Trigger
              render={<Button size="sm" type="button" variant="destructive" />}
            >
              <ActionForm.Idle>
                <Message message="platform.settings.mfa.passkey_remove" />
              </ActionForm.Idle>
              <ActionForm.Pending>
                <Message message="platform.settings.mfa.passkey_removing" />
              </ActionForm.Pending>
            </ConfirmDialog.Trigger>
          </Suspense>
          <ConfirmDialog.Content>
            <ConfirmDialog.Header>
              <ConfirmDialog.Title>
                <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
                  <Message message="platform.settings.mfa.passkey_remove_confirm_title" />
                </Suspense>
              </ConfirmDialog.Title>
              <ConfirmDialog.Description>
                <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                  <Message message="platform.settings.mfa.passkey_remove_confirm_description" />
                </Suspense>
              </ConfirmDialog.Description>
            </ConfirmDialog.Header>
            <div className="mt-4">
              <MfaConfirmationField factors={factors} form={formId} />
            </div>
            <ConfirmDialog.Footer>
              <Suspense fallback={<SkeletonButton className="w-20" />}>
                <ConfirmDialog.Cancel>
                  <Message message="platform.common.cancel" />
                </ConfirmDialog.Cancel>
              </Suspense>
              <Suspense fallback={<SkeletonButton className="w-20" />}>
                <ConfirmDialog.Action form={formId}>
                  <Message message="platform.settings.mfa.passkey_remove_confirm_action" />
                </ConfirmDialog.Action>
              </Suspense>
            </ConfirmDialog.Footer>
          </ConfirmDialog.Content>
        </ConfirmDialog.Root>
      </ActionForm.Fieldset>
    </MfaConfirmedForm>
  );
};

const PasskeyRow = ({
  dates,
  factors,
  passkey,
}: {
  dates: FormatDateTimeOptions;
  factors: MfaConfirmationFactors;
  passkey: PlatformPasskey;
}) => (
  <li className="flex flex-wrap items-start justify-between gap-3 py-3">
    <div className="grid min-w-0 gap-0.5">
      <p className="text-sm font-medium break-words text-foreground">
        {passkey.name || (
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="platform.settings.mfa.passkey_unnamed" />
          </Suspense>
        )}
      </p>
      <p className="text-xs text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
          <Message
            message="platform.settings.mfa.passkey_added_at"
            values={{ date: formatDateTime(passkey.createdAt, dates) }}
          />
          {" · "}
          {passkey.lastUsedAt ? (
            <Message
              message="platform.settings.mfa.passkey_last_used_at"
              values={{ date: formatDateTime(passkey.lastUsedAt, dates) }}
            />
          ) : (
            <Message message="platform.settings.mfa.passkey_never_used" />
          )}
        </Suspense>
      </p>
    </div>
    <div className="flex flex-wrap items-start gap-2">
      <PasskeyRenameButton passkey={passkey} />
      <PasskeyRemoveButton factors={factors} passkeyId={passkey.id} />
    </div>
  </li>
);

/**
 * Adds a passkey. An operator who already holds a factor confirms it with
 * one first; with a passkey, that is a prompt of its own before the one that
 * creates the new passkey.
 */
const PasskeyAddStep = ({ factors }: { factors: MfaConfirmationFactors }) => (
  <PasskeyAddition.AddForm>
    <MfaSettingsOutcome.Report />
    <PasskeyAddition.Added />
    <MfaConfirmationField factors={factors} />
    <div className="flex justify-end">
      <Suspense fallback={<SkeletonButton className="w-40" />}>
        <ActionForm.Submit variant="outline">
          <ActionForm.Idle>
            <Message message="platform.settings.mfa.passkey_add_submit" />
          </ActionForm.Idle>
          <ActionForm.Pending>
            <Message message="platform.auth.mfa.passkey_waiting" />
          </ActionForm.Pending>
        </ActionForm.Submit>
      </Suspense>
    </div>
  </PasskeyAddition.AddForm>
);

/**
 * Asks for a name for the passkey just added. It replaces the add form, and is
 * gone again once the name is saved, so the card is what says so.
 */
const PasskeyNameStep = () => (
  <ActionForm.Root
    action={renameAccountPasskeyAction}
    className="grid gap-3"
    showSuccess={false}
  >
    <PasskeyAddition.AddedIdInput />
    <MfaSettingsOutcome.Report />
    <PasskeyAddition.Named />
    <p className="text-sm font-medium text-foreground">
      <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
        <Message message="platform.settings.mfa.passkey_name_title" />
      </Suspense>
    </p>
    <PasskeyNameField />
    <div className="flex justify-end gap-2">
      <Suspense fallback={<SkeletonButton className="w-20" />}>
        <PasskeyAddition.SkipNaming>
          <Message message="platform.settings.mfa.passkey_name_skip" />
        </PasskeyAddition.SkipNaming>
      </Suspense>
      <Suspense fallback={<SkeletonButton className="w-20" />}>
        <ActionForm.Submit variant="outline">
          <ActionForm.Idle>
            <Message message="platform.settings.mfa.passkey_name_submit" />
          </ActionForm.Idle>
          <ActionForm.Pending>
            <Message message="platform.settings.mfa.passkey_name_submitting" />
          </ActionForm.Pending>
        </ActionForm.Submit>
      </Suspense>
    </div>
  </ActionForm.Root>
);

/**
 * Regenerates the recovery codes with a passkey. The card shows the batch it
 * issues, as it does a code's regeneration's, so the answer is reported there.
 */
const PasskeyRegenerateStep = () => (
  <PasskeyRegenerateForm>
    <MfaSettingsOutcome.Report />
    <div className="grid gap-1">
      <p className="text-sm font-medium text-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
          <Message message="platform.settings.mfa.regenerate_title" />
        </Suspense>
      </p>
      <p className="text-xs text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
          <Message message="platform.settings.mfa.regenerate_passkey_description" />
        </Suspense>
      </p>
    </div>
    <div className="flex justify-end">
      <Suspense fallback={<SkeletonButton className="w-48" />}>
        <ActionForm.Submit variant="outline">
          <ActionForm.Idle>
            <Message message="platform.settings.mfa.regenerate_passkey_submit" />
          </ActionForm.Idle>
          <ActionForm.Pending>
            <Message message="platform.auth.mfa.passkey_waiting" />
          </ActionForm.Pending>
        </ActionForm.Submit>
      </Suspense>
    </div>
  </PasskeyRegenerateForm>
);

/**
 * The operator's passkeys for the console, each with when it was added and last
 * used, and the form that adds another. `factors` is what adding or removing
 * one is confirmed with. An operator with no authenticator app, whose code
 * would do it, also replaces their recovery codes here, with a passkey.
 */
export const PasskeySettings = ({
  factors,
  locale,
  passkeys,
  timeZone,
}: {
  factors: MfaConfirmationFactors;
  locale: Locale;
  passkeys: PlatformPasskey[];
  timeZone: string;
}) => (
  <div className="grid gap-3">
    <div className="grid gap-1">
      <h3 className="text-sm font-medium text-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
          <Message message="platform.settings.mfa.passkeys_title" />
        </Suspense>
      </h3>
      <p className="text-xs text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
          <Message message="platform.settings.mfa.passkeys_description" />
        </Suspense>
      </p>
    </div>
    {passkeys.length > 0 ? (
      <ul className="divide-y divide-border border-y border-border">
        {passkeys.map((passkey) => (
          <PasskeyRow
            dates={{ fallback: MISSING_VALUE, locale, timeZone }}
            factors={factors}
            key={passkey.id}
            passkey={passkey}
          />
        ))}
      </ul>
    ) : (
      <p className="text-sm text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
          <Message message="platform.settings.mfa.passkeys_empty" />
        </Suspense>
      </p>
    )}
    <PasskeyAddition.Root
      add={<PasskeyAddStep factors={factors} />}
      name={<PasskeyNameStep />}
    />
    {factors.passkey && !factors.authenticator ? (
      <PasskeyRegenerateStep />
    ) : null}
  </div>
);
