import type { ESTree } from "@oxlint/plugins";

const DIRECTIVES = new Set([
  "use cache",
  "use cache: private",
  "use cache: remote",
]);

/**
 * The cache directive of the function {@link node} is written in, or `null`
 * when that function has none. A function nested in a cached one answers
 * `null`: what it throws, the cached one may catch and return.
 */
export const cacheDirectiveAt = (node: ESTree.Node): string | null => {
  let current: ESTree.Node | null = node.parent;

  while (
    current &&
    current.type !== "ArrowFunctionExpression" &&
    current.type !== "FunctionDeclaration" &&
    current.type !== "FunctionExpression"
  ) {
    current = current.parent;
  }

  if (current?.body?.type !== "BlockStatement") {
    return null;
  }

  for (const statement of current.body.body) {
    if (!("directive" in statement) || !statement.directive) {
      return null;
    }

    if (DIRECTIVES.has(statement.directive)) {
      return statement.directive;
    }
  }

  return null;
};
