import { Menu } from "@base-ui/react/menu";
import { SettingsIcon, UserIcon } from "@publira/icons";
import { StatusChip } from "@publira/ui-components/badge";
import type { JSX, ReactNode } from "react";

import { AccountMenuLinkItem } from "../../account-menu";

export const ConsoleUserMenu = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => <Menu.Root>{children}</Menu.Root>;

export const ConsoleUserMenuTrigger = ({
  "aria-label": ariaLabel,
  children,
}: {
  /** Names the account menu trigger, which shows only an initial or an icon. */
  "aria-label": string;
  children?: ReactNode;
}): JSX.Element => (
  <Menu.Trigger
    aria-label={ariaLabel}
    className="inline-flex size-9 items-center justify-center rounded-control border border-input text-sm font-medium text-foreground transition-colors duration-state ease-state hover:bg-muted data-popup-open:bg-muted pointer-coarse:size-11"
  >
    {children ?? (
      <UserIcon aria-hidden="true" className="size-4 text-foreground" />
    )}
  </Menu.Trigger>
);

export const ConsoleUserMenuInitial = ({
  children,
}: {
  children: string;
}): string | null => {
  const [initial] = [...children.trim()];

  return initial ? initial.toUpperCase() : null;
};

/**
 * Fixed, like the sticky console header its trigger sits in, so the menu does
 * not trail its trigger by a frame while the page scrolls.
 */
export const ConsoleUserMenuContent = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => (
  <Menu.Portal>
    <Menu.Positioner
      align="end"
      className="z-40 outline-hidden"
      positionMethod="fixed"
      sideOffset={8}
    >
      <Menu.Popup className="w-64 max-w-[calc(100vw-2rem)] origin-[var(--transform-origin)] rounded-surface border border-border bg-popover p-1.5 text-popover-foreground shadow-floating outline-hidden">
        <Menu.Group>{children}</Menu.Group>
      </Menu.Popup>
    </Menu.Positioner>
  </Menu.Portal>
);

/**
 * Who the menu belongs to. It labels the group `ConsoleUserMenuContent` puts
 * around every item, because a screen reader moves through a menu by its items
 * and reads a group's label on entering it, never the text beside the items.
 */
export const ConsoleUserMenuIdentity = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => (
  <Menu.GroupLabel className="grid justify-items-start gap-1 px-3 py-2">
    {children}
  </Menu.GroupLabel>
);

export const ConsoleUserMenuName = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => (
  <p className="max-w-full truncate text-sm font-medium text-foreground">
    {children}
  </p>
);

export const ConsoleUserMenuPublicId = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => (
  <p className="max-w-full truncate text-xs text-muted-foreground">
    {children}
  </p>
);

export const ConsoleUserMenuRole = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => <StatusChip status="info">{children}</StatusChip>;

export const ConsoleUserMenuAccountLink = ({
  children,
  href,
}: {
  children: ReactNode;
  href: string;
}): JSX.Element => (
  <AccountMenuLinkItem href={href}>
    <SettingsIcon aria-hidden="true" className="size-4 text-muted-foreground" />
    {children}
  </AccountMenuLinkItem>
);
