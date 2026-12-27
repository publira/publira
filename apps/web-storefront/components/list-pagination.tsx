import { SkeletonLine } from "@publira/ui-components/skeleton";
import { cn } from "@publira/utils";
import type { ReactNode } from "react";
import { Suspense } from "react";

import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";

/** The rule the pagination sits under, shared with its own skeleton. */
const rowClassName = cn(
  "flex items-baseline gap-6 border-t border-border pt-4"
);

/**
 * The pagination under a cursor list.
 *
 * A cursor list has no page numbers to set in ink, so the two directions are
 * all there is to render: `ListPagination.Previous` and `ListPagination.Next`.
 * Their wording says the same thing under every list, so they resolve it
 * themselves. Only the `aria-label` names the list, so it comes from the
 * caller.
 */
const ListPagination = ({
  "aria-label": ariaLabel,
  children,
}: {
  "aria-label": string;
  children: ReactNode;
}) => (
  <nav aria-label={ariaLabel} className={rowClassName}>
    {children}
  </nav>
);

/** What stands in for the pagination while its `aria-label` resolves. */
const ListPaginationSkeleton = () => (
  <div className={rowClassName}>
    <SkeletonLine className="h-4 w-24" />
    <SkeletonLine className="h-4 w-16" />
  </div>
);

/**
 * One direction of a cursor pagination.
 *
 * An empty `href` is the end of the list: the same words, in lighter ink and
 * without a link, so the pair keeps its shape wherever the reader is.
 */
const ListPaginationStep = ({
  children,
  href,
}: {
  children: ReactNode;
  href: string;
}) =>
  href ? (
    <LocaleLink
      className="text-sm text-primary underline underline-offset-4"
      href={href}
    >
      {children}
    </LocaleLink>
  ) : (
    <span className="text-sm text-muted-foreground">{children}</span>
  );

/** The step to the previous page, or the start of the list without an `href`. */
const ListPaginationPrevious = ({ href }: { href: string }) => (
  <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
    <ListPaginationStep href={href}>
      <Message message="storefront.common.previous_page" />
    </ListPaginationStep>
  </Suspense>
);

/** The step to the next page, or the end of the list without an `href`. */
const ListPaginationNext = ({ href }: { href: string }) => (
  <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
    <ListPaginationStep href={href}>
      <Message message="storefront.common.next_page" />
    </ListPaginationStep>
  </Suspense>
);

export {
  ListPaginationNext as Next,
  ListPaginationPrevious as Previous,
  ListPagination as Root,
  ListPaginationSkeleton as Skeleton,
};
