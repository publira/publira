import type { ESTree, SourceCode } from "@oxlint/plugins";
import { defineRule } from "@oxlint/plugins";

import {
  annotationOf,
  memberName,
  TypeReader,
} from "./message-accessor-type.ts";
import type { BoundType } from "./message-accessor-type.ts";
import { isStringLiteral } from "./string-literal.ts";

/** A key of the catalog, whose copy is always filed under a section. */
const CATALOG_KEY = /^\w+(?:\.\w+)+$/u;

/** The expressions whose value is never a function. */
const VALUES = new Set<ESTree.Node["type"]>([
  "ArrayExpression",
  "BinaryExpression",
  "Literal",
  "NewExpression",
  "ObjectExpression",
  "TemplateLiteral",
  "UnaryExpression",
]);

/** What is known of a value a parameter receives. */
interface Received {
  /** What it is when the caller leaves it out, which types it as well. */
  fallback: ESTree.Node | undefined;
  types: readonly BoundType[];
}

/** A name a parameter binds, with what is known of its value. */
interface Binding extends Received {
  name: ESTree.Node;
}

/** What the member {@link name} of an object literal is written as. */
const writtenMember = (
  object: ESTree.Node | undefined,
  name: string | undefined
): ESTree.Node | undefined =>
  object?.type === "ObjectExpression" && name !== undefined
    ? object.properties.flatMap((property) =>
        property.type === "Property" &&
        memberName(property.key, property.computed) === name
          ? [property.value]
          : []
      )[0]
    : undefined;

/** What the element at {@link position} of an array literal is written as. */
const writtenElement = (
  array: ESTree.Node | undefined,
  position: number
): ESTree.Node | undefined => {
  const elements =
    array?.type === "ArrayExpression"
      ? array.elements.slice(0, position + 1)
      : [];

  return elements.some((element) => element?.type === "SpreadElement")
    ? undefined
    : (elements[position] ?? undefined);
};

/** The names a parameter binds to a `t` it is handed. */
const boundToT = (
  pattern: ESTree.Node,
  { fallback, types }: Received,
  reader: TypeReader
): Binding[] => {
  if (pattern.type === "TSParameterProperty") {
    return boundToT(pattern.parameter, { fallback, types }, reader);
  }

  if (pattern.type === "AssignmentPattern") {
    return boundToT(pattern.left, { types, fallback: pattern.right }, reader);
  }

  if (pattern.type === "Identifier") {
    return pattern.name === "t" ? [{ fallback, types, name: pattern }] : [];
  }

  if (pattern.type === "ArrayPattern") {
    return pattern.elements.flatMap((element, position) =>
      element
        ? boundToT(
            element,
            {
              fallback: writtenElement(fallback, position),
              types: reader.elementTypes(types, position),
            },
            reader
          )
        : []
    );
  }

  if (pattern.type !== "ObjectPattern") {
    return [];
  }

  return pattern.properties.flatMap((property) => {
    if (property.type !== "Property") {
      return [];
    }

    const key = memberName(property.key, property.computed);
    const { value } = property;
    const isDefaulted = value.type === "AssignmentPattern";
    const target = isDefaulted ? value.left : value;

    const received = {
      fallback: isDefaulted ? value.right : writtenMember(fallback, key),
      types: reader.memberTypes(types, key),
    };

    return key === "t" && target.type === "Identifier"
      ? [{ ...received, name: target }]
      : boundToT(target, received, reader);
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
  { fallback, name, types }: Binding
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
      !(fallback && VALUES.has(fallback.type)) &&
      references.some(isHandedOn) &&
      !references.some(({ parent }) => parent?.type === "MemberExpression"))
  );
};

/**
 * Copy worded through an accessor someone else resolved is not visible at the
 * call that shows it. A type another file declares is known by its name alone,
 * so a parameter typed with one is reported only where it takes `t` apart.
 */
export const noMessageAccessorParameter = defineRule({
  create: (context) => {
    const { sourceCode: source } = context;
    const reader = new TypeReader(source);

    const check = (
      node: ESTree.Node & { params: readonly ESTree.Node[] }
    ): void => {
      for (const param of node.params) {
        const annotation = annotationOf(param);

        if (
          annotation.some((type) => reader.carriesAccessor(type)) ||
          boundToT(
            param,
            { fallback: undefined, types: annotation },
            reader
          ).some((bound) => isUsedAsAccessor(source, node, bound))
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
