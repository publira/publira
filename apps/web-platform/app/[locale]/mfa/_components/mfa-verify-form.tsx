import * as AuthScreen from "@publira/layouts/auth-screen";
import * as ActionForm from "@publira/ui-components/action-form";
import { LinkButton } from "@publira/ui-components/button";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import Link from "next/link";
import { Suspense } from "react";

import { Message } from "#components/message";
import { MfaCodeField } from "#components/mfa-code-field";
import type { MfaMethodName } from "#lib/mfa-challenge";

import { verifyMfaAction } from "../_lib/actions";
import * as MfaVerifyMethods from "./mfa-verify-methods";
import * as MfaVerifySteps from "./mfa-verify-steps";
import { PasskeyVerifyForm } from "./passkey-forms";

interface MfaVerifyFormProps {
  /** Whether the challenge has already been spent. */
  finished: boolean;
  /** The factors the operator holds, as the challenge reported them. */
  methods: readonly MfaMethodName[];
  /** Where the sign-in was heading before the second factor interrupted it. */
  nextPath: string;
}

const MfaPasskeyVerify = ({ passkeyOnly }: { passkeyOnly: boolean }) => (
  <>
    <AuthScreen.Note>
      <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
        <Message message="platform.auth.mfa.passkey_verify_description" />
      </Suspense>
    </AuthScreen.Note>

    <PasskeyVerifyForm>
      <Suspense fallback={<SkeletonButton className="w-32" />}>
        <ActionForm.Submit className="justify-self-start">
          <ActionForm.Idle>
            <Message message="platform.auth.mfa.passkey_verify_submit" />
          </ActionForm.Idle>
          <ActionForm.Pending>
            <Message message="platform.auth.mfa.passkey_waiting" />
          </ActionForm.Pending>
        </ActionForm.Submit>
      </Suspense>
    </PasskeyVerifyForm>

    <Suspense fallback={<SkeletonButton className="w-44" />}>
      <MfaVerifyMethods.Switch to="code">
        {passkeyOnly ? (
          <Message message="platform.auth.mfa.use_recovery_code_instead" />
        ) : (
          <Message message="platform.auth.mfa.use_code_instead" />
        )}
      </MfaVerifyMethods.Switch>
    </Suspense>
  </>
);

const MfaCodeVerify = ({ methods }: { methods: readonly MfaMethodName[] }) => {
  const passkey = methods.includes("passkey");
  // An operator whose only factor is a passkey has no authenticator to read a
  // code from, so the form asks for a recovery code by name. A challenge that
  // names no method at all predates them and keeps the form it always had.
  const recoveryOnly = passkey && !methods.includes("totp");

  return (
    <>
      <AuthScreen.Note>
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          {recoveryOnly ? (
            <Message message="platform.auth.mfa.verify_recovery_description" />
          ) : (
            <Message message="platform.auth.mfa.verify_description" />
          )}
        </Suspense>
      </AuthScreen.Note>

      <ActionForm.Root
        action={verifyMfaAction}
        className="grid gap-4"
        showSuccess={false}
      >
        <MfaVerifySteps.RecoveryCodeSpent />

        <MfaCodeField
          accepts={recoveryOnly ? "recovery" : "authenticator_or_recovery"}
        />

        <Suspense fallback={<SkeletonButton className="w-32" />}>
          <ActionForm.Submit className="justify-self-start">
            <ActionForm.Idle>
              <Message message="platform.auth.mfa.verify_submit" />
            </ActionForm.Idle>
            <ActionForm.Pending>
              <Message message="platform.auth.mfa.verify_submitting" />
            </ActionForm.Pending>
          </ActionForm.Submit>
        </Suspense>
      </ActionForm.Root>

      {passkey ? (
        <Suspense fallback={<SkeletonButton className="w-44" />}>
          <MfaVerifyMethods.Switch to="passkey">
            <Message message="platform.auth.mfa.use_passkey_instead" />
          </MfaVerifyMethods.Switch>
        </Suspense>
      ) : null}
    </>
  );
};

export const MfaVerifyForm = ({
  finished,
  methods,
  nextPath,
}: MfaVerifyFormProps) => (
  <MfaVerifySteps.Root
    finished={finished}
    nextPath={nextPath}
    spent={
      <AuthScreen.Body>
        <h2 className="font-medium text-foreground">
          <Suspense fallback={<SkeletonLine className="h-5 w-56" />}>
            <Message message="platform.auth.mfa.recovery_used_title" />
          </Suspense>
        </h2>
        <AuthScreen.Note>
          <MfaVerifySteps.RemainingRecoveryCodes />
        </AuthScreen.Note>
        <Suspense fallback={<SkeletonButton className="w-40" />}>
          <LinkButton
            className="justify-self-start"
            render={<Link href={nextPath} />}
          >
            <Message message="platform.auth.mfa.continue_to_console" />
          </LinkButton>
        </Suspense>
      </AuthScreen.Body>
    }
    verify={
      <>
        <AuthScreen.Body>
          <MfaVerifyMethods.Root
            code={<MfaCodeVerify methods={methods} />}
            passkey={
              methods.includes("passkey") ? (
                <MfaPasskeyVerify passkeyOnly={!methods.includes("totp")} />
              ) : null
            }
          />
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
    }
  />
);
