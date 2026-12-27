# FormMessage

A component that displays a message within a form, such as an error, a warning, or a success notice.

## Usage

```tsx
import { FormMessage } from "@publira/ui-components/form-message";

export default function Example() {
  return <FormMessage>This is a form message</FormMessage>;
}
```

A message that arrives on a screen already showing, such as the answer to a submission, goes in a `FormMessageRegion` instead: a live region rendered before there is a message, so that a screen reader announces the message when it arrives. Empty, it takes no space.

```tsx
import { FormMessageRegion } from "@publira/ui-components/form-message";

<FormMessageRegion variant="destructive">
  {state?.ok === false ? state.message : null}
</FormMessageRegion>;
```

## Subpath import

```tsx
import {
  FormMessage,
  FormMessageRegion,
} from "@publira/ui-components/form-message";
```

## Props

`variant` is `"destructive"`, `"info"`, `"success"`, or `"warning"`, and `"info"` when omitted. It sets the colour of the message and the icon before it.

`FormMessage` takes `variant` and the props of a `<p>` except `role`, which is always `status`. `FormMessageRegion` takes the message as `children`, `variant`, and `className`, which styles the message rather than the region; `null`, `false`, `undefined`, and `""` leave the region empty.
