import { FormMessage } from "@publira/ui-components/form-message";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "./message";

/** Tells a platform auditor which roles may change the forms below it. */
export const PlatformOperatorNotice = () => (
  <FormMessage variant="info">
    <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
      <Message message="platform.common.operator_only" />
    </Suspense>
  </FormMessage>
);
