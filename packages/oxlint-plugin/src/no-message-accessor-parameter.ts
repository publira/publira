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

/** The types whose members are those of their argument. */
const MEMBER_WRAPPERS = new Set(["Partial", "Readonly", "Required"]);

/** The type of each member of an object type, by its name. */
type Members = ReadonlyMap<string, ESTree.TSType>;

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

const writtenMembers = (members: readonly ESTree.TSSignature[]): Members => {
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

/** The names a string literal type, or a union of them, spells out. */
const spelledNames = (
  node: ESTree.TSType | undefined
): ReadonlySet<string> | undefined => {
  const names = new Set<string>();

  for (const type of node?.type === "TSUnionType" ? node.types : [node]) {
    if (type?.type !== "TSLiteralType" || !isStringLiteral(type.literal)) {
      return undefined;
    }

    names.add(type.literal.value);
  }

  return names;
};

/**
 * The members of the type {@link node} that this file spells out, inherited
 * and selected ones included. A type another file declares adds none.
 */
const membersOf = (
  node: ESTree.Node | undefined,
  types: FileTypes,
  seen: ReadonlySet<ESTree.Node> = new Set()
): Members => {
  if (!node || seen.has(node)) {
    return new Map();
  }

  const path = new Set([...seen, node]);

  const referenced = (
    name: string | undefined,
    args: readonly ESTree.TSType[]
  ): Members => {
    const declaration = types.declared.get(name ?? "");

    if (declaration) {
      return membersOf(declaration, types, path);
    }

    if (name && MEMBER_WRAPPERS.has(name)) {
      return membersOf(args[0], types, path);
    }

    const names = spelledNames(args[1]);

    if ((name !== "Omit" && name !== "Pick") || !names) {
      return new Map();
    }

    return new Map(
      [...membersOf(args[0], types, path)].filter(
        ([member]) => names.has(member) === (name === "Pick")
      )
    );
  };

  switch (node.type) {
    case "TSInterfaceDeclaration": {
      return new Map([
        ...node.extends.flatMap(({ expression, typeArguments }) =>
          expression.type === "Identifier"
            ? [...referenced(expression.name, typeArguments?.params ?? [])]
            : []
        ),
        ...writtenMembers(node.body.body),
      ]);
    }

    case "TSIntersectionType":
    case "TSUnionType": {
      return new Map(
        node.types.flatMap((type) => [...membersOf(type, types, path)])
      );
    }

    case "TSParenthesizedType":
    case "TSTypeAliasDeclaration": {
      return membersOf(node.typeAnnotation, types, path);
    }

    case "TSTypeLiteral": {
      return writtenMembers(node.members);
    }

    case "TSTypeReference": {
      return referenced(
        typeName(node.typeName),
        node.typeArguments?.params ?? []
      );
    }

    default: {
      return new Map();
    }
  }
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

/** The types of the members that `Props["name"]` names. */
const indexedTypes = (
  node: ESTree.TSIndexedAccessType,
  types: FileTypes
): ESTree.Node[] => {
  const members = membersOf(node.objectType, types);

  return [...(spelledNames(node.indexType) ?? [])].flatMap(
    (name) => members.get(name) ?? []
  );
};

/** What {@link node} names, and what it is given as its arguments. */
const referencedTypes = (
  node: ESTree.TSTypeReference,
  types: FileTypes
): ESTree.Node[] => {
  const local = typeName(node.typeName);

  return local === "Omit" || local === "Pick"
    ? [...membersOf(node, types).values()]
    : [
        types.declared.get(local ?? "") ?? [],
        node.typeArguments?.params ?? [],
      ].flat();
};

/** The types a value of the type {@link node} is made of. */
const partsOf = (node: ESTree.Node, types: FileTypes): ESTree.Node[] => {
  switch (node.type) {
    case "TSArrayType": {
      return [node.elementType];
    }

    case "TSInterfaceDeclaration":
    case "TSTypeLiteral": {
      return [...membersOf(node, types).values()];
    }

    case "TSIntersectionType":
    case "TSUnionType": {
      return node.types;
    }

    case "TSIndexedAccessType": {
      return indexedTypes(node, types);
    }

    case "TSNamedTupleMember": {
      return [node.elementType];
    }

    case "TSOptionalType":
    case "TSParenthesizedType":
    case "TSRestType":
    case "TSTypeAliasDeclaration": {
      return [node.typeAnnotation];
    }

    case "TSTupleType": {
      return node.elementTypes;
    }

    // `keyof` answers the names of the members, not their values.
    case "TSTypeOperator": {
      return node.operator === "keyof" ? [] : [node.typeAnnotation];
    }

    case "TSTypeReference": {
      return referencedTypes(node, types);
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
            type: membersOf(pattern.typeAnnotation?.typeAnnotation, types).get(
              "t"
            ),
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
