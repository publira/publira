import { HelpIcon } from "@publira/icons/help-icon";
import type { ReactElement, ReactNode } from "react";

import { LinkButton } from "../button/link-button";

export interface HelpLinkProps {
  /** The documentation of the screen the link belongs to. */
  href: string;
  /** The link's accessible name, naming that screen; it is not shown. */
  children: ReactNode;
}

/**
 * A question mark at the end of a screen's title row that opens the screen's
 * documentation.
 *
 * It opens a new tab, so the screen and whatever is typed on it stay open, and
 * sends no referrer, since a console's URL names the tenant and the record
 * being edited.
 */
export const HelpLink = ({ children, href }: HelpLinkProps): ReactElement => (
  <LinkButton
    href={href}
    rel="noreferrer"
    size="icon"
    target="_blank"
    variant="ghost"
  >
    <HelpIcon aria-hidden className="size-5 text-muted-foreground" />
    <span className="sr-only">{children}</span>
  </LinkButton>
);
