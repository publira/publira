import { Message } from "#components/message";
import type { ApiKeyScopeValue } from "#lib/api-keys";

export const ApiKeyScopeLabel = ({ scope }: { scope: ApiKeyScopeValue }) => {
  switch (scope) {
    case "catalog": {
      return <Message message="admin.settings.api_keys.scopes.catalog_label" />;
    }

    case "purchases": {
      return (
        <Message message="admin.settings.api_keys.scopes.purchases_label" />
      );
    }

    case "catalog_write": {
      return (
        <Message message="admin.settings.api_keys.scopes.catalog_write_label" />
      );
    }

    default: {
      return null;
    }
  }
};
