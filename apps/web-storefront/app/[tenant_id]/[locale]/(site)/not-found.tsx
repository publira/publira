import { LinkButton } from "@publira/ui-components/button";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";

/**
 * 404 for everything under the tenant site. `getTenantId()` /
 * `guardPlaceholders()` and the catalog / creator / published-page routes all
 * reach here through `notFound()`, so the copy stays resource-agnostic.
 *
 * Rendered inside `(site)/layout.tsx`, which keeps the tenant header and
 * footer. URLs that match no route at all are handled by
 * `app/global-not-found.tsx`, not this boundary.
 *
 * The screen is the heading, the explanation, and one way back: a reader who
 * asked for a page that is not there needs somewhere to go next, not a second
 * choice to make.
 *
 * No `<main>` here: `SiteLayout.Main` already provides one.
 *
 * Known limitation: because the root layout sits under a top-level dynamic
 * segment, Next.js answers a `notFound()` with its `__next_error__` document —
 * status 404 and the right flight payload, but an empty SSR `<body>`, so this
 * UI paints only after hydration. Truly unmatched URLs use `global-not-found`
 * instead and render a full HTML document without this shell.
 */
const NotFound = () => (
  <div className="mx-auto grid max-w-measure-prose gap-4 px-6 py-16">
    <h1 className="font-serif text-3xl leading-tight">
      <Suspense fallback={<SkeletonLine className="h-8 w-72" />}>
        <Message message="storefront.errors.not_found_title" />
      </Suspense>
    </h1>
    <p className="text-foreground">
      <Suspense fallback={<SkeletonLine className="h-5 w-full max-w-md" />}>
        <Message message="storefront.errors.not_found_description" />
      </Suspense>
    </p>
    <div className="mt-2">
      <Suspense fallback={<SkeletonButton className="w-32" />}>
        <LinkButton render={<LocaleLink href="/" />} variant="outline">
          <Message message="storefront.common.back_to_top" />
        </LinkButton>
      </Suspense>
    </div>
  </div>
);

export default NotFound;
