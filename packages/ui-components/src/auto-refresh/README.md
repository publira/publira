# AutoRefresh

Refreshes the route while work the screen shows is unfinished and finishes with nothing the screen can hear, such as a job the worker runs. The screen mounts it only for as long as that work is unfinished.

- It refreshes only while the tab is visible, and once as soon as a hidden tab is shown again.
- It refreshes every `intervalMs` 12 times, then waits twice as long before each of 5 more, and then stops. With an `intervalMs` of 5 seconds that is a little over 6 minutes of a visible tab.
- Once it has stopped, it renders its children, which say so and hold the button that refreshes on demand. A tab shown again is still refreshed once.

A `key` that names the work starts it over when new work begins.

## Usage

```tsx
<AutoRefresh.Root intervalMs={5000} key={runId}>
  <div className="flex flex-wrap items-center gap-3">
    <p className="text-sm text-muted-foreground">
      This list has stopped refreshing on its own.
    </p>
    <AutoRefresh.Button>Check again</AutoRefresh.Button>
  </div>
</AutoRefresh.Root>
```

## Subpath import

```tsx
import * as AutoRefresh from "@publira/ui-components/auto-refresh";
```
