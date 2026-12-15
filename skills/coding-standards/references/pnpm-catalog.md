# The pnpm catalog

The `catalog:` in `pnpm-workspace.yaml` exists to keep a version that several packages share in step: one line changes, and every package that references `catalog:` moves with it. A dependency only one package uses gains nothing from that, and its line in `pnpm-workspace.yaml` is one more place where two pull requests that add or bump unrelated dependencies conflict.

## Where a dependency's version goes

1. Count the packages that depend on it: `git grep -l '"<name>"' -- package.json '*/package.json'`, counting the one about to add it.
2. Released together with a package already in the catalog — the same version, published from the same repository at the same time, such as `@next/playwright` and `@next/third-parties` beside `next`? It goes in the catalog beside that entry, whatever the count: it has to carry that entry's version, and a pin of its own would drift from it with the next bump.
3. One package? An exact version in that package's `package.json`. `savePrefix: ""` in `pnpm-workspace.yaml` makes `pnpm add --filter <package> <name>` write it without a range.
4. More than one? A `catalog:` entry, and `"catalog:"` in every package that depends on it.

## When the count changes

| Change | What else changes in the same pull request |
| --- | --- |
| A second package starts depending on a dependency pinned in one `package.json` | The pin moves into the catalog, and both packages reference `catalog:` |
| A package stops depending on a catalog entry, leaving one consumer | The entry moves out of the catalog into the remaining package's `package.json`, at the same version |
| The last consumer stops depending on a catalog entry | The entry is deleted |

The exception in step 2 is decided by how the package is released, not by the count, so it survives every row of the table for as long as the entry it is released with stays in the catalog.

A single-consumer entry still in the catalog is a leftover, not a precedent: move it out rather than adding a neighbour beside it.

## NG / OK

```yaml
# NG: only apps/web-storefront depends on it
catalog:
  some-parser: 2.4.1
```

```jsonc
// OK: apps/web-storefront/package.json
"dependencies": {
  "some-parser": "2.4.1"
}
```
