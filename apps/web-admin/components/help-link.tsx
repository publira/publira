import { ExternalLinkIcon } from "@publira/icons";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import type { JSX } from "react";
import { Suspense } from "react";

import { Message } from "#components/message";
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

const HelpLinkAnchor = async ({
  screen,
  topic,
}: HelpLinkProps): Promise<JSX.Element> => {
  const [t, locale] = await Promise.all([getMessages(), getLocale()]);

  // A new tab, so the screen and whatever is typed on it stay open. No
  // referrer: the console's URL names the tenant and the record being edited.
  return (
    <a
      aria-label={t("admin.help.link_label", { screen: t(screen) })}
      className="inline-flex items-center gap-1 justify-self-start text-sm text-primary underline-offset-4 hover:underline"
      href={helpUrl(topic, locale)}
      rel="noreferrer"
      target="_blank"
    >
      <Message message="admin.help.link" />
      <ExternalLinkIcon aria-hidden className="size-3.5" />
    </a>
  );
};

/**
 * The screen's Help link, under its title in the page header, opening the
 * documentation of the task the screen is for.
 */
export const HelpLink = (props: HelpLinkProps): JSX.Element => (
  <Suspense fallback={<SkeletonLine className="h-5 w-12" />}>
    <HelpLinkAnchor {...props} />
  </Suspense>
);
