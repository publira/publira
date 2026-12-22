import { Menu } from "@base-ui/react/menu";
import { MegaphoneIcon, UserIcon } from "@publira/icons";
import { buttonVariants } from "@publira/ui-components/button";
import { cn } from "@publira/utils";
import type { JSX, ReactNode } from "react";

import { AccountMenuLinkItem } from "../account-menu";

/** A compact account menu for a public site's header. */
export const SiteLayoutUserMenu = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => <Menu.Root>{children}</Menu.Root>;

/**
 * The account menu's button. `children` is what it shows — the account's own
 * icon, for one — and a generic person glyph stands in when there is none.
 */
export const SiteLayoutUserMenuTrigger = ({
  "aria-label": ariaLabel,
  children,
}: {
  /** Names the account menu trigger, which shows only an icon. */
  "aria-label": string;
  children?: ReactNode;
}): JSX.Element => (
  <Menu.Trigger
    aria-label={ariaLabel}
    className={cn(
      buttonVariants({ size: "icon", variant: "ghost" }),
      "overflow-hidden data-popup-open:bg-muted"
    )}
  >
    {children ?? <UserIcon aria-hidden="true" className="size-4" />}
  </Menu.Trigger>
);

export const SiteLayoutUserMenuContent = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => (
  <Menu.Portal>
    <Menu.Positioner align="end" className="z-40 outline-hidden" sideOffset={8}>
      <Menu.Popup className="w-52 max-w-[calc(100vw-2rem)] origin-[var(--transform-origin)] rounded-surface border border-border bg-popover p-1.5 text-popover-foreground shadow-floating outline-hidden">
        <Menu.Group>{children}</Menu.Group>
      </Menu.Popup>
    </Menu.Positioner>
  </Menu.Portal>
);

/**
 * Who the menu belongs to, above the links out of it. It is a label rather
 * than an item: there is nothing here to activate, and the reader's own
 * details are what the links below lead to. What it labels is the group
 * `SiteLayoutUserMenuContent` puts around every item, because a screen reader
 * moves through a menu by its items and reads a group's label on entering it,
 * never the text beside the items.
 */
export const SiteLayoutUserMenuAccount = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => (
  <Menu.GroupLabel className="truncate px-3 py-2 text-sm font-medium text-foreground">
    {children}
  </Menu.GroupLabel>
);

export const SiteLayoutUserMenuMyPageLink = ({
  children,
  href,
}: {
  children: ReactNode;
  href: string;
}): JSX.Element => (
  <AccountMenuLinkItem href={href}>
    <UserIcon aria-hidden="true" className="size-4 text-muted-foreground" />
    {children}
  </AccountMenuLinkItem>
);

export const SiteLayoutUserMenuAnnouncementsLink = ({
  children,
  href,
}: {
  children: ReactNode;
  href: string;
}): JSX.Element => (
  <AccountMenuLinkItem href={href}>
    <MegaphoneIcon
      aria-hidden="true"
      className="size-4 text-muted-foreground"
    />
    {children}
  </AccountMenuLinkItem>
);
