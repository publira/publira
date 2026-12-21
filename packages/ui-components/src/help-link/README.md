# HelpLink

A question mark at the end of a screen's title row that opens the screen's documentation in a new tab, without a referrer. Its children are the link's accessible name, which names the screen; they are not shown.

The app decides the URL, since where its documentation lives is its own, and resolves the name from its catalog. It sits at the end of the title's row in `ConsolePage.TitleRow` or `AuthScreen.TitleRow` from `@publira/layouts`, and its `<Suspense>` boundary goes around the whole link, with an icon-sized `SkeletonButton` as the fallback:

```tsx
<ConsolePage.TitleRow>
  <ConsolePage.Title>{title}</ConsolePage.Title>
  <Suspense fallback={<SkeletonButton size="icon" />}>
    <HelpLink href={documentationUrl}>{name}</HelpLink>
  </Suspense>
</ConsolePage.TitleRow>
```

## Subpath import

```tsx
import { HelpLink } from "@publira/ui-components/help-link";
```
