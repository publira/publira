import type { JSX, ReactNode } from "react";

/**
 * Compound scaffold for the screens that stand outside a signed-in session:
 * sign-in, sign-up, the password and verification flows, and the invitation
 * screens.
 *
 * Two halves from `lg` up: the form in one, whatever the app puts in
 * `AuthScreen.Panel` in the other. A screen that supplies no panel is a single
 * centred column, because the form column takes whatever width the panel
 * leaves.
 *
 * Composed rather than prop-driven so any slot can hold a `<Suspense>`
 * boundary: a brand that names the tenant streams on its own while the form
 * below it stays in the static shell.
 *
 * ```tsx
 * <AuthScreen.Root>
 *   <AuthScreen.Main>
 *     <AuthScreen.Header>
 *       <AuthScreen.Brand>
 *         <AuthScreen.BrandName>Seed Publishing</AuthScreen.BrandName>
 *         <AuthScreen.Tagline>Stories, one episode at a time</AuthScreen.Tagline>
 *       </AuthScreen.Brand>
 *       <AuthScreen.TitleRow>
 *         <AuthScreen.Title>Sign in</AuthScreen.Title>
 *         {help}
 *       </AuthScreen.TitleRow>
 *     </AuthScreen.Header>
 *     <AuthScreen.Body>{form}</AuthScreen.Body>
 *     <AuthScreen.Footer>{links}</AuthScreen.Footer>
 *   </AuthScreen.Main>
 *   <AuthScreen.Panel>
 *     <AuthScreen.Pattern />
 *   </AuthScreen.Panel>
 * </AuthScreen.Root>
 * ```
 */
export const AuthScreen = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => <div className="flex min-h-full">{children}</div>;

/**
 * The half the form is read in.
 *
 * `items-center` is what settles the form against the panel beside it: the
 * panel is a window tall, so the column is too, and a form left at the top of
 * it would sit against a half-screen of nothing. A screen with no panel is as
 * tall as its own content, where centring a form in the height it just gave
 * itself is no move at all.
 */
export const AuthScreenMain = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => (
  <div className="flex flex-1 items-center justify-center">
    <main className="grid w-full max-w-measure-prose gap-8 px-6 py-10">
      {children}
    </main>
  </div>
);

/**
 * The other half: a tenant's image on the public site, the fixed geometry of
 * {@link AuthScreenPattern} in a console.
 *
 * It gives way below `lg`, where half a phone screen is neither a picture nor
 * room to type in, and the form keeps the width.
 */
export const AuthScreenPanel = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => (
  <div className="hidden h-dvh flex-1 bg-surface lg:sticky lg:top-0 lg:block">
    {children}
  </div>
);

/**
 * Paper ruled into even squares, in a hairline mixed down from the one the
 * rest of the design separates sections with.
 *
 * What the consoles fill their panel with: they are staff screens, so there is
 * no tenant behind them whose image this could be.
 */
export const AuthScreenPattern = (): JSX.Element => (
  <div aria-hidden="true" className="size-full auth-screen-pattern" />
);

export const AuthScreenHeader = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => <header className="grid gap-2">{children}</header>;

/**
 * Whose screen this is, above the heading that says which screen it is: the
 * site's name, and its tagline when it has one.
 */
export const AuthScreenBrand = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => <div className="grid gap-1 pb-4">{children}</div>;

/** A paragraph, so the screen's own name stays its only heading. */
export const AuthScreenBrandName = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => (
  <p className="font-serif text-base font-semibold text-foreground">
    {children}
  </p>
);

/**
 * The heading with what stands in its row, such as a Help link: a row, so the
 * control is read as part of the heading and not of the tagline below,
 * and spread across the column, so a control used now and then sits at the
 * row's far end instead of wherever the heading happens to end.
 */
export const AuthScreenTitleRow = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => (
  <div className="flex items-center justify-between gap-2">{children}</div>
);

/**
 * The one heading the screen leads with, in the serif face both shells already
 * set a site or product name in.
 */
export const AuthScreenTitle = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => (
  <h1 className="font-serif text-2xl font-semibold text-foreground">
    {children}
  </h1>
);

/**
 * A sentence under the brand name or the heading: the tenant's tagline, or what
 * the screen is for.
 */
export const AuthScreenTagline = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => <p className="text-sm text-muted-foreground">{children}</p>;

export const AuthScreenBody = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => <div className="grid gap-4">{children}</div>;

/**
 * A sentence the screen states rather than asks for: what a confirmation link
 * did, or what happens next.
 */
export const AuthScreenText = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => (
  <p className="text-sm leading-normal text-foreground">{children}</p>
);

/** The same sentence, when it is context rather than the answer itself. */
export const AuthScreenNote = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => (
  <p className="text-sm leading-normal text-muted-foreground">{children}</p>
);

/**
 * What follows the form: the links to the neighbouring screens, each on its own
 * line and underlined in Ai like every other link.
 */
export const AuthScreenFooter = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => <footer className="grid gap-2 text-sm">{children}</footer>;
