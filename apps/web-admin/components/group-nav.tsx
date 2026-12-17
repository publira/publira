import { LinkButton } from "@publira/ui-components/button";
import Link from "next/link";
import type { ReactNode } from "react";

/**
 * A row of links between the views of one screen — a report by day or by
 * series, a list by the kind of its lines, the tabs of one record's editor —
 * named as navigation, with the open view marked as the current page.
 */
const GroupNav = ({
  "aria-label": label,
  children,
}: {
  "aria-label": string;
  children: ReactNode;
}) => (
  <nav aria-label={label} className="flex flex-wrap gap-2">
    {children}
  </nav>
);

/**
 * `sm` for a row that reads one screen another way; a row of tabs that names
 * the screen itself takes `md`, the size of the page's other buttons.
 */
const GroupNavLink = ({
  children,
  current,
  href,
  size = "sm",
}: {
  children: ReactNode;
  current: boolean;
  href: string;
  size?: "md" | "sm";
}) => (
  <LinkButton
    aria-current={current ? "page" : undefined}
    render={<Link href={href} scroll={false} />}
    size={size}
    variant={current ? "default" : "outline"}
  >
    {children}
  </LinkButton>
);

export { GroupNav as Root, GroupNavLink as Link };
