import type { ESTree } from "@oxlint/plugins";
import { defineRule } from "@oxlint/plugins";

const API_CLIENT = /apiClient$/iu;

/** The type argument of `name<…>`, or `null` for any other type. */
const argumentOf = (node: ESTree.Node, name: string): ESTree.Node | null =>
  node.type === "TSTypeReference" &&
  node.typeName.type === "Identifier" &&
  node.typeName.name === name
    ? (node.typeArguments?.params[0] ?? null)
    : null;

/**
 * Whether {@link node} is a method of an API client: `XApiClient["a"]["b"]`,
 * or `typeof apiClient.a.b`.
 */
const isClientMethod = (node: ESTree.Node): boolean => {
  let current: ESTree.Node = node;

  for (;;) {
    if (current.type === "TSIndexedAccessType") {
      current = current.objectType;
    } else if (current.type === "TSParenthesizedType") {
      current = current.typeAnnotation;
    } else if (current.type === "TSTypeQuery") {
      current = current.exprName;
    } else if (current.type === "TSQualifiedName") {
      current = current.left;
    } else if (current.type === "TSTypeReference") {
      current = current.typeName;
    } else {
      return current.type === "Identifier" && API_CLIENT.test(current.name);
    }
  }
};

/**
 * A message reached through a client method's return type hides that the
 * `types` subpath of @publira/api-client lacks it. The whole response is no
 * such message, so only a member taken out of one is reported.
 */
export const noDerivedRpcMessage = defineRule({
  create: (context) => ({
    TSIndexedAccessType: (node) => {
      const promise = argumentOf(node.objectType, "Awaited");
      const method = promise && argumentOf(promise, "ReturnType");

      if (method && isClientMethod(method)) {
        context.report({ messageId: "derived", node });
      }
    },
  }),
  meta: {
    docs: {
      description:
        "Disallow taking an RPC message's type out of an API client method's return type.",
    },
    messages: {
      derived:
        "Import the message by name from the `types` subpath of @publira/api-client, adding the re-export when it is missing. See apps/AGENTS.md.",
    },
    type: "problem",
  },
});
