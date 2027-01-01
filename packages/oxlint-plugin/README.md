# oxlint-plugin

The repository's own oxlint rules. The root `oxlint.config.ts` loads `src/index.ts` through `jsPlugins` as the `publira` plugin, so `pnpm check` runs the rules beside every other one. Each rule is a module of its own beside it. The modules are TypeScript that oxlint loads directly, so the package has no build step.

## Rules

| Rule | Fails on | Where |
| --- | --- | --- |
| `publira/no-jsx-svg` | An `<svg>` element in JSX | Everywhere, except the paths an `oxlint.config.ts` override lists with their reasons |
| `publira/design-tokens` | Every `rounded` class but `rounded-control`, `rounded-surface`, `rounded-full`, and `rounded-none`, every `shadow` class but `shadow-floating` and `shadow-none`, every `tracking-*`, `uppercase`, and a `font-mono` written anywhere but on a `<code>` or `<pre>` element, in a string or template literal | `apps/` and `packages/`, except test files |
| `publira/no-instant-false` | `export const instant = false` | Everywhere |
| `publira/no-throw-in-use-cache` | Inside a function with a `"use cache"` directive of any kind: a `throw`, and a call to `rethrowUnclassifiedRpcError` or to what `next/navigation` throws from (`notFound`, `redirect`, `forbidden`, `unauthorized`, `permanentRedirect`, `unstable_rethrow`). A throw in a function that one calls, nested in it or not, is not seen | Everywhere |
| `publira/no-private-cache-profile` | `cacheLife` with a named profile inside a `"use cache: private"` function | Everywhere |
| `publira/layout-name` | A default export not named after the segment or route group | A `layout.tsx` under an app's `app/`, except one in a dynamic segment below a static one |
| `publira/dynamic-segment-name` | A segment named `[<resource>_public_id]` | A page, layout, or route under an app's `app/` |
| `publira/no-native-drag` | `onDragStart`, and `draggable` with any value but `{false}` | Everywhere |
| `publira/no-derived-rpc-message` | A member taken out of `Awaited<ReturnType<…>>` of an API client's method | Everywhere |
| `publira/no-template-import` | An `import()` path that is a template string with a placeholder | Everywhere |
| `publira/env-name` | A name written at `process.env` that is neither `PUBLIRA_*` nor listed in the rule as one an outside program looks up. A name held in a constant is not seen | Everywhere |
| `publira/no-package-internals` | Any import or re-export of a module under a package's `dist/` | Everywhere, except the paths an `oxlint.config.ts` override lists with their reasons |
| `publira/stable-import-name` | An `unstable_` API imported without renaming it to its stable name | Everywhere |
| `publira/english-test-label` | Japanese, Chinese, or Korean text in the label of a `describe`, `it`, or `test` call | Everywhere |
| `publira/literal-message-key` | A catalog key that is not a string literal, in the `message` of `<Message>` or `<ClientMessage>` or in `t(…)` | Everywhere but `e2e/` |
| `publira/no-message-accessor-parameter` | A parameter that takes the message accessor or an object holding it: one typed as `MessageAccessor`, an alias ending in it, or the return type of `getMessages`, `getMessagesFor`, or `useClientMessages`, in a function or a function type, and a `t` that is called with a catalog key or, untyped, handed on. A props type declared in another file is seen only where the function destructures its `t` | `apps/`, except the files an `oxlint.config.ts` override lists until they are rewritten |

Why each rule exists is in the section of [`AGENTS.md`](../../AGENTS.md) or [`apps/AGENTS.md`](../../apps/AGENTS.md), or in the `coding-standards` skill, that states the convention.

## Development

```bash
pnpm test --filter @publira/oxlint-plugin
pnpm typecheck --filter @publira/oxlint-plugin
```

oxlint reads the rules from `src/` on every run, so a change is picked up by the next `pnpm check` with nothing to rebuild.
