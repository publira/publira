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

`Badge` takes the props of a `<span>` and the two below.

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `tone` | `"destructive" \| "info" \| "muted" \| "success" \| "warning"` | `"muted"` | The colour of the badge |
| `variant` | `"outline" \| "soft" \| "solid"` | `"soft"` | `soft` is a tinted box, `solid` a filled one, and `outline` a dot in the tone's colour beside the text, with no box around them |

`StatusChip` takes the props of `Badge` with `status` in place of `tone`, and `withIndicator`.

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `status` | the values of `tone` | `"muted"` | The colour of the chip |
| `withIndicator` | `boolean` | `true`, or `false` when `variant` is `"outline"` | Draw a dot before the text. The `outline` variant has a dot of its own |
