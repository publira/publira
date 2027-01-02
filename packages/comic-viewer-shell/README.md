# comic-viewer-shell

The comic reader both `web-storefront` and `web-admin` mount: the storefront's episode reader, and the admin console's preview of an episode's pages. It is the layout around `@publira/comic-viewer` — the rail the pages turn on, the page template, the page-turn buttons, and the progress toolbar — and what fetches and draws the pages. It also draws one page outside of the viewer, for the admin console's list of an episode's pages. What only the storefront has (the end page, the read and reading-position recorders, the wide viewer, full screen) stays in the storefront.

Like `@publira/ui-components` and `@publira/layouts`, it holds no copy: every string arrives from the caller's catalog, as a slot's `children` or as an `aria-label` on the element it names.

## What it provides

The parts are the `Viewer` namespace of `@publira/comic-viewer-shell/viewer`, imported whole as `import * as Viewer from "@publira/comic-viewer-shell/viewer"` in the form `@publira/ui-components` uses. The package root holds the helpers, as plain named exports.

From `@publira/comic-viewer-shell/viewer`:

- The root: `Viewer.Root`, which takes the pages, the resolved reading direction and spread start, and the page to open on, and loads the pages the rail holds: each in the narrowest rendition of its `srcset` that covers it on screen, and a wider one once it is drawn larger or a pinch that zooms it has ended, with the `Accept` header image-server resizes by. It asks for each page with `aes=1`, decrypts one delivered encrypted by the algorithm the response names, `aes-256-ctr-v1` or `xor-hmac-sha256-v1`, and fetches a page whose URL was renewed at the width being loaded
- The rail: `Viewer.Rail`, holding the page template, which takes as `boxHeight` the height `useBoxHeight` measures, so that a box taller than it is wide shows one page at a time, passes `gestures` on to the library's `Viewport`, and sets `aria-describedby` on the region the pages are read in. Keyboard focus in it shows the toolbar and the page-turn buttons until it leaves the viewer
- The page template: `Viewer.Page`, one image named by the page's title, whose `data-page-status` is `loading`, `loaded`, or `error`, with `Viewer.PageLoading` and `Viewer.PageError` (`Viewer.PageErrorMessage`, `Viewer.PageRetryButton`) inside it
- An episode with no pages: `Viewer.Empty`
- The toolbar: `Viewer.Toolbar`, `Viewer.Progress` with `Viewer.ProgressSlider` and `Viewer.PageStatus`, and `Viewer.ToolbarActions` for the app's own controls
- The page-turn buttons: `Viewer.PageNavigation`, `Viewer.PreviousPageButton`, `Viewer.NextPageButton`, and the chevrons they draw, `Viewer.BackwardIcon` and `Viewer.ForwardIcon`, for a control an app puts in their place. ← and → turn the pages from a button or a link here and in the toolbar

From `@publira/comic-viewer-shell/page-thumbnail`:

- `PageThumbnail`: one page that covers the box it is in, as an `img` with `object-fit: cover` does. It is named by its `aria-label`, loaded once it is near the screen, and fetched and drawn as the viewer does it. A list whose pages can be delivered as shuffled tiles draws those with it

From the package root:

- `isPuzzleUrl(imageUrl)`: whether a page's URL is that of a tenant whose pages are delivered as shuffled tiles, which an `img` element would show shuffled
- `useBoxHeight(box)`: the measured height of the box the viewer fills, for `Viewer.Rail`'s `boxHeight`
- `describeVisiblePages(value)`: what a `PageStatusValue` has on screen — no page, the end page, one page, or a spread — for the formatter each app words from its own catalog
- `renewFromPageUrls(readPageUrls)`: a `renewPageUrl` for `Viewer.Root` that answers every page refused at once from one read of all the pages' URLs, keyed by image id
- `toViewerPages(title, images, formatPageTitle)`: an episode's body images as the viewer's pages, each offering image-server's renditions of its image as `srcset`, no wider than the image is stored

## How a page is drawn

The response says how, in `X-Publira-Image-Puzzle`, and nothing else does: not the URL, and not a setting handed to the viewer.

- With the header, the page arrived as an [atlas of shuffled tiles](../../server/README.md#episode-pages-as-puzzles). `Viewer.Page` and `PageThumbnail` compose it as the browser paints, from one SVG `<image>` of the atlas per tile, and never draw the page on a canvas, so what the browser can save of it is the atlas. Each tile lies on `--viewer-mat`, which shows through a translucent page as it does behind one that arrived whole. On a page that arrived encrypted, the header [is encrypted too](../../server/README.md#the-encrypted-layout). A header that cannot be decrypted or breaks the rules of the layout, or an atlas of another size than the header gives, fails the page, which the viewer shows with its reload control.
- Without it, the page arrived whole, as it does from a tenant that does not shuffle its pages and from a server of the release before, and is drawn on a canvas.

`src/page-puzzle.test.ts` holds the layout to `crates/image-codec/fixtures/puzzle/contract.json`, which the server and the other clients are tested against, and `src/viewer-fetch.test.ts` holds the decryption of the header to the same file. It holds the decryption of a page and its header with `aes-256-ctr-v1` to `server/internal/imageserver/testdata/page-encryption.json`.

## Colours

The shell paints with three variables the app sets on an ancestor of the viewer. `PageThumbnail` reads `--viewer-mat` alone:

| Variable | What it paints |
| --- | --- |
| `--viewer-mat` | The ground the pages lie on, and the toolbar |
| `--viewer-ink` | The text over the mat, and the progress slider's thumb and fill |
| `--viewer-rule` | The toolbar's hairline and the slider's unfilled track |

```tsx
<div className="size-full [--viewer-ink:var(--color-background)] [--viewer-mat:var(--color-foreground)] [--viewer-rule:var(--color-muted-foreground)]">
  <Viewer.Root pages={pages} readingDirection="rtl" spreadStartIndex={1}>
    …
  </Viewer.Root>
</div>
```

## Usage

```css
@import "@publira/comic-viewer-shell/styles.css";
```

```tsx
"use client";

import type { ViewerPage } from "@publira/comic-viewer";
import { useBoxHeight } from "@publira/comic-viewer-shell";
import * as Viewer from "@publira/comic-viewer-shell/viewer";
import { useState } from "react";

export const Reader = ({ pages }: { pages: ViewerPage[] }) => {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const boxHeight = useBoxHeight(box);

  return (
    <div className="h-[78svh]" ref={setBox}>
      <Viewer.Root pages={pages} readingDirection="rtl" spreadStartIndex={1}>
        <Viewer.Rail boxHeight={boxHeight}>
          <Viewer.Page>
            <Viewer.PageLoading>Loading…</Viewer.PageLoading>
          </Viewer.Page>
        </Viewer.Rail>
        <Viewer.PageNavigation aria-label="Page navigation">
          <Viewer.PreviousPageButton aria-label="Previous page" />
          <Viewer.NextPageButton aria-label="Next page" />
        </Viewer.PageNavigation>
      </Viewer.Root>
    </div>
  );
};
```

`web-storefront`'s `episode-comic-viewer.tsx` and `web-admin`'s `episode-preview.tsx` fill every slot from their own catalogs.

## Build

```bash
pnpm build --filter @publira/comic-viewer-shell
```
