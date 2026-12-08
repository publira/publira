# Badge

A component for status indicators and supplementary labels.

## Usage

```tsx
import { Badge, StatusChip } from "@publira/ui-components/badge";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";

export default function Example() {
  return (
    <div className="flex gap-2">
      <Badge tone="muted" variant="outline">
        <Suspense fallback={<SkeletonLine className="h-3 w-12" />}>
          <Message message="admin.settings.theme.tabs.preview" />
        </Suspense>
      </Badge>
      <StatusChip status="success">
        <Suspense fallback={<SkeletonLine className="h-3 w-12" />}>
          <Message message="admin.subscription_plans.status.published" />
        </Suspense>
      </StatusChip>
    </div>
  );
}
```

## Subpath import

```tsx
import { Badge, StatusChip } from "@publira/ui-components/badge";
```

## Props

See the implementation for the props of Badge and StatusChip.
