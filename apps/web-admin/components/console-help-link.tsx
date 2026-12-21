import { formatRichMessage } from "@publira/intl/react";
import { HelpLink } from "@publira/ui-components/help-link";
import type { JSX, ReactNode } from "react";

import { getMessages } from "#lib/get-messages";
import { documentationUrl } from "#lib/help";
import type { DocumentationPath } from "#lib/help";
import { getLocale } from "#lib/locale";

interface ConsoleHelpLinkProps {
  /** The page of the documentation that covers the screen, and its section. */
  href: DocumentationPath;
  /** The screen's title, which the link's accessible name names. */
  children: ReactNode;
}

/**
 * A screen's Help link, leading to its documentation in the console's display
 * language and for the release this build is.
 */
export const ConsoleHelpLink = async ({
  children,
  href,
}: ConsoleHelpLinkProps): Promise<JSX.Element> => {
  const [t, locale] = await Promise.all([getMessages(), getLocale()]);

  return (
    <HelpLink href={documentationUrl(href, locale)}>
      {formatRichMessage(t, "admin.help.link_label", {
        screen: () => children,
      })}
    </HelpLink>
  );
};
