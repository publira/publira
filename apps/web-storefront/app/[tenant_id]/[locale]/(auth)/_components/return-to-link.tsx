import type { ReactNode } from "react";

import { LocaleLink } from "#components/locale-link";
import { withReturnTo } from "#lib/auth-shared";

import { readReturnTo } from "../_lib/return-to";
import type { ReturnToSearchParams } from "../_lib/return-to";

/**
 * A link to another sign-in screen that keeps the `returnTo` this one was
 * opened with. It reads the query, so its `<Suspense>` goes around it.
 */
export const ReturnToLink = async ({
  children,
  href,
  searchParams,
}: {
  children: ReactNode;
  href: string;
  searchParams: ReturnToSearchParams;
}) => (
  <LocaleLink
    className="text-primary underline underline-offset-4"
    href={withReturnTo(href, await readReturnTo(searchParams))}
  >
    {children}
  </LocaleLink>
);
