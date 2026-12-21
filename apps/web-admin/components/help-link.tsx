import { HelpIcon } from "@publira/icons";
import { LinkButton } from "@publira/ui-components/button";
import { SkeletonButton } from "@publira/ui-components/skeleton";
import type { JSX } from "react";
import { Suspense } from "react";

import type { AdminMessageKey } from "#components/message";
import { getMessages } from "#lib/get-messages";
import { helpUrl } from "#lib/help";
import type { HelpTopic } from "#lib/help";
import { getLocale } from "#lib/locale";

interface HelpLinkProps {
  /** The screen's title, which names it in the link's accessible name. */
  screen: AdminMessageKey;
  topic: HelpTopic;
}

const HelpLinkButton = async ({
  screen,
  topic,
}: HelpLinkProps): Promise<JSX.Element> => {
  const [t, locale] = await Promise.all([getMessages(), getLocale()]);

  // A new tab, so the screen and whatever is typed on it stay open. No
  // referrer: the console's URL names the tenant and the record being edited.
  return (
    <LinkButton
      aria-label={t("admin.help.link_label", { screen: t(screen) })}
      href={helpUrl(topic, locale)}
      rel="noreferrer"
      size="icon"
      target="_blank"
      variant="ghost"
    >
      <HelpIcon aria-hidden className="size-5 text-muted-foreground" />
    </LinkButton>
  );
};

/**
 * The screen's Help link, beside its title, opening the documentation of the
 * task the screen is for.
 */
export const HelpLink = (props: HelpLinkProps): JSX.Element => (
  <Suspense fallback={<SkeletonButton size="icon" />}>
    <HelpLinkButton {...props} />
  </Suspense>
);
