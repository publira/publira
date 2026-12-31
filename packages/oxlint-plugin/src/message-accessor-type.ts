import type { ESTree, SourceCode } from "@oxlint/plugins";

import { isStringLiteral } from "./string-literal.ts";

/** A type as it is written, and what its type parameters stand for there. */
export interface BoundType {
  bindings: ReadonlyMap<ESTree.Node, BoundType>;
  node: ESTree.Node;
}

/** What a member that only an index signature describes is filed under. */
const ANY_NAME = Symbol("any name");

type MemberName = string | typeof ANY_NAME;

/**
 * The types of each member of an object type, by its name: one for every
 * branch of a union that declares it.
 */
type Members = ReadonlyMap<MemberName, readonly BoundType[]>;

/** What the name of a type leads to. */
type Referent =
  | { kind: "built-in"; name: string }
  | { kind: "declared"; types: BoundType[] }
  | { kind: "elsewhere" };

type Seen = ReadonlySet<ESTree.Node>;

/** The types through which a type can lead back to itself. */
const REFERENCES = new Set<ESTree.Node["type"]>([
  "TSIndexedAccessType",
  "TSInterfaceHeritage",
  "TSTypeReference",
]);

/** `MessageAccessor` of `@publira/intl`, and each app's alias of it. */
const ACCESSOR_TYPE = /MessageAccessor$/u;

/** The functions that answer an accessor. */
const ACCESSOR_SOURCES = new Set([
  "getMessages",
  "getMessagesFor",
  "useClientMessages",
]);

/** The built-in types whose members are those of their argument. */
const MEMBER_WRAPPERS = new Set(["Partial", "Readonly", "Required"]);

/** The built-in types that keep some of the members of their argument. */
const MEMBER_SELECTIONS = new Set(["Omit", "Pick"]);

/** The built-in types that answer something other than their argument. */
const EXTRACTIONS = new Set([
  "ConstructorParameters",
  "InstanceType",
  "Parameters",
  "ReturnType",
  "ThisParameterType",
]);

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
export const memberName = (
  key: ESTree.Node,
  computed: boolean
): string | undefined => {
  if (isStringLiteral(key)) {
    return key.value;
  }

  return key.type === "Identifier" && !computed ? key.name : undefined;
};

/** The names a string literal type, or a union of them, spells out. */
const spelledNames = (
  node: ESTree.Node
): ReadonlySet<MemberName> | undefined => {
  const names = new Set<string>();

  for (const type of node.type === "TSUnionType" ? node.types : [node]) {
    if (type.type !== "TSLiteralType" || !isStringLiteral(type.literal)) {
      return undefined;
    }

    names.add(type.literal.value);
  }

  return names;
};

const merge = (all: readonly Members[]): Members => {
  const merged = new Map<MemberName, readonly BoundType[]>();

  for (const [name, types] of all.flatMap((members) => [...members])) {
    merged.set(name, [...(merged.get(name) ?? []), ...types]);
  }

  return merged;
};

const typesOf = (
  members: Members,
  name: MemberName | undefined
): readonly BoundType[] =>
  (name === undefined ? undefined : members.get(name)) ??
  members.get(ANY_NAME) ??
  [];

const writtenMembers = (
  signatures: readonly ESTree.TSSignature[],
  bindings: BoundType["bindings"]
): Members =>
  merge(
    signatures.map((signature): Members => {
      if (
        (signature.type !== "TSIndexSignature" &&
          signature.type !== "TSPropertySignature") ||
        !signature.typeAnnotation
      ) {
        return new Map();
      }

      const name =
        signature.type === "TSIndexSignature"
          ? ANY_NAME
          : memberName(signature.key, signature.computed);

      return name === undefined
        ? new Map()
        : new Map([
            [
              name,
              [{ bindings, node: signature.typeAnnotation.typeAnnotation }],
            ],
          ]);
    })
  );

/** The declaration of a generic type with its parameters bound to {@link args}. */
const bind = (
  node: ESTree.TSInterfaceDeclaration | ESTree.TSTypeAliasDeclaration,
  args: readonly BoundType[]
): BoundType => {
  const bindings = new Map<ESTree.Node, BoundType>();

  for (const [index, parameter] of (
    node.typeParameters?.params ?? []
  ).entries()) {
    const argument =
      args[index] ??
      (parameter.default
        ? { bindings: new Map(bindings), node: parameter.default }
        : undefined);

    if (argument) {
      bindings.set(parameter, argument);
    }
  }

  return { bindings, node };
};

const referentOf = (
  name: ESTree.Node,
  args: readonly BoundType[],
  bindings: BoundType["bindings"],
  source: SourceCode
): Referent => {
  const declarations = declarationsOf(name, source);

  if (declarations.length === 0) {
    return name.type === "Identifier"
      ? { kind: "built-in", name: name.name }
      : { kind: "elsewhere" };
  }

  const types = declarations.flatMap((node): BoundType[] => {
    if (node.type === "TSTypeParameter") {
      const bound =
        bindings.get(node) ??
        (node.constraint ? { bindings, node: node.constraint } : undefined);

      return bound ? [bound] : [];
    }

    return node.type === "TSInterfaceDeclaration" ||
      node.type === "TSTypeAliasDeclaration"
      ? [bind(node, args)]
      : [];
  });

  return declarations.some(({ type }) => type === "ImportSpecifier")
    ? { kind: "elsewhere" }
    : { kind: "declared", types };
};

/** The arguments of a type reference, or of what an interface extends. */
const argumentsOf = (
  node: ESTree.TSInterfaceHeritage | ESTree.TSTypeReference,
  bindings: BoundType["bindings"]
): BoundType[] =>
  (node.typeArguments?.params ?? []).map((argument) => ({
    bindings,
    node: argument,
  }));

/**
 * {@link seen} with {@link node}, or `undefined` when a recursive type has led
 * back to it. A type parameter with an argument is no step of a recursion: it
 * is written once and read again for every use of its type.
 */
const enter = (
  { bindings, node }: BoundType,
  seen: Seen,
  source: SourceCode
): Seen | undefined => {
  if (!REFERENCES.has(node.type)) {
    return seen;
  }

  const isBound =
    node.type === "TSTypeReference" &&
    declarationsOf(node.typeName, source).some((found) => bindings.has(found));

  if (isBound) {
    return seen;
  }

  return seen.has(node) ? undefined : new Set([...seen, node]);
};

/**
 * The members of a type that this file spells out, inherited and selected ones
 * included. A type another file declares adds none.
 */
const membersOf = (
  type: BoundType,
  source: SourceCode,
  seen: Seen = new Set()
): Members => {
  const { bindings, node } = type;
  const path = enter(type, seen, source);

  if (!path) {
    return new Map();
  }

  const all = (types: readonly BoundType[]): Members =>
    merge(types.map((inner) => membersOf(inner, source, path)));

  const here = (nodes: readonly ESTree.Node[]): Members =>
    all(nodes.map((inner) => ({ bindings, node: inner })));

  const referenced = (
    name: ESTree.Node,
    args: readonly BoundType[]
  ): Members => {
    const referent = referentOf(name, args, bindings, source);

    if (referent.kind !== "built-in") {
      return referent.kind === "declared" ? all(referent.types) : new Map();
    }

    if (MEMBER_WRAPPERS.has(referent.name)) {
      return all(args.slice(0, 1));
    }

    const [first, second] = args;

    if (referent.name === "Record" && first && second) {
      return new Map(
        [...(spelledNames(first.node) ?? [ANY_NAME])].map((key) => [
          key,
          [second],
        ])
      );
    }

    const names = second && spelledNames(second.node);

    return names && MEMBER_SELECTIONS.has(referent.name)
      ? new Map(
          [...all(args.slice(0, 1))].filter(
            ([member]) => names.has(member) === (referent.name === "Pick")
          )
        )
      : new Map();
  };

  switch (node.type) {
    case "TSIndexedAccessType": {
      const members = here([node.objectType]);

      return all(
        [...(spelledNames(node.indexType) ?? [])].flatMap((name) =>
          typesOf(members, name)
        )
      );
    }

    case "TSInterfaceDeclaration": {
      return merge([
        here(node.extends),
        writtenMembers(node.body.body, bindings),
      ]);
    }

    case "TSInterfaceHeritage": {
      return referenced(node.expression, argumentsOf(node, bindings));
    }

    case "TSIntersectionType":
    case "TSUnionType": {
      return here(node.types);
    }

    case "TSParenthesizedType":
    case "TSTypeAliasDeclaration": {
      return here([node.typeAnnotation]);
    }

    case "TSTypeLiteral": {
      return writtenMembers(node.members, bindings);
    }

    case "TSTypeReference": {
      return referenced(node.typeName, argumentsOf(node, bindings));
    }

    default: {
      return new Map();
    }
  }
};

/** The types {@link types} give the member {@link name}, as far as is known. */
export const memberTypes = (
  types: readonly BoundType[],
  name: string | undefined,
  source: SourceCode
): readonly BoundType[] =>
  typesOf(merge(types.map((type) => membersOf(type, source))), name);

/**
 * Whether {@link node} names the accessor: by its type, or as what one of the
 * functions that resolve it answers.
 */
const isAccessor = (node: ESTree.Node, source: SourceCode): boolean => {
  if (node.type !== "TSTypeReference") {
    return false;
  }

  const name = exportedName(node.typeName, source) ?? "";
  const [argument] = node.typeArguments?.params ?? [];

  return (
    ACCESSOR_TYPE.test(name) ||
    (name === "ReturnType" &&
      argument?.type === "TSTypeQuery" &&
      ACCESSOR_SOURCES.has(exportedName(argument.exprName, source) ?? ""))
  );
};

/** The nodes a type other than a reference or an object is made of. */
const innerNodes = (node: ESTree.Node): (ESTree.Node | null)[] => {
  switch (node.type) {
    case "TSArrayType":
    case "TSNamedTupleMember": {
      return [node.elementType];
    }

    case "TSConditionalType": {
      return [node.trueType, node.falseType];
    }

    case "TSIntersectionType":
    case "TSUnionType": {
      return node.types;
    }

    case "TSMappedType":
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

    default: {
      return [];
    }
  }
};

/** The types a value of the type {@link type} is made of. */
const partsOf = (
  type: BoundType,
  source: SourceCode,
  seen: Seen
): readonly BoundType[] => {
  const { bindings, node } = type;

  if (node.type === "TSInterfaceDeclaration" || node.type === "TSTypeLiteral") {
    return [...membersOf(type, source, seen).values()].flat();
  }

  if (node.type === "TSIndexedAccessType") {
    const members = membersOf(
      { bindings, node: node.objectType },
      source,
      seen
    );

    return [...(spelledNames(node.indexType) ?? [])].flatMap((name) =>
      typesOf(members, name)
    );
  }

  if (node.type !== "TSTypeReference") {
    return innerNodes(node).flatMap((inner) =>
      inner ? [{ bindings, node: inner }] : []
    );
  }

  const args = argumentsOf(node, bindings);
  const referent = referentOf(node.typeName, args, bindings, source);

  if (referent.kind === "declared") {
    return referent.types;
  }

  if (referent.kind === "built-in" && MEMBER_SELECTIONS.has(referent.name)) {
    return [...membersOf(type, source).values()].flat();
  }

  return referent.kind === "built-in" && EXTRACTIONS.has(referent.name)
    ? []
    : args;
};

/**
 * Whether a value of the type {@link type} is the accessor or holds it. A
 * function type is not followed: its own parameters are reported where it is
 * written.
 */
export const carriesAccessor = (
  type: BoundType,
  source: SourceCode,
  seen: Seen = new Set()
): boolean => {
  if (isAccessor(type.node, source)) {
    return true;
  }

  const path = enter(type, seen, source);

  return (
    path !== undefined &&
    partsOf(type, source, path).some((part) =>
      carriesAccessor(part, source, path)
    )
  );
};
