import { Menu } from "@base-ui/react/menu";
import { LogoutIcon } from "@publira/icons";
import { cn } from "@publira/utils";
import Link from "next/link";
import type { JSX, ReactNode } from "react";

const itemClassName = cn(
  "flex w-full cursor-default items-center gap-2 rounded-control px-3 py-2 text-left text-sm text-foreground outline-hidden select-none data-highlighted:bg-muted data-highlighted:text-foreground pointer-coarse:py-3"
);

export const AccountMenuLinkItem = ({
  children,
  href,
}: {
  children: ReactNode;
  href: string;
}): JSX.Element => (
  <Menu.LinkItem
    className={itemClassName}
    closeOnClick
    render={<Link href={href} />}
  >
    {children}
  </Menu.LinkItem>
);

export const AccountMenuSeparator = (): JSX.Element => (
  <Menu.Separator className="my-1.5 h-px bg-border" />
);

export const AccountMenuLogout = ({
  action,
  children,
}: {
  action: (formData: FormData) => void | Promise<void>;
  children: ReactNode;
}): JSX.Element => <form action={action}>{children}</form>;

/**
 * The sign-out control itself, so the caller writes its accessible name and its
 * visible label on the button rather than handing them to the form around it.
 */
export const AccountMenuLogoutButton = ({
  "aria-label": ariaLabel,
  children,
}: {
  "aria-label"?: string;
  children: ReactNode;
}): JSX.Element => (
  // The item stays mounted through the submit: closing the menu on click would
  // unmount the form the Action is submitting.
  <Menu.Item
    className={itemClassName}
    closeOnClick={false}
    nativeButton
    render={<button aria-label={ariaLabel} type="submit" />}
  >
    <LogoutIcon aria-hidden="true" className="size-4 text-muted-foreground" />
    {children}
  </Menu.Item>
);
