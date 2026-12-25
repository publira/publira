# ProviderChoice

The provider a settings form is for, chosen from the ones the server registers. The choice decides whose credential fields and webhook URL the form shows.

## Usage

```tsx
import { FormMessage } from "@publira/ui-components/form-message";
import * as ProviderChoice from "@publira/ui-components/provider-choice";

export const Example = () => (
  <ProviderChoice.Root credentialsProvider="ses" initialProvider="ses">
    <ProviderChoice.Select
      providers={[
        { displayName: "Amazon SES", id: "ses" },
        { displayName: "SendGrid", id: "sendgrid" },
      ]}
    />
    <ProviderChoice.ChangeNotice>
      <FormMessage variant="warning">
        Saving deletes the credentials stored for Amazon SES.
      </FormMessage>
    </ProviderChoice.ChangeNotice>
    <ProviderChoice.Panel provider="ses">…</ProviderChoice.Panel>
    <ProviderChoice.Panel provider="sendgrid">…</ProviderChoice.Panel>
  </ProviderChoice.Root>
);
```

## Subpath import

```tsx
import * as ProviderChoice from "@publira/ui-components/provider-choice";
```

## Props

`ProviderChoice.Root` takes the `initialProvider` and `credentialsProvider`, the provider whose credentials are stored, or an empty string. It reads both once per mount, so key it by the saved settings. `ProviderChoice.Select` posts the choice as `provider`. `ProviderChoice.Panel` renders its children while its `provider` is chosen, and `ProviderChoice.ChangeNotice` while the choice is not `credentialsProvider`.
