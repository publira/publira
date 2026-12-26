# Type aliases: only when they add meaning

A type alias, or a renaming `import { X as Y }`, exists only when it says something the original name does not: a narrowed or composed type, or a name from this repository's domain. One made only to shorten a library's type name (`type Project = PlaywrightTestProject`) drops which library and which kind of thing the type is, for a few characters of line length; use the original name.

An API a library exports with an `unstable_` prefix is imported under the name it will have once it is stable, `import { unstable_rethrow as rethrow } from "next/navigation"`, and called by that name. The prefix is the library's notice that the API may still change, not part of what the API is called, and with the rename in the import, following the library when it drops the prefix changes the import line alone and not every call.

`pnpm check` fails on an `unstable_` API imported without the rename (`publira/stable-import-name`). No lint covers the rest — no tool can tell an alias that adds meaning from one that only shortens.
