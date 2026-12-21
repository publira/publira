import * as AuthScreen from "@publira/layouts/auth-screen";
import * as ActionForm from "@publira/ui-components/action-form";
import { LinkButton } from "@publira/ui-components/button";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import Link from "next/link";
import { Suspense } from "react";

import { Message } from "#components/message";
import { MfaCodeField } from "#components/mfa-code-field";

import { verifyMfaAction } from "../_lib/actions";
import * as MfaVerifySteps from "./mfa-verify-steps";

interface MfaVerifyFormProps {
  /** Whether the challenge has already been spent. */
  finished: boolean;
  /** Where the sign-in was heading before the second factor interrupted it. */
  nextPath: string;
}

export const MfaVerifyForm = ({ finished, nextPath }: MfaVerifyFormProps) => (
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
          <AuthScreen.Note>
            <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
              <Message message="platform.auth.mfa.verify_description" />
            </Suspense>
          </AuthScreen.Note>

          <ActionForm.Root
            action={verifyMfaAction}
            className="grid gap-4"
            showSuccess={false}
          >
            <MfaVerifySteps.RecoveryCodeSpent />

            <MfaCodeField allowRecoveryCode />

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
