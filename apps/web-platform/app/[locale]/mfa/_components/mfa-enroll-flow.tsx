import * as AuthScreen from "@publira/layouts/auth-screen";
import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import Link from "next/link";
import { Suspense } from "react";

import { Message } from "#components/message";
import { MfaCodeField } from "#components/mfa-code-field";
import * as MfaEnrollment from "#components/mfa-enrollment";
import { MfaEnrollmentSecret } from "#components/mfa-enrollment-secret";
import { MfaRecoveryCodes } from "#components/mfa-recovery-codes";

import {
  confirmMfaEnrollmentAction,
  startMfaEnrollmentAction,
} from "../_lib/actions";
import * as MfaEnrollSteps from "./mfa-enroll-steps";
import { PasskeyEnrollForm } from "./passkey-forms";

interface MfaEnrollFlowProps {
  /** Whether the challenge has already been spent. */
  finished: boolean;
  /** Where the sign-in was heading before the policy held it for an enrollment. */
  nextPath: string;
}

/**
 * Starting is a submission rather than something the page does while it
 * renders, because it mints and stores a secret.
 *
 * A passkey is offered beside it. It needs no second step of its own: the
 * browser's prompt is the whole of it, and its answer is the one confirming
 * an authenticator gives, so it goes straight on to the recovery codes.
 */
const MfaEnrollStart = () => (
  <>
    <AuthScreen.Body>
      <h2 className="font-medium text-foreground">
        <Suspense fallback={<SkeletonLine className="h-5 w-56" />}>
          <Message message="platform.auth.mfa.enroll_required_title" />
        </Suspense>
      </h2>
      <AuthScreen.Note>
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <Message message="platform.auth.mfa.enroll_required_description" />
        </Suspense>
      </AuthScreen.Note>

      <ActionForm.Root
        action={startMfaEnrollmentAction}
        className="grid gap-4"
        showSuccess={false}
      >
        <MfaEnrollment.Started />

        <Suspense fallback={<SkeletonButton className="w-40" />}>
          <ActionForm.Submit className="justify-self-start">
            <ActionForm.Idle>
              <Message message="platform.auth.mfa.enroll_start" />
            </ActionForm.Idle>
            <ActionForm.Pending>
              <Message message="platform.auth.mfa.enroll_starting" />
            </ActionForm.Pending>
          </ActionForm.Submit>
        </Suspense>
      </ActionForm.Root>

      <PasskeyEnrollForm>
        <MfaEnrollSteps.Confirmed />

        <Suspense fallback={<SkeletonButton className="w-40" />}>
          <ActionForm.Submit className="justify-self-start" variant="outline">
            <ActionForm.Idle>
              <Message message="platform.auth.mfa.passkey_enroll_submit" />
            </ActionForm.Idle>
            <ActionForm.Pending>
              <Message message="platform.auth.mfa.passkey_waiting" />
            </ActionForm.Pending>
          </ActionForm.Submit>
        </Suspense>
      </PasskeyEnrollForm>
    </AuthScreen.Body>

    <AuthScreen.Footer>
      <p>
        <Suspense fallback={<SkeletonLine className="h-4 w-36" />}>
          <Link
            className="text-primary underline underline-offset-4"
            href="/login"
          >
            <Message message="platform.auth.mfa.back_to_login" />
          </Link>
        </Suspense>
      </p>
    </AuthScreen.Footer>
  </>
);

const MfaEnrollConfirm = () => (
  <AuthScreen.Body>
    <MfaEnrollmentSecret />

    <ActionForm.Root
      action={confirmMfaEnrollmentAction}
      className="grid gap-4"
      showSuccess={false}
    >
      <MfaEnrollSteps.Confirmed />

      <MfaCodeField accepts="authenticator" />

      <Suspense fallback={<SkeletonButton className="w-40" />}>
        <ActionForm.Submit className="justify-self-start">
          <ActionForm.Idle>
            <Message message="platform.auth.mfa.enroll_confirm_submit" />
          </ActionForm.Idle>
          <ActionForm.Pending>
            <Message message="platform.auth.mfa.enroll_confirm_submitting" />
          </ActionForm.Pending>
        </ActionForm.Submit>
      </Suspense>
    </ActionForm.Root>
  </AuthScreen.Body>
);

/**
 * The enrollment the platform policy requires of an operator before it will
 * finish their sign-in: start, scan, confirm, and keep the recovery codes.
 */
export const MfaEnrollFlow = ({ finished, nextPath }: MfaEnrollFlowProps) => (
  <MfaEnrollSteps.Root
    finished={finished}
    nextPath={nextPath}
    done={
      <AuthScreen.Body>
        <MfaRecoveryCodes />
        <Suspense fallback={<SkeletonButton className="w-40" />}>
          <MfaEnrollSteps.DoneLink
            nextPath={nextPath}
            signedIn={
              <Message message="platform.auth.mfa.continue_to_console" />
            }
            signedOut={<Message message="platform.auth.mfa.back_to_login" />}
          />
        </Suspense>
      </AuthScreen.Body>
    }
    enroll={
      <MfaEnrollment.Root
        confirm={<MfaEnrollConfirm />}
        start={<MfaEnrollStart />}
      />
    }
  />
);
