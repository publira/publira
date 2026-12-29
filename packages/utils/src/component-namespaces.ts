import { globSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * An export of the name `Root`, renamed or not: a module that declares its
 * root as `Root` is one the check exists to catch.
 */
const ROOT_EXPORT =
  /\bexport\s+(?:const|(?:async\s+)?function)\s+Root\b|\bexport\s*\{[^}]*\bRoot\b/u;

const TEST_MODULE = /\.(?:test|testing)\.tsx?$/u;

/**
 * Lists the modules under `app/` and `components/` of the app in `directory`
 * that export a compound component as a namespace, relative to `directory`.
 */
export const findComponentNamespaces = (directory: string): string[] =>
  globSync("{app,components}/**/*.{ts,tsx}", { cwd: directory })
    .filter(
      (file) =>
        !TEST_MODULE.test(file) &&
        ROOT_EXPORT.test(readFileSync(path.join(directory, file), "utf-8"))
    )
    .toSorted();

/** A module that exports a compound component's parts, its root as `Root`. */
export interface ComponentNamespace {
  readonly Root: unknown;
}

const isFunction = (part: unknown): part is (...args: never[]) => void =>
  typeof part === "function";

/**
 * Names the parts of a namespace whose function is declared under the name it
 * is exported as (`Root`), which is then all that React DevTools, error
 * overlays, and stack traces show for it.
 *
 * A hook or a helper beside the parts may keep the name it is declared with
 * (`SubmitGate.useSetSubmittable`).
 */
export const partsDeclaredAsExported = <Namespace extends ComponentNamespace>(
  namespace: Namespace
): string[] =>
  Object.entries(namespace).flatMap(([key, part]) =>
    /^[A-Z]/u.test(key) && isFunction(part) && part.name === key ? [key] : []
  );
