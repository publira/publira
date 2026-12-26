# ProviderEnabled

Whether a provider is turned on, and the settings it requires once it is.

## Usage

```tsx
import * as Field from "@publira/ui-components/field";
import * as ProviderEnabled from "@publira/ui-components/provider-enabled";

export const Example = () => (
  <ProviderEnabled.Root initialEnabled={false}>
    <ProviderEnabled.Checkbox>Enable</ProviderEnabled.Checkbox>
    <Field.Root>
      <ProviderEnabled.RequiredLabel>Domain</ProviderEnabled.RequiredLabel>
      <Field.Content>
        <ProviderEnabled.RequiredInput name="domain" />
      </Field.Content>
    </Field.Root>
  </ProviderEnabled.Root>
);
```

## Subpath import

```tsx
import * as ProviderEnabled from "@publira/ui-components/provider-enabled";
```

## Props

`ProviderEnabled.Root` takes `initialEnabled`, read once per mount, so key it by the saved settings. `ProviderEnabled.Checkbox` names itself with its `children` and posts `name`, which defaults to `enabled`; a form that turns several providers on gives each its own. `ProviderEnabled.RequiredLabel` and `ProviderEnabled.RequiredInput` are marked required while the provider is on; the input takes the props of [Input](../input) except `required`.

## Hooks

- `ProviderEnabled.useState()` - `enabled` and `setEnabled`, for a control of its own
