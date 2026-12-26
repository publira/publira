import type { ESTree } from "@oxlint/plugins";

export const isStringLiteral = (
  node: ESTree.Node
): node is ESTree.StringLiteral =>
  node.type === "Literal" && typeof node.value === "string";
