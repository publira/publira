import type { ESTree, SourceCode } from "@oxlint/plugins";
import { defineRule } from "@oxlint/plugins";

import {
  carriesAccessor,
  memberName,
  memberTypes,
} from "./message-accessor-type.ts";
import type { BoundType } from "./message-accessor-type.ts";
import { isStringLiteral } from "./string-literal.ts";

/** A key of the catalog, whose copy is always filed under a section. */
const CATALOG_KEY = /^\w+(?:\.\w+)+$/u;

/** A name a parameter binds, with what its type is known to be. */
interface Binding {
  name: ESTree.Node;
  types: readonly BoundType[];
}

/** The names a parameter binds to a `t` it is handed. */
const boundToT = (
  pattern: ESTree.Node,
  types: readonly BoundType[],
  source: SourceCode
): Binding[] => {
  if (pattern.type === "Identifier") {
    return pattern.name === "t" ? [{ name: pattern, types }] : [];
  }

  if (pattern.type === "AssignmentPattern") {
    return boundToT(pattern.left, types, source);
  }

  if (pattern.type !== "ObjectPattern") {
    return [];
  }

  return pattern.properties.flatMap((property) => {
    if (property.type !== "Property") {
      return [];
    }

    const key = memberName(property.key, property.computed);
    const inner = memberTypes(types, key, source);

    const value =
      property.value.type === "AssignmentPattern"
        ? property.value.left
        : property.value;

    return key === "t" && value.type === "Identifier"
      ? [{ name: value, types: inner }]
      : boundToT(value, inner, source);
  });
};

/** Whether {@link node} hands the value it names on to other code. */
const isHandedOn = (node: ESTree.Node): boolean => {
  const { parent } = node;

  return (
    (parent?.type === "CallExpression" && parent.callee !== node) ||
    (parent?.type === "Property" && parent.value === node) ||
    (parent?.type === "JSXExpressionContainer" &&
      parent.parent.type === "JSXAttribute")
  );
};

/**
 * Whether the function uses the parameter bound at {@link name} as an accessor:
 * it calls it with a catalog key, or, where no type says what it is, hands it
 * on without ever reading a member of it.
 */
const isUsedAsAccessor = (
  source: SourceCode,
  fn: ESTree.Node,
  { name, types }: Binding
): boolean => {
  const references =
    source
      .getDeclaredVariables(fn)
      .find(({ identifiers }) =>
        identifiers.some(({ range }) => range[0] === name.range[0])
      )
      ?.references.map(({ identifier }) => identifier) ?? [];

  const isCalledWithKey = references.some(({ parent, range }) => {
    if (
      parent?.type !== "CallExpression" ||
      parent.callee.range[0] !== range[0]
    ) {
      return false;
    }

    const [key] = parent.arguments;

    return (
      parent.callee.type === "Identifier" &&
      !!key &&
      isStringLiteral(key) &&
      CATALOG_KEY.test(key.value)
    );
  });

  return (
    isCalledWithKey ||
    (types.length === 0 &&
      references.some(isHandedOn) &&
      !references.some(({ parent }) => parent?.type === "MemberExpression"))
  );
};

/** The pattern of a parameter, without its default, modifier, or `...`. */
const patternOf = (param: ESTree.Node): ESTree.Node => {
  if (param.type === "TSParameterProperty") {
    return patternOf(param.parameter);
  }

  return param.type === "AssignmentPattern" ? param.left : param;
};

/** What {@link pattern} is annotated with, or nothing when it is not. */
const annotationOf = (pattern: ESTree.Node): BoundType[] =>
  "typeAnnotation" in pattern &&
  pattern.typeAnnotation?.type === "TSTypeAnnotation"
    ? [{ bindings: new Map(), node: pattern.typeAnnotation.typeAnnotation }]
    : [];

/**
 * Copy worded through an accessor someone else resolved is not visible at the
 * call that shows it. A type another file declares is known by its name alone,
 * so a parameter typed with one is reported only where it takes `t` apart.
 */
export const noMessageAccessorParameter = defineRule({
  create: (context) => {
    const { sourceCode: source } = context;

    const check = (
      node: ESTree.Node & { params: readonly ESTree.Node[] }
    ): void => {
      for (const param of node.params) {
        const pattern = patternOf(param);
        const annotation = annotationOf(pattern);

        if (
          annotation.some((type) => carriesAccessor(type, source)) ||
          boundToT(pattern, annotation, source).some((bound) =>
            isUsedAsAccessor(source, node, bound)
          )
        ) {
          context.report({ messageId: "parameter", node: param });
        }
      }
    };

    return {
      ArrowFunctionExpression: check,
      FunctionDeclaration: check,
      FunctionExpression: check,
      TSCallSignatureDeclaration: check,
      TSConstructSignatureDeclaration: check,
      TSConstructorType: check,
      TSDeclareFunction: check,
      TSEmptyBodyFunctionExpression: check,
      TSFunctionType: check,
      TSMethodSignature: check,
    };
  },
  meta: {
    docs: {
      description: "Disallow a parameter that takes the message accessor `t`.",
    },
    messages: {
      parameter:
        'Take no message accessor. Answer a predicate or a value and let the caller write `t("…")`, or take the `locale` and resolve the accessor here. See apps/AGENTS.md.',
    },
    type: "problem",
  },
});
