# Button / LinkButton

The basic button components, implemented on top of [Base UI Button](https://base-ui.com/r/components/button).

## Usage

### Button

```tsx
import { Button } from "@publira/ui-components/button";

export default function Example() {
  return <Button>Click me</Button>;
}
```

### LinkButton

```tsx
import { LinkButton } from "@publira/ui-components/button";

export default function Example() {
  return <LinkButton href="/path">Go to page</LinkButton>;
}
```

## Subpath import

```tsx
import { Button, LinkButton } from "@publira/ui-components/button";
```

## Variants

| `variant` | What it is for |
| --- | --- |
| `default` | The primary action of a console screen, filled in Ai |
| `secondary` | The reading action on the storefront, filled in Shu |
| `ink` | A filled action that is neither of those |
| `outline` | A secondary action, on the control outline over the card fill |
| `ghost` | An action that carries no box until it is hovered |
| `link` | An action that reads as a link |
| `destructive` | A destructive action, outlined in crimson |
| `destructiveFilled` | The confirming button inside a `ConfirmDialog` |

`Button` and `LinkButton` carry the variant they are drawn in as `data-variant`, so a test can tell which action a screen fills without reading its classes.

`size` is `sm`, `md` (the default), `lg`, or `icon`. Where the pointer is coarse, every size is 44px tall (`icon` is 44px square). `SkeletonButton` in `@publira/ui-components/skeleton` takes the same sizes, and stands in for a button while its label loads.

An icon-only button is `ghost`, and `outline` only when it floats over artwork or sits on a dark surface, where it needs a backing to be seen.

## Props

Follows the props of Base UI Button. See the [Base UI Button documentation](https://base-ui.com/r/components/button) for details.
