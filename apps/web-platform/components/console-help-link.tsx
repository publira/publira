import { formatRichMessage } from "@publira/intl/react";
import { HelpLink } from "@publira/ui-components/help-link";
import type { JSX, ReactNode } from "react";

import { getMessages } from "#lib/get-messages";
import { documentationUrl, readHelpLinkPolicy } from "#lib/help";
import type { DocumentationPath } from "#lib/help";
import { getLocale } from "#lib/locale";

interface ConsoleHelpLinkProps {
  /** The page of the documentation that covers the screen, and its section. */
  href: DocumentationPath;
  /** The screen's title, which the link's accessible name names. */
  children: ReactNode;
}

/**
 * A screen's Help link, leading where the installation's Help policy sends it,
 * in the console's display language and for the release this build is.
 *
 * It renders nothing while there is no policy to follow, before the platform
 * is set up or when the policy cannot be read, and nothing when the policy
 * turns Help off.
 */
export const ConsoleHelpLink = async ({
  children,
  href,
}: ConsoleHelpLinkProps): Promise<JSX.Element | null> => {
  const [policy, t, locale] = await Promise.all([
    readHelpLinkPolicy(),
    getMessages(),
    getLocale(),
  ]);

  const url = policy && documentationUrl(href, locale, policy);

  if (!url) {
    return null;
  }

  return (
    <HelpLink href={url}>
      {formatRichMessage(t, "platform.help_links.link_label", {
        screen: () => children,
      })}
    </HelpLink>
  );
};
