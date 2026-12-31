import type { ESTree, SourceCode } from "@oxlint/plugins";
import { defineRule } from "@oxlint/plugins";

import { isStringLiteral } from "./string-literal.ts";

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

/** The types that keep some of the members of their first argument. */
const MEMBER_SELECTIONS = new Set(["Omit", "Pick"]);

/** The types that answer something other than their argument. */
const EXTRACTIONS = new Set([
  "ConstructorParameters",
  "InstanceType",
  "Parameters",
  "ReturnType",
  "ThisParameterType",
]);

/** What a member that only an index signature describes is filed under. */
const ANY_NAME = Symbol("any name");

/** The type of each member of an object type, by its name. */
type Members = ReadonlyMap<string | typeof ANY_NAME, ESTree.TSType>;

const memberType = (
  members: Members,
  name: string | typeof ANY_NAME | undefined
): ESTree.TSType | undefined =>
  (name === undefined ? undefined : members.get(name)) ?? members.get(ANY_NAME);

/** The declarations, imports included, that {@link name} refers to. */
const declarationsOf = (
  name: ESTree.Node,
  source: SourceCode
): ESTree.Node[] => {
  if (name.type !== "Identifier") {
    return [];
  }

  let scope: ReturnType<SourceCode["getScope"]> | null = source.getScope(name);

  while (scope && !scope.set.has(name.name)) {
    scope = scope.upper;
  }

  return scope?.set.get(name.name)?.defs.map(({ node }) => node) ?? [];
};

/** The name {@link name} is exported under, or the one it is written as. */
const exportedName = (
  name: ESTree.Node,
  source: SourceCode
): string | undefined => {
  if (name.type === "TSQualifiedName") {
    return name.right.name;
  }

  if (name.type !== "Identifier") {
    return undefined;
  }

  const [declaration] = declarationsOf(name, source);

  return declaration?.type === "ImportSpecifier" &&
    declaration.imported.type === "Identifier"
    ? declaration.imported.name
    : name.name;
};

/** The name of a member, unless it is computed. */
const memberName = (
  key: ESTree.Node,
  computed: boolean
): string | undefined => {
  if (isStringLiteral(key)) {
    return key.value;
  }

  return key.type === "Identifier" && !computed ? key.name : undefined;
};

const writtenMembers = (members: readonly ESTree.TSSignature[]): Members => {
  const found = new Map<string | typeof ANY_NAME, ESTree.TSType>();

  for (const member of members) {
    if (member.type === "TSIndexSignature") {
      found.set(ANY_NAME, member.typeAnnotation.typeAnnotation);
    } else if (member.type === "TSPropertySignature" && member.typeAnnotation) {
      const name = memberName(member.key, member.computed);

      if (name !== undefined) {
        found.set(name, member.typeAnnotation.typeAnnotation);
      }
    }
  }

  return found;
};

/** The names a string literal type, or a union of them, spells out. */
const spelledNames = (
  node: ESTree.TSType | undefined
): ReadonlySet<string | typeof ANY_NAME> | undefined => {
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
  source: SourceCode,
  seen: ReadonlySet<ESTree.Node> = new Set()
): Members => {
  if (!node || seen.has(node)) {
    return new Map();
  }

  const path = new Set([...seen, node]);

  const merged = (nodes: readonly ESTree.Node[]): Members =>
    new Map(nodes.flatMap((inner) => [...membersOf(inner, source, path)]));

  const referenced = (
    name: ESTree.Node,
    args: readonly ESTree.TSType[]
  ): Members => {
    const declarations = declarationsOf(name, source);

    if (declarations.length > 0 || name.type !== "Identifier") {
      return merged(declarations);
    }

    if (MEMBER_WRAPPERS.has(name.name)) {
      return merged(args.slice(0, 1));
    }

    if (name.name === "Record" && args[1]) {
      const [keys, value] = args;

      return new Map(
        [...(spelledNames(keys) ?? [ANY_NAME])].map((key) => [key, value])
      );
    }

    const names = spelledNames(args[1]);

    return names && MEMBER_SELECTIONS.has(name.name)
      ? new Map(
          [...merged(args.slice(0, 1))].filter(
            ([member]) => names.has(member) === (name.name === "Pick")
          )
        )
      : new Map();
  };

  switch (node.type) {
    case "TSInterfaceDeclaration": {
      return new Map([
        ...node.extends.flatMap(({ expression, typeArguments }) => [
          ...referenced(expression, typeArguments?.params ?? []),
        ]),
        ...writtenMembers(node.body.body),
      ]);
    }

    case "TSIntersectionType":
    case "TSUnionType": {
      return merged(node.types);
    }

    case "TSParenthesizedType":
    case "TSTypeAliasDeclaration": {
      return merged([node.typeAnnotation]);
    }

    case "TSTypeLiteral": {
      return writtenMembers(node.members);
    }

    case "TSTypeParameter": {
      return merged(node.constraint ? [node.constraint] : []);
    }

    case "TSTypeReference": {
      return referenced(node.typeName, node.typeArguments?.params ?? []);
    }

    default: {
      return new Map();
    }
  }
};

/**
 * Whether {@link node} names the accessor: by its type, or as what one of the
 * functions that resolve it answers.
 */
const isAccessor = (
  node: ESTree.TSTypeReference,
  source: SourceCode
): boolean => {
  const name = exportedName(node.typeName, source) ?? "";
  const [argument] = node.typeArguments?.params ?? [];

  return (
    ACCESSOR_TYPE.test(name) ||
    (name === "ReturnType" &&
      argument?.type === "TSTypeQuery" &&
      ACCESSOR_SOURCES.has(exportedName(argument.exprName, source) ?? ""))
  );
};

/** The types of the members that `Props["name"]` names. */
const indexedTypes = (
  node: ESTree.TSIndexedAccessType,
  source: SourceCode
): ESTree.Node[] => {
  const members = membersOf(node.objectType, source);

  return [...(spelledNames(node.indexType) ?? [])].flatMap(
    (name) => memberType(members, name) ?? []
  );
};

/** Whether a value of the type {@link declaration} holds {@link parameter}. */
type HeldBy = (parameter: ESTree.Node, declaration: ESTree.Node) => boolean;

/**
 * What {@link node} names, and the arguments that end up in a value of it: one
 * a type declared here only takes or returns in a function is left out.
 */
const referencedTypes = (
  node: ESTree.TSTypeReference,
  source: SourceCode,
  isHeldBy: HeldBy
): ESTree.Node[] => {
  const args = node.typeArguments?.params ?? [];
  const declarations = declarationsOf(node.typeName, source);

  if (declarations.length > 0) {
    return [
      ...declarations,
      ...args.filter((_, index) =>
        declarations.some((declaration) => {
          if (
            declaration.type !== "TSInterfaceDeclaration" &&
            declaration.type !== "TSTypeAliasDeclaration"
          ) {
            return true;
          }

          const parameter = declaration.typeParameters?.params[index];

          return !!parameter && isHeldBy(parameter, declaration);
        })
      ),
    ];
  }

  const name = node.typeName.type === "Identifier" ? node.typeName.name : "";

  if (MEMBER_SELECTIONS.has(name)) {
    return [...membersOf(node, source).values()];
  }

  return EXTRACTIONS.has(name) ? [] : args;
};

/** The types a value of the type {@link node} is made of. */
const partsOf = (
  node: ESTree.Node,
  source: SourceCode,
  isHeldBy: HeldBy
): (ESTree.Node | null)[] => {
  switch (node.type) {
    case "TSArrayType": {
      return [node.elementType];
    }

    case "TSInterfaceDeclaration":
    case "TSTypeLiteral": {
      return [...membersOf(node, source).values()];
    }

    case "TSIntersectionType":
    case "TSUnionType": {
      return node.types;
    }

    case "TSConditionalType": {
      return [node.trueType, node.falseType];
    }

    case "TSIndexedAccessType": {
      return indexedTypes(node, source);
    }

    case "TSMappedType": {
      return [node.typeAnnotation];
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

    case "TSTypeParameter": {
      return [node.constraint];
    }

    case "TSTypeReference": {
      return referencedTypes(node, source, isHeldBy);
    }

    default: {
      return [];
    }
  }
};

/**
 * Whether a value of the type {@link node} is, or holds, a type that
 * {@link matches}. A function type is not followed: its own parameters are
 * reported where it is written.
 */
const holds = (
  node: ESTree.Node,
  matches: (type: ESTree.Node) => boolean,
  source: SourceCode,
  seen: ReadonlySet<ESTree.Node> = new Set()
): boolean => {
  if (seen.has(node)) {
    return false;
  }

  const path = new Set([...seen, node]);

  const isHeldBy: HeldBy = (parameter, declaration) =>
    holds(declaration, (type) => type === parameter, source, path);

  return (
    matches(node) ||
    partsOf(node, source, isHeldBy).some(
      (part) => part !== null && holds(part, matches, source, path)
    )
  );
};

const carriesAccessor = (node: ESTree.Node, source: SourceCode): boolean =>
  holds(
    node,
    (type) => type.type === "TSTypeReference" && isAccessor(type, source),
    source
  );

/** The names a parameter binds to a `t` it is handed, with the type of each. */
const boundToT = (
  pattern: ESTree.Node,
  type: ESTree.TSType | undefined,
  source: SourceCode
): { name: ESTree.Node; type: ESTree.TSType | undefined }[] => {
  if (pattern.type === "Identifier") {
    return pattern.name === "t" ? [{ name: pattern, type }] : [];
  }

  if (pattern.type === "AssignmentPattern") {
    return boundToT(pattern.left, type, source);
  }

  if (pattern.type !== "ObjectPattern") {
    return [];
  }

  const members = membersOf(type, source);

  return pattern.properties.flatMap((property) => {
    if (property.type !== "Property") {
      return [];
    }

    const key = memberName(property.key, property.computed);
    const inner = memberType(members, key);

    const value =
      property.value.type === "AssignmentPattern"
        ? property.value.left
        : property.value;

    return key === "t" && value.type === "Identifier"
      ? [{ name: value, type: inner }]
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
  { name, type }: { name: ESTree.Node; type: ESTree.TSType | undefined }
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
    const { sourceCode: source } = context;

    const check = (
      node: ESTree.Node & { params: readonly ESTree.Node[] }
    ): void => {
      for (const param of node.params) {
        const pattern = patternOf(param);
        const annotation = annotationOf(pattern);

        if (
          (annotation && carriesAccessor(annotation, source)) ||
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
