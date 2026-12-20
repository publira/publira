import { toIntlLocale } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";

import { StorefrontCatalogProvider } from "#components/storefront-messages-context";

import { loadStorefrontClientMessages } from "./messages";

export const renderWithClientMessages = async (
  ui: ReactNode,
  locale: Locale = "en"
) => {
  const messages = await loadStorefrontClientMessages(locale);

  return render(ui, {
    wrapper: ({ children }) => (
      <StorefrontCatalogProvider
        locale={toIntlLocale(locale)}
        messages={messages}
      >
        {children}
      </StorefrontCatalogProvider>
    ),
  });
};
