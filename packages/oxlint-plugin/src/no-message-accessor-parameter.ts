import type { Context, ESTree } from "@oxlint/plugins";
import { defineRule } from "@oxlint/plugins";

import { isStringLiteral } from "./string-literal.ts";

type Declaration =
  | ESTree.TSInterfaceDeclaration
  | ESTree.TSTypeAliasDeclaration;

/** What the types written in one file are called there. */
interface FileTypes {
  declared: Map<string, Declaration>;
  /** The exported name behind each imported one. */
  imported: Map<string, string>;
}

/** `MessageAccessor` of `@publira/intl`, and each app's alias of it. */
const ACCESSOR_TYPE = /MessageAccessor$/u;

/** The functions that answer an accessor. */
const ACCESSOR_SOURCES = new Set([
  "getMessages",
  "getMessagesFor",
  "useClientMessages",
]);

/** The types that may leave out the member that carries the accessor. */
const MEMBER_SELECTIONS = new Set(["Omit", "Pick"]);

const fileTypes = (program: ESTree.Program): FileTypes => {
  const types: FileTypes = { declared: new Map(), imported: new Map() };

  for (const statement of program.body) {
    if (statement.type === "ImportDeclaration") {
      for (const specifier of statement.specifiers) {
        if (
          specifier.type === "ImportSpecifier" &&
          specifier.imported.type === "Identifier"
        ) {
          types.imported.set(specifier.local.name, specifier.imported.name);
        }
      }
    }

    const declaration =
      statement.type === "ExportNamedDeclaration"
        ? statement.declaration
        : statement;

    if (
      declaration?.type === "TSInterfaceDeclaration" ||
      declaration?.type === "TSTypeAliasDeclaration"
    ) {
      types.declared.set(declaration.id.name, declaration);
    }
  }

  return types;
};

const typeName = (node: ESTree.TSTypeName): string | undefined => {
  if (node.type === "Identifier") {
    return node.name;
  }

  return node.type === "TSQualifiedName" ? node.right.name : undefined;
};

/** The type of each member written in {@link members}, by its name. */
const memberTypes = (
  members: readonly ESTree.TSSignature[]
): Map<string, ESTree.TSType> => {
  const found = new Map<string, ESTree.TSType>();

  for (const member of members) {
    if (
      member.type === "TSPropertySignature" &&
      member.key.type === "Identifier" &&
      member.typeAnnotation
    ) {
      found.set(member.key.name, member.typeAnnotation.typeAnnotation);
    }
  }

  return found;
};

const isAccessorName = (local: string, types: FileTypes): boolean =>
  ACCESSOR_TYPE.test(types.imported.get(local) ?? local);

/** Whether {@link node} is `ReturnType<typeof getMessages>` or the like. */
const isAccessorSource = (
  node: ESTree.TSTypeReference,
  types: FileTypes
): boolean => {
  const [argument] = node.typeArguments?.params ?? [];

  if (
    typeName(node.typeName) !== "ReturnType" ||
    argument?.type !== "TSTypeQuery" ||
    argument.exprName.type !== "Identifier"
  ) {
    return false;
  }

  const { name } = argument.exprName;

  return ACCESSOR_SOURCES.has(types.imported.get(name) ?? name);
};

/** The types a value of the type {@link node} is made of. */
const partsOf = (node: ESTree.Node, types: FileTypes): ESTree.Node[] => {
  switch (node.type) {
    case "TSArrayType": {
      return [node.elementType];
    }

    case "TSInterfaceDeclaration": {
      return [
        ...memberTypes(node.body.body).values(),
        ...node.extends.flatMap(({ expression }) =>
          expression.type === "Identifier"
            ? (types.declared.get(expression.name) ?? [])
            : []
        ),
      ];
    }

    case "TSIntersectionType":
    case "TSUnionType": {
      return node.types;
    }

    case "TSParenthesizedType":
    case "TSTypeAliasDeclaration":
    case "TSTypeOperator": {
      return [node.typeAnnotation];
    }

    case "TSTypeLiteral": {
      return [...memberTypes(node.members).values()];
    }

    case "TSTypeReference": {
      const local = typeName(node.typeName);

      return local && !MEMBER_SELECTIONS.has(local)
        ? [
            types.declared.get(local) ?? [],
            node.typeArguments?.params ?? [],
          ].flat()
        : [];
    }

    default: {
      return [];
    }
  }
};

/**
 * Whether a value of the type {@link node} is the accessor or holds it. A
 * function type is not followed: its own parameters are reported where it is
 * written.
 */
const carriesAccessor = (
  node: ESTree.Node,
  types: FileTypes,
  seen: ReadonlySet<ESTree.Node> = new Set()
): boolean => {
  if (seen.has(node)) {
    return false;
  }

  if (
    node.type === "TSTypeReference" &&
    (isAccessorName(typeName(node.typeName) ?? "", types) ||
      isAccessorSource(node, types))
  ) {
    return true;
  }

  const path = new Set([...seen, node]);

  return partsOf(node, types).some((part) =>
    carriesAccessor(part, types, path)
  );
};

/** The type of the member `t` of {@link node}, when this file spells it out. */
const memberT = (
  node: ESTree.Node | undefined,
  types: FileTypes
): ESTree.TSType | undefined => {
  if (node?.type === "TSTypeLiteral") {
    return memberTypes(node.members).get("t");
  }

  if (node?.type === "TSInterfaceDeclaration") {
    return memberTypes(node.body.body).get("t");
  }

  if (node?.type === "TSTypeReference") {
    const declaration = types.declared.get(typeName(node.typeName) ?? "");

    return declaration?.type === "TSTypeAliasDeclaration"
      ? memberT(declaration.typeAnnotation, types)
      : memberT(declaration, types);
  }

  return undefined;
};

/** The names a parameter binds to a `t` it is handed, with the type of each. */
const boundToT = (
  pattern: ESTree.Node,
  types: FileTypes
): { name: ESTree.Node; type: ESTree.TSType | undefined }[] => {
  if (pattern.type === "Identifier") {
    return pattern.name === "t"
      ? [{ name: pattern, type: pattern.typeAnnotation?.typeAnnotation }]
      : [];
  }

  if (pattern.type === "AssignmentPattern") {
    return boundToT(pattern.left, types);
  }

  if (pattern.type !== "ObjectPattern") {
    return [];
  }

  return pattern.properties.flatMap((property) => {
    if (property.type !== "Property") {
      return [];
    }

    const value =
      property.value.type === "AssignmentPattern"
        ? property.value.left
        : property.value;

    if (value.type !== "Identifier") {
      return boundToT(value, types);
    }

    return property.key.type === "Identifier" && property.key.name === "t"
      ? [
          {
            name: value,
            type: memberT(pattern.typeAnnotation?.typeAnnotation, types),
          },
        ]
      : [];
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
  context: Context,
  fn: ESTree.Node,
  { name, type }: { name: ESTree.Node; type: ESTree.TSType | undefined }
): boolean => {
  const references =
    context.sourceCode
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

    return parent.callee.type === "Identifier" && !!key && isStringLiteral(key);
  });

  return (
    isCalledWithKey ||
    (!type &&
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

const annotationOf = (pattern: ESTree.Node): ESTree.TSType | undefined =>
  "typeAnnotation" in pattern &&
  pattern.typeAnnotation?.type === "TSTypeAnnotation"
    ? pattern.typeAnnotation.typeAnnotation
    : undefined;

/**
 * Copy worded through an accessor someone else resolved is not visible at the
 * call that shows it. A type another file declares is known by its name alone,
 * so a parameter typed with one is reported only where it takes `t` apart.
 */
export const noMessageAccessorParameter = defineRule({
  create: (context) => {
    let types: FileTypes = { declared: new Map(), imported: new Map() };

    const check = (
      node: ESTree.Node & { params: readonly ESTree.Node[] }
    ): void => {
      for (const param of node.params) {
        const pattern = patternOf(param);
        const annotation = annotationOf(pattern);

        if (
          (annotation && carriesAccessor(annotation, types)) ||
          boundToT(pattern, types).some((bound) =>
            isUsedAsAccessor(context, node, bound)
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
      Program: (node) => {
        types = fileTypes(node);
      },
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
