import type { JSX, ReactNode } from "react";

import { ConsoleLayoutClient } from "./console-layout-client";

export const ConsoleLayout = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => <ConsoleLayoutClient>{children}</ConsoleLayoutClient>;

/**
 * The console's main column. It clips what runs past its width rather than
 * hiding it: a hidden overflow makes `<main>` a scroll container of its own,
 * which holds a `sticky` element inside it, such as a form's save bar, to
 * `<main>` rather than to the window it scrolls in.
 */
export const ConsoleLayoutMain = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => <main className="flex-1 overflow-x-clip">{children}</main>;

export const ConsoleLayoutContent = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => (
  <div className="flex min-w-0 flex-1 flex-col">{children}</div>
);
