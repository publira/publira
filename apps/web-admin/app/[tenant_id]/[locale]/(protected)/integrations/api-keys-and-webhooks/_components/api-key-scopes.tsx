import { StatusChip } from "@publira/ui-components/badge";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import type { ApiKeyItem } from "#lib/api-keys";

import { ApiKeyScopeLabel } from "./api-key-scope-label";

/**
 * A chip for each scope a key holds. One a newer server added is named as
 * unknown, with its number, so the key is not listed as able to do less than
 * it can.
 */
export const ApiKeyScopes = ({
  scopes,
  unknownScopes,
}: Pick<ApiKeyItem, "scopes" | "unknownScopes">) => (
  <span className="flex flex-wrap gap-1">
    {scopes.map((scope) => (
      <StatusChip key={scope} status="muted" withIndicator={false}>
        <Suspense fallback={<SkeletonLine className="h-4 w-14" />}>
          <ApiKeyScopeLabel scope={scope} />
        </Suspense>
      </StatusChip>
    ))}
    {unknownScopes.map((scope) => (
      <StatusChip key={`unknown-${scope}`} status="muted" withIndicator={false}>
        <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
          <Message
            message="admin.settings.api_keys.scopes.unknown_label"
            values={{ number: String(scope) }}
          />
        </Suspense>
      </StatusChip>
    ))}
  </span>
);
