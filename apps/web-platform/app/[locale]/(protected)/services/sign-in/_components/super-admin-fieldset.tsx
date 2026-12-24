import { Fieldset } from "@publira/ui-components/fieldset";
import { FormMessage } from "@publira/ui-components/form-message";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { Message } from "#components/message";
import { verifyPlatformSession } from "#lib/auth-session";
import { isPlatformSuperAdmin } from "#lib/roles";

/**
 * Forms every operator may read and only a super admin may submit. For anyone
 * else the controls inside are disabled under a notice saying so. The API
 * refuses whatever this disables.
 */
export const SuperAdminFieldset = async ({
  children,
}: {
  children: ReactNode;
}) => {
  const { role } = await verifyPlatformSession();

  if (isPlatformSuperAdmin(role)) {
    return children;
  }

  return (
    <>
      <FormMessage variant="info">
        <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
          <Message message="platform.sign_in.super_admin_only" />
        </Suspense>
      </FormMessage>
      <Fieldset className="contents" disabled>
        {children}
      </Fieldset>
    </>
  );
};
