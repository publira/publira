# ProviderCredential

One credential the chosen provider declares. A stored secret is shown only as its masked hint until it is replaced, and any other value is edited in place.

It is rendered inside a [ProviderEnabled](../provider-enabled), which decides whether an unstored required credential has to be entered, and an [ActionForm](../action-form), whose successful save puts a secret back behind its hint.

## Usage

```tsx
import * as ProviderCredential from "@publira/ui-components/provider-credential";

export const Example = () => (
  <ProviderCredential.Root
    configured
    hint="ab••••yz"
    name="webhook_token"
    required
  >
    <ProviderCredential.Label>Webhook token</ProviderCredential.Label>
    <ProviderCredential.While mode="keep">
      <ProviderCredential.Hint />
      <ProviderCredential.ModeButton mode="replace">
        Change
      </ProviderCredential.ModeButton>
    </ProviderCredential.While>
    <ProviderCredential.While mode="replace">
      <ProviderCredential.SecretInput />
      <ProviderCredential.ModeButton mode="keep">
        Undo change
      </ProviderCredential.ModeButton>
    </ProviderCredential.While>
  </ProviderCredential.Root>
);
```

## Subpath import

```tsx
import * as ProviderCredential from "@publira/ui-components/provider-credential";
```

## Props

`ProviderCredential.Root` takes the field's `name` as the provider declares it, whether it is `required`, whether a value is `configured`, and its `hint`. It posts `credential_<name>`, `credential_<name>_mode` (`keep`, `replace`, or `clear`), and `credential_<name>_configured`, which `toProviderCredentialUpdates` of `@publira/utils/provider-credential-form` reads back.

`ProviderCredential.While` renders its children in one `mode`, and `ProviderCredential.ModeButton` switches to one. `ProviderCredential.SecretInput` is the box for a new secret. `ProviderCredential.TextInput` is for a value that is not secret: it shows the stored one, and emptying it clears it.
