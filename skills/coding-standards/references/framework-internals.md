# Framework internals: the public API only

Code depends on a framework or library only through its public, documented API. A module the package does not document — `next/dist/server/app-render/work-unit-async-storage.external`, or any other path under a package's `dist/` — can change shape or disappear in a minor release without notice, so isolating the import in one place and watching it with a test still brings a break into every upgrade. When the public API cannot do what a design needs, the design changes to what the public API allows, and the limit is stated in the pull request; an internal module is not offered as an option.

`pnpm check` fails on an import of a module under a package's `dist/` (`publira/no-package-internals`), except in the files an `oxlint.config.ts` override lists with their reasons. No lint covers another undocumented path, or an undocumented export of a public one.
