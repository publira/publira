# scripts

The repository's own tooling: the shell scripts beside this file, and TypeScript that Node.js runs without a build, in one workspace package per purpose. The root `package.json` and the workflows name the commands that run them.

## Packages

- `checks/`: checks that hold the parts of the repository to each other: a migration's locks, the storefront's features to the app's, the flags of the local Traefik edges to `traefik.yaml`, and the path filters of `ci.yml` to what its jobs run
- `claude/`: the hooks [`.claude/settings.json`](../.claude/settings.json) runs
- `dev/`: `pnpm dev:all` and `pnpm dev:server`, which run the development servers together
- `docs/`: `pnpm docs:check` and `pnpm help-links:check`
- `images/`: `pnpm generate:images`, `pnpm generate:logo-mark`, and `pnpm bench:image-delivery`
- `locales/`: `pnpm locales:generate`, which compiles [`locales/`](../locales/README.md) for the web apps, the server, and the mobile app
- `release/`: the release version, the upgrade notes, and the list of fixed security advisories
- `vulns/`: what judges the findings of the vulnerability scanners, and the report of the weekly scan

`dev-env/` belongs to `dev-env.sh` and is not a package. The modules several of the packages import are [`@publira/scripts-shared`](../packages/scripts-shared/README.md).

## Working rules

- A command the root `package.json` names is a script of its package, which the root runs as `turbo run <script>`. `dev/` is started directly, because it runs `turbo run dev` itself, and so is what a hook, a workflow, or a shell script runs, before dependencies are installed or with input and output of its own.
- Import `@publira/scripts-shared` by its relative path, `../../packages/scripts-shared/src/<module>.ts`, not by its package name: the Claude Code hooks and several workflow jobs run a script before any dependency is installed. The package still lists `@publira/scripts-shared` in its `devDependencies`, which is what has Turborepo rerun its tests and type check when the package changes.
- For the same reason `claude/`, and whatever a workflow runs without installing dependencies, imports nothing but Node.js built-ins and files under `scripts/` and `packages/scripts-shared/`, and `packages/scripts-shared/` nothing but Node.js built-ins and its own files.
- A script that a test or another script also imports starts under `if (import.meta.main)`, which holds when it is started through a symbolic link as well. It ends a usage error by setting `process.exitCode = 2` and returning, which lets output still queued for a pipe through.
- Tests are `node --test` suites, named `*.test.ts`.
