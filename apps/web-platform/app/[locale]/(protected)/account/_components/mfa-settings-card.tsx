import type { Locale } from "@publira/i18n";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { MfaCodeField } from "#components/mfa-code-field";
import * as MfaEnrollment from "#components/mfa-enrollment";
import { MfaEnrollmentSecret } from "#components/mfa-enrollment-secret";
import { MfaRecoveryCodes } from "#components/mfa-recovery-codes";
import type { PlatformMfaStatus } from "#lib/mfa";

import {
  confirmAccountMfaEnrollmentAction,
  disableAccountMfaAction,
  regenerateAccountMfaRecoveryCodesAction,
  startAccountMfaEnrollmentAction,
} from "../_lib/mfa-actions";
import {
  confirmationFactorsOf,
  hasSecondFactor,
  MfaConfirmationField,
} from "./mfa-confirmation-field";
import type { MfaConfirmationFactors } from "./mfa-confirmation-field";
import { MfaConfirmedForm } from "./mfa-confirmed-form";
import * as MfaSettingsOutcome from "./mfa-settings-outcome";
import { PasskeySettings } from "./passkey-settings";

interface MfaSettingsCardProps {
  /** For the dates a passkey was added and last used. */
  locale: Locale;
  status: PlatformMfaStatus;
  timeZone: string;
}

/**
 * Starts setting up the authenticator app. An operator whose passkeys already
 * verify their sign-ins confirms it with one of them, or a recovery code,
 * first.
 */
const MfaStartForm = ({ factors }: { factors: MfaConfirmationFactors }) => (
  <MfaConfirmedForm
    action={startAccountMfaEnrollmentAction}
    className="grid gap-3"
  >
    <MfaEnrollment.Started />
    <MfaConfirmationField factors={factors} />
    <div className="flex justify-end">
      <Suspense fallback={<SkeletonButton className="w-48" />}>
        <ActionForm.Submit>
          <ActionForm.Idle>
            <Message message="platform.settings.mfa.enable_submit" />
          </ActionForm.Idle>
          <ActionForm.Pending>
            <Message message="platform.auth.mfa.enroll_starting" />
          </ActionForm.Pending>
        </ActionForm.Submit>
      </Suspense>
    </div>
  </MfaConfirmedForm>
);

const MfaConfirmForm = () => (
  <ActionForm.Root
    action={confirmAccountMfaEnrollmentAction}
    className="grid gap-4"
    showSuccess={false}
  >
    <MfaSettingsOutcome.Report />
    <MfaEnrollmentSecret />
    <MfaCodeField accepts="authenticator" />
    <div className="flex justify-end">
      <Suspense fallback={<SkeletonButton className="w-48" />}>
        <ActionForm.Submit>
          <ActionForm.Idle>
            <Message message="platform.auth.mfa.enroll_confirm_submit" />
          </ActionForm.Idle>
          <ActionForm.Pending>
            <Message message="platform.auth.mfa.enroll_confirm_submitting" />
          </ActionForm.Pending>
        </ActionForm.Submit>
      </Suspense>
    </div>
  </ActionForm.Root>
);

const MfaRegenerateForm = () => (
  <ActionForm.Root
    action={regenerateAccountMfaRecoveryCodesAction}
    className="grid gap-3"
    showSuccess={false}
  >
    <MfaSettingsOutcome.Report />
    <div className="grid gap-1">
      <p className="text-sm font-medium text-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
          <Message message="platform.settings.mfa.regenerate_title" />
        </Suspense>
      </p>
      <p className="text-xs text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
          <Message message="platform.settings.mfa.regenerate_description" />
        </Suspense>
      </p>
    </div>
    <MfaCodeField accepts="authenticator" />
    <div className="flex justify-end">
      <Suspense fallback={<SkeletonButton className="w-48" />}>
        <ActionForm.Submit variant="outline">
          <ActionForm.Idle>
            <Message message="platform.settings.mfa.regenerate_submit" />
          </ActionForm.Idle>
          <ActionForm.Pending>
            <Message message="platform.settings.mfa.regenerate_submitting" />
          </ActionForm.Pending>
        </ActionForm.Submit>
      </Suspense>
    </div>
  </ActionForm.Root>
);

/**
 * Turning multi-factor authentication off takes off the authenticator app: an
 * operator who also holds passkeys keeps them, and the wording says so.
 */
const MfaDisableForm = ({ keepsPasskeys }: { keepsPasskeys: boolean }) => (
  <ActionForm.Root
    action={disableAccountMfaAction}
    className="grid gap-3"
    showSuccess={false}
  >
    <MfaSettingsOutcome.Report />
    <div className="grid gap-1">
      <p className="text-sm font-medium text-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
          <Message message="platform.settings.mfa.disable_title" />
        </Suspense>
      </p>
      <p className="text-xs text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
          {keepsPasskeys ? (
            <Message message="platform.settings.mfa.disable_description_with_passkeys" />
          ) : (
            <Message message="platform.settings.mfa.disable_description" />
          )}
        </Suspense>
      </p>
    </div>
    <MfaCodeField accepts="authenticator_or_recovery" />
    <div className="flex justify-end">
      <Suspense fallback={<SkeletonButton className="w-48" />}>
        <ActionForm.Submit variant="destructive">
          <ActionForm.Idle>
            <Message message="platform.settings.mfa.disable_submit" />
          </ActionForm.Idle>
          <ActionForm.Pending>
            <Message message="platform.settings.mfa.disable_submitting" />
          </ActionForm.Pending>
        </ActionForm.Submit>
      </Suspense>
    </div>
  </ActionForm.Root>
);

/**
 * Stands where the disable form would while the authenticator app is the last
 * factor of an operator the platform requires one of: the API refuses to take it
 * off then, so the form would only fail. A passkey added beside it brings the
 * form back, where the console can use one.
 */
const MfaDisableRequired = ({
  offersPasskeys,
}: {
  offersPasskeys: boolean;
}) => (
  <div className="grid gap-1">
    <p className="text-sm font-medium text-foreground">
      <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
        <Message message="platform.settings.mfa.disable_title" />
      </Suspense>
    </p>
    <p className="text-xs text-muted-foreground">
      <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
        {offersPasskeys ? (
          <Message message="platform.settings.mfa.errors.disable_required" />
        ) : (
          <Message message="platform.settings.mfa.errors.disable_required_without_passkeys" />
        )}
      </Suspense>
    </p>
  </div>
);

const MfaStatusMessage = ({ status }: { status: PlatformMfaStatus }) => {
  const { passkey, recoveryCodeOnly } = confirmationFactorsOf(status);

  if (status.enabled && passkey) {
    return <Message message="platform.settings.mfa.status_both" />;
  }

  if (status.enabled) {
    return <Message message="platform.settings.mfa.status_authenticator" />;
  }

  if (passkey || recoveryCodeOnly) {
    return <Message message="platform.settings.mfa.status_passkey" />;
  }

  return <Message message="platform.settings.mfa.status_disabled" />;
};

const MfaStatusSummary = ({ status }: { status: PlatformMfaStatus }) => (
  <div className="grid gap-1">
    <p className="text-sm text-foreground">
      <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
        <MfaStatusMessage status={status} />
      </Suspense>
    </p>
    {status.required ? (
      <p className="text-xs text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
          <Message message="platform.settings.mfa.status_required" />
        </Suspense>
      </p>
    ) : null}
    {hasSecondFactor(confirmationFactorsOf(status)) ? (
      <p className="text-xs text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
          <Message
            message="platform.settings.mfa.remaining_recovery_codes"
            values={{ count: status.remainingRecoveryCodes }}
          />
        </Suspense>
      </p>
    ) : null}
  </div>
);

/**
 * The operator's own second factors: the authenticator app, which is turned
 * on, has its recovery codes replaced, and is turned off, and the passkeys,
 * which are added, named, and removed one by one, and replace the recovery
 * codes when there is no authenticator app to. The recovery codes stand in
 * for both, so whichever of them issues a batch shows it in the one place. The
 * passkeys are left out while the console cannot use them.
 */
export const MfaSettingsCard = ({
  locale,
  status,
  timeZone,
}: MfaSettingsCardProps) => {
  const factors = confirmationFactorsOf(status);

  return (
    <ConsoleSection.Root>
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
              <Message message="platform.settings.mfa.title" />
            </Suspense>
          </ConsoleSection.Title>
          <ConsoleSection.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
              <Message message="platform.settings.mfa.description" />
            </Suspense>
          </ConsoleSection.Description>
        </ConsoleSection.Heading>
      </ConsoleSection.Header>
      <MfaStatusSummary status={status} />

      <MfaSettingsOutcome.Root
        hasSecondFactor={hasSecondFactor(factors)}
        recoveryCodes={<MfaRecoveryCodes />}
      >
        <div className="grid gap-3">
          <h3 className="text-sm font-medium text-foreground">
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="platform.settings.mfa.authenticator_title" />
            </Suspense>
          </h3>
          {status.enabled ? (
            <>
              <MfaRegenerateForm />
              {status.required && !factors.passkey ? (
                <MfaDisableRequired offersPasskeys={status.passkeys !== null} />
              ) : (
                <MfaDisableForm keepsPasskeys={factors.passkey} />
              )}
            </>
          ) : (
            <MfaEnrollment.Root
              confirm={<MfaConfirmForm />}
              start={<MfaStartForm factors={factors} />}
            />
          )}
        </div>
        {status.passkeys ? (
          <PasskeySettings
            factors={factors}
            locale={locale}
            passkeys={status.passkeys}
            timeZone={timeZone}
          />
        ) : null}
      </MfaSettingsOutcome.Root>
    </ConsoleSection.Root>
  );
};
