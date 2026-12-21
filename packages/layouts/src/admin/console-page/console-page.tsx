import { cn } from "@publira/utils";
import type { JSX, ReactNode } from "react";

/**
 * Compound page scaffold for the admin / platform consoles.
 *
 * A console page is a workbench: a heading, then the table or the form the
 * screen is for. The header is a plain row rather than a surface of its own,
 * so nothing is wrapped around either.
 *
 * Composed rather than prop-driven so any slot can hold a `<Suspense>`
 * boundary: URL-dependent headings stream on their own while the rest of the
 * chrome stays in the static shell.
 *
 * ```tsx
 * <ConsolePage.Root>
 *   <ConsolePage.Header>
 *     <ConsolePage.Heading>
 *       <ConsolePage.Context>Series SR01</ConsolePage.Context>
 *       <ConsolePage.TitleRow>
 *         <ConsolePage.Title>Title</ConsolePage.Title>
 *         {help}
 *       </ConsolePage.TitleRow>
 *       <ConsolePage.Description>Description</ConsolePage.Description>
 *     </ConsolePage.Heading>
 *     <ConsolePage.Actions>{actions}</ConsolePage.Actions>
 *   </ConsolePage.Header>
 *   <ConsolePage.Content>{children}</ConsolePage.Content>
 * </ConsolePage.Root>
 * ```
 */
export const ConsolePage = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => (
  <section className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-6 sm:px-6 lg:px-8">
    {children}
  </section>
);

export const ConsolePageHeader = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => (
  <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
    {children}
  </header>
);

export const ConsolePageHeading = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => (
  <div className="grid min-w-0 gap-1 sm:flex-1">{children}</div>
);

/**
 * What the screen below is part of, when the reader needs it to place the page
 * — the series an episode form belongs to, say. Secondary text in a sentence,
 * not a label above the heading: a page whose title says enough on its own
 * leaves this out.
 */
export const ConsolePageContext = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => <p className="text-sm text-muted-foreground">{children}</p>;

/**
 * The title with what stands in its row, such as a Help link: a row, so the
 * control is read as part of the heading and not of the description below,
 * and spread across the heading, so a control used now and then sits at the
 * row's far end in the same place on every screen instead of wherever the
 * title happens to end.
 */
export const ConsolePageTitleRow = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => (
  <div className="flex items-center justify-between gap-2">{children}</div>
);

export const ConsolePageTitle = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => (
  <h1 className="text-2xl font-semibold text-foreground">{children}</h1>
);

export const ConsolePageDescription = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => (
  <p className="max-w-3xl text-sm text-muted-foreground">{children}</p>
);

export const ConsolePageActions = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => (
  <div className="flex flex-wrap items-center gap-2 sm:shrink-0 sm:justify-end">
    {children}
  </div>
);

export const ConsolePageContent = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}): JSX.Element => (
  <div className={cn("grid gap-6", className)}>{children}</div>
);
