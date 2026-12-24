import { Fieldset } from "@publira/ui-components/fieldset";
import { FormMessage } from "@publira/ui-components/form-message";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { Message } from "#components/message";
import { verifyPlatformSession } from "#lib/auth-session";
import { hasPlatformWriteRole } from "#lib/roles";

/**
 * Forms a platform auditor may read but not submit. For an operator or a super
 * admin they are left as they are; for an auditor every control inside is
 * disabled by a disabled {@link Fieldset}, links excepted, under a notice
 * naming the roles that may change them: a bare `<fieldset>` would leave a
 * checkbox, which Base UI renders as a `<span>`, still clickable. The fieldset
 * lays out as its children would, so the screen keeps its shape either way.
 * The API refuses whatever this disables.
 */
export const PlatformOperatorFieldset = async ({
  children,
}: {
  children: ReactNode;
}) => {
  const { role } = await verifyPlatformSession();

  if (hasPlatformWriteRole(role)) {
    return children;
  }

  return (
    <>
      <FormMessage variant="destructive">
        <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
          <Message message="platform.storage.operator_only" />
        </Suspense>
      </FormMessage>
      <Fieldset className="contents" disabled>
        {children}
      </Fieldset>
    </>
  );
};
