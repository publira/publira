# Skeleton

The components used to show a loading state.

## Usage

```tsx
import {
  Skeleton,
  SkeletonCard,
  SkeletonText,
} from "@publira/ui-components/skeleton";

export default function Example() {
  return (
    <div className="grid gap-4">
      <Skeleton className="h-5 w-48" />
      <SkeletonText lines={3} />
      <SkeletonCard />
    </div>
  );
}
```

### Use `SkeletonLine` inline

`SkeletonLine` is the `<span>` to use where the `<Suspense>` fallback sits inside a heading or a row of buttons.

```tsx
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

<AdminPageTitle>
  <Suspense fallback={<SkeletonLine className="h-7 w-64" />}>
    <EditLabelTitle searchParams={searchParams} />
  </Suspense>
</AdminPageTitle>;
```

### Use `SkeletonButton` for a control whose label loads

A button or a link whose label is a catalog string is not rendered until the label is there: the `<Suspense>` boundary goes around the whole control, and `SkeletonButton` stands in for it. `size` takes the button's sizes (`sm`, `md`, `lg`, `icon`, `md` when omitted), and the skeleton takes that button's height at every pointer type and its corner radius. The width comes from the call site, such as `w-full` for a full-width button.

```tsx
import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

<Suspense fallback={<SkeletonButton className="w-24" size="sm" />}>
  <ActionForm.Submit size="sm">
    <Message message="admin.settings.save" />
  </ActionForm.Submit>
</Suspense>;
```

A text link falls back to a `SkeletonLine` in place of the whole link.

## Subpath import

```tsx
import {
  Skeleton,
  SkeletonButton,
  SkeletonCard,
  SkeletonLine,
  SkeletonText,
} from "@publira/ui-components/skeleton";
```

## Props

| Component | Element | Props |
| --- | --- | --- |
| `Skeleton` | `<div>` | those of a `<div>` |
| `SkeletonLine` | `<span>` | those of a `<span>` |
| `SkeletonButton` | `<span>` | `size`, `"sm"`, `"md"`, `"lg"`, or `"icon"` (default `"md"`), and those of a `<span>` |
| `SkeletonText` | `<div>` | `lines`, how many lines to draw (default `3`), the last one shorter than the rest, and those of a `<div>` |
| `SkeletonCard` | `<div>` | those of a `<div>` |

`Skeleton`, `SkeletonLine`, and `SkeletonButton` are always `aria-hidden`, and so is every placeholder inside `SkeletonText` and `SkeletonCard`.
