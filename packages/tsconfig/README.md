# tsconfig

The package that provides the TypeScript configuration shared across the workspace.

## What it provides

- `@publira/tsconfig/base.json`
- `@publira/tsconfig/library.json`: `base.json` plus `isolatedDeclarations`, for a package whose declarations tsdown emits
- `@publira/tsconfig/next.json`
- `@publira/tsconfig/script.json`: `base.json` for TypeScript that Node.js runs as it is, which is never emitted

## Usage

```json
{
  "extends": "@publira/tsconfig/base.json"
}
```

For a package that tsdown builds with `dts`:

```json
{
  "extends": "@publira/tsconfig/library.json"
}
```

For a Next.js app:

```json
{
  "extends": "@publira/tsconfig/next.json"
}
```

For the scripts Node.js runs, such as those under `scripts/`:

```json
{
  "extends": "@publira/tsconfig/script.json"
}
```

## Notes

- A configuration change reaches every package, so type-check everything it affects.
