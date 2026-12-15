# Type aliases: only when they add meaning

A type alias, or a renaming `import { X as Y }`, exists only when it says something the original name does not: a narrowed or composed type, or a name from this repository's domain. One made only to shorten a library's type name (`type Project = PlaywrightTestProject`) drops which library and which kind of thing the type is, for a few characters of line length; use the original name.

No lint covers this — no tool can tell an alias that adds meaning from one that only shortens.
