import { Badge } from "@publira/ui-components/badge";
import { buttonVariants } from "@publira/ui-components/button";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { Message } from "#components/message";

import { ThemePreviewFrame } from "./theme-preview-frame";

/**
 * The site's own navigation, taken from `storefront.*` rather than restated
 * under `admin.*`: a facsimile that says "Labels" where the site says something
 * else is a picture of a site nobody visits. The row is the one the site header
 * draws, so it names what that row names and changes with it. Only the sample
 * content — the site name and the two works — is the preview's own copy,
 * because the site has no fixed wording for it.
 */
const SiteNavLabels = () => (
  <>
    <span>
      <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
        <Message message="storefront.nav.labels" />
      </Suspense>
    </span>
    <span>
      <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
        <Message message="storefront.nav.genres" />
      </Suspense>
    </span>
  </>
);

/**
 * One row of the list a section of the site is, with its artwork missing.
 *
 * Both lines wrap rather than truncate. `white-space: nowrap` would make this
 * row's min-content width the whole title, and nothing between here and the
 * console's page grid clamps that: the grid's one automatic column takes the
 * widest item's min-content as its minimum, so a long sample title carries
 * every card on the branding screen past the edge of a phone.
 */
const WorkRow = ({
  creator,
  title,
}: {
  creator: ReactNode;
  title: ReactNode;
}) => (
  <div className="flex items-center gap-3 py-3">
    <span className="aspect-16/9 w-20 shrink-0 rounded-control bg-muted" />
    <span className="min-w-0 flex-1">
      <span className="block font-serif text-sm leading-tight">{title}</span>
      <span className="block text-xs text-muted-foreground">{creator}</span>
    </span>
    <Badge tone="success">
      <Suspense fallback={<SkeletonLine className="h-3 w-8" />}>
        <Message message="storefront.common.free" />
      </Suspense>
    </Badge>
  </div>
);

/**
 * A header, a featured work, a list, and a footer painted from the colors
 * currently in the form, so a combination can be judged where it will be read
 * instead of as swatches side by side.
 *
 * The geometry is the site's own: bands a half step above the paper at the top
 * and the bottom, a hairline where a section starts, rows rather than cards,
 * a work whose missing artwork is a flat `muted` rectangle carrying its title,
 * and the reading action in the one Shu a screen is allowed. No surface here
 * is filled with a gradient, because none on the site is.
 *
 * The copy is rendered here on the server so that the site's `storefront.*`
 * strings never join the catalog `AdminLocaleProvider` writes into every
 * console page; only the frame reads the form's colors.
 */
export const ThemePreview = () => (
  <ThemePreviewFrame>
    <div className="flex flex-wrap items-center gap-3 border-b border-border bg-surface px-4 py-3 text-surface-foreground">
      <span className="font-serif text-lg font-medium">
        <Suspense fallback={<SkeletonLine className="h-5 w-28" />}>
          <Message message="admin.settings.theme.preview.site_name" />
        </Suspense>
      </span>
      <div className="hidden items-center gap-4 text-sm sm:flex">
        <SiteNavLabels />
      </div>
      {/* The three wrap together rather than holding one line: a facsimile
          narrow enough to sit in a settings card still has to fit inside
          it, and each of these carries `white-space: nowrap`. */}
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
        <span className="rounded-control border border-input bg-card px-3 py-1.5 text-xs text-muted-foreground">
          <Suspense fallback={<SkeletonLine className="h-3 w-12" />}>
            <Message message="storefront.nav.search" />
          </Suspense>
        </span>
        <span className={buttonVariants({ size: "sm", variant: "ghost" })}>
          <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
            <Message message="storefront.nav.login" />
          </Suspense>
        </span>
        <span className={buttonVariants({ size: "sm", variant: "ink" })}>
          <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
            <Message message="storefront.nav.signup" />
          </Suspense>
        </span>
      </div>
    </div>

    <div className="grid gap-6 px-4 py-5">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <span className="font-serif">
          <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
            <Message message="admin.settings.theme.preview.type_sample" />
          </Suspense>
        </span>
        <span>
          <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
            <Message message="admin.settings.theme.preview.type_sample" />
          </Suspense>
        </span>
      </div>

      <section>
        <div className="flex aspect-16/7 items-center justify-center rounded-surface bg-muted p-3 text-center">
          <span className="font-serif text-lg leading-tight text-muted-foreground">
            <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
              <Message message="admin.settings.theme.preview.works.first.title" />
            </Suspense>
          </span>
        </div>
        <p className="mt-3 font-serif text-xl leading-tight">
          <Suspense fallback={<SkeletonLine className="h-6 w-56" />}>
            <Message message="admin.settings.theme.preview.works.first.title" />
          </Suspense>
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
            <Message message="admin.settings.theme.preview.works.first.creator" />
          </Suspense>
        </p>
        <div className="mt-3 flex flex-wrap items-baseline justify-between gap-3">
          <p className="min-w-0 flex-1 text-xs text-muted-foreground">
            <Suspense fallback={<SkeletonLine className="h-3 w-full" />}>
              <Message message="admin.settings.theme.preview.works.first.synopsis" />
            </Suspense>
          </p>
          <div className="flex shrink-0 items-center gap-2">
            <span className={buttonVariants({ size: "sm" })}>
              <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
                <Message message="storefront.common.view_series_detail" />
              </Suspense>
            </span>
            <span
              className={buttonVariants({ size: "sm", variant: "secondary" })}
            >
              <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
                <Message message="storefront.common.read" />
              </Suspense>
            </span>
          </div>
        </div>
      </section>

      <section>
        <div className="flex items-baseline justify-between gap-4 border-b border-border pb-2">
          <p className="font-serif text-base leading-tight">
            <Suspense fallback={<SkeletonLine className="h-5 w-32" />}>
              <Message message="storefront.top.free_heading" />
            </Suspense>
          </p>
          <span className="text-xs text-primary underline underline-offset-4">
            <Suspense fallback={<SkeletonLine className="h-3 w-12" />}>
              <Message message="storefront.top.view_all" />
            </Suspense>
          </span>
        </div>
        <div className="divide-y divide-border">
          <WorkRow
            creator={
              <Suspense fallback={<SkeletonLine className="h-3 w-20" />}>
                <Message message="admin.settings.theme.preview.works.first.creator" />
              </Suspense>
            }
            title={
              <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
                <Message message="admin.settings.theme.preview.works.first.title" />
              </Suspense>
            }
          />
          <WorkRow
            creator={
              <Suspense fallback={<SkeletonLine className="h-3 w-20" />}>
                <Message message="admin.settings.theme.preview.works.second.creator" />
              </Suspense>
            }
            title={
              <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
                <Message message="admin.settings.theme.preview.works.second.title" />
              </Suspense>
            }
          />
        </div>
      </section>

      <div className="flex flex-wrap gap-2">
        <Badge tone="success" variant="solid">
          <Suspense fallback={<SkeletonLine className="h-3 w-12" />}>
            <Message message="admin.settings.theme.preview.status.success" />
          </Suspense>
        </Badge>
        <Badge tone="warning" variant="solid">
          <Suspense fallback={<SkeletonLine className="h-3 w-12" />}>
            <Message message="admin.settings.theme.preview.status.warning" />
          </Suspense>
        </Badge>
        <Badge tone="destructive" variant="solid">
          <Suspense fallback={<SkeletonLine className="h-3 w-12" />}>
            <Message message="admin.settings.theme.preview.status.destructive" />
          </Suspense>
        </Badge>
        <Badge tone="info" variant="solid">
          <Suspense fallback={<SkeletonLine className="h-3 w-12" />}>
            <Message message="admin.settings.theme.preview.status.info" />
          </Suspense>
        </Badge>
      </div>
    </div>

    <div className="grid gap-2 border-t border-border bg-surface px-4 py-4 text-xs text-surface-foreground">
      <div className="flex flex-wrap gap-4 text-muted-foreground">
        <SiteNavLabels />
      </div>
      <p>
        <Suspense fallback={<SkeletonLine className="h-3 w-24" />}>
          <Message message="admin.settings.theme.preview.site_name" />
        </Suspense>
      </p>
    </div>
  </ThemePreviewFrame>
);
