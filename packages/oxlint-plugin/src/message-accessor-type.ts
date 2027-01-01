import type { ESTree, SourceCode } from "@oxlint/plugins";

/** A type as it is written, and what its type parameters stand for there. */
export interface BoundType {
  bindings: ReadonlyMap<ESTree.Node, BoundType>;
  /** The one name the key of a mapped type stands for in one of its members. */
  name?: MemberName;
  node: ESTree.Node;
}

/** What a member that only an index signature describes is filed under. */
const ANY_NAME = Symbol("any name");

/** What call and construct signatures, and computed members, are filed under. */
const CALLED = Symbol("called");

type MemberName = string | typeof ANY_NAME | typeof CALLED;

/** The names of the members of a type whose keys are not spelled out. */
const UNKNOWN_NAMES: ReadonlySet<MemberName> = new Set([ANY_NAME]);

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

/** An element of a tuple. */
interface Slot {
  /** Whether it stands for any number of elements. */
  isOpen: boolean;
  isOptional: boolean;
  type: BoundType;
}

/** What a conditional type may answer. */
interface Answers {
  /** Whether this file tells which branch every type it checks takes. */
  isDecided: boolean;
  types: BoundType[];
}

/** The references followed so far, which end a type that leads back to itself. */
type Seen = ReadonlySet<ESTree.Node>;

/** How deep, and how far in all, the type of one parameter is read. */
const MAX_DEPTH = 100;
const MAX_READINGS = 20_000;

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
const MEMBER_WRAPPERS = new Set([
  "NonNullable",
  "Partial",
  "Readonly",
  "Required",
]);

/** The built-in types of an array. */
const ARRAY_TYPES = new Set(["Array", "ReadonlyArray"]);

/** The built-in types that keep some of the members of their argument. */
const MEMBER_SELECTIONS = new Set(["Omit", "Pick"]);

/** The built-in types that keep some of the branches of a union. */
const BRANCH_SELECTIONS = new Set(["Exclude", "Extract"]);

/** The types `NonNullable` leaves out. */
const EMPTY_TYPES = new Set<ESTree.Node["type"]>([
  "TSNullKeyword",
  "TSUndefinedKeyword",
]);

/** The types that take a value of any type. */
const TOP_TYPES = new Set<ESTree.Node["type"]>([
  "TSAnyKeyword",
  "TSUnknownKeyword",
]);

/** The types that take no object, and so no function either. */
const PRIMITIVE_TYPES = new Set<ESTree.Node["type"]>([
  "TSBigIntKeyword",
  "TSBooleanKeyword",
  "TSLiteralType",
  "TSNeverKeyword",
  "TSNullKeyword",
  "TSNumberKeyword",
  "TSStringKeyword",
  "TSSymbolKeyword",
  "TSTemplateLiteralType",
  "TSUndefinedKeyword",
  "TSVoidKeyword",
]);

/** The primitive types no value of which is of another one. */
const DISTINCT_TYPES = new Set<ESTree.Node["type"]>([
  "TSBigIntKeyword",
  "TSBooleanKeyword",
  "TSNullKeyword",
  "TSNumberKeyword",
  "TSStringKeyword",
  "TSSymbolKeyword",
  "TSUndefinedKeyword",
]);

/** The types that take no primitive. */
const PRIMITIVE_FREE_TYPES = new Set<ESTree.Node["type"]>([
  "TSArrayType",
  "TSFunctionType",
  "TSNeverKeyword",
  "TSObjectKeyword",
  "TSTupleType",
]);

/** The properties every function has. */
const FUNCTION_MEMBERS = new Set(["", "length", "name"]);

/** Where the members of an array and of the primitives come from. */
const BUILT_IN_PROTOTYPES = [
  Array.prototype,
  BigInt.prototype,
  Boolean.prototype,
  Number.prototype,
  String.prototype,
  Symbol.prototype,
];

/** The function types, and the functions `typeof` can lead to. */
const FUNCTIONS = new Set<ESTree.Node["type"]>([
  "ArrowFunctionExpression",
  "FunctionDeclaration",
  "FunctionExpression",
  "TSFunctionType",
]);

/** The types whose values are objects, functions included. */
const OBJECT_TYPES = new Set<ESTree.Node["type"]>([
  "TSArrayType",
  "TSFunctionType",
  "TSInterfaceDeclaration",
  "TSTupleType",
  "TSTypeLiteral",
]);

/** The value of a literal type, unless it is a negative number or a template. */
const literalValue = (
  node: ESTree.Node
): bigint | boolean | number | string | RegExp | null | undefined =>
  node.type === "TSLiteralType" && node.literal.type === "Literal"
    ? node.literal.value
    : undefined;

/** Whether all of {@link answers} hold, as far as they tell. */
const whetherAll = (
  answers: readonly (boolean | undefined)[]
): boolean | undefined => {
  if (answers.includes(false)) {
    return false;
  }

  return answers.includes(undefined) ? undefined : true;
};

/** Whether any of {@link answers} holds, as far as they tell. */
const whetherAny = (
  answers: readonly (boolean | undefined)[]
): boolean | undefined => {
  if (answers.includes(true)) {
    return true;
  }

  return answers.includes(undefined) ? undefined : false;
};

/** The names that all of the sets have, or `undefined` when one is unknown. */
const intersect = (
  all: readonly (ReadonlySet<MemberName> | undefined)[]
): ReadonlySet<MemberName> | undefined => {
  const known = all.flatMap((names) => (names ? [names] : []));
  const [first] = known;

  return first && known.length === all.length
    ? new Set(
        [...first].filter((name) => known.every((names) => names.has(name)))
      )
    : undefined;
};

/** Whether a key is assignable to another type, or the other way around. */
const isNameAssignable = (
  branch: BoundType,
  by: BoundType
): boolean | undefined => {
  const given = branch.name ?? literalValue(branch.node);
  const value = by.name ?? literalValue(by.node);

  if (given === undefined || given === ANY_NAME || given === CALLED) {
    return undefined;
  }

  // A key written as a number is no string, and its name does not tell.
  if (by.name === undefined && DISTINCT_TYPES.has(by.node.type)) {
    return /^\d/u.test(String(given))
      ? undefined
      : by.node.type === "TSStringKeyword";
  }

  return value === undefined || value === ANY_NAME || value === CALLED
    ? undefined
    : String(given) === String(value);
};

/** The type a tuple gives an element, without the name or the `?` beside it. */
const writtenType = (element: ESTree.Node): ESTree.Node => {
  if (element.type === "TSNamedTupleMember") {
    return writtenType(element.elementType);
  }

  return element.type === "TSOptionalType" ? element.typeAnnotation : element;
};

/**
 * Whether the accessor, which requires a key and answers a string, is
 * assignable to {@link node}, or `undefined` where that takes knowing the keys.
 */
const takesAccessor = (node: ESTree.Node): boolean | undefined => {
  if (
    node.type === "TSArrayType" ||
    node.type === "TSTupleType" ||
    (node.type === "TSTypeLiteral" &&
      node.members.some(
        (member) =>
          member.type === "TSPropertySignature" &&
          !member.optional &&
          !FUNCTION_MEMBERS.has(memberName(member.key, member.computed) ?? "")
      ))
  ) {
    return false;
  }

  if (node.type === "TSFunctionType") {
    const answer = node.returnType?.typeAnnotation.type;

    return node.params.length === 0 ||
      (answer !== undefined &&
        answer !== "TSStringKeyword" &&
        answer !== "TSVoidKeyword" &&
        PRIMITIVE_TYPES.has(answer))
      ? false
      : undefined;
  }

  return node.type === "TSObjectKeyword" ||
    (node.type === "TSTypeReference" &&
      node.typeName.type === "Identifier" &&
      node.typeName.name === "Function")
    ? true
    : undefined;
};

/** The built-in types that answer something other than their argument. */
const EXTRACTIONS = new Set([
  "ConstructorParameters",
  "InstanceType",
  "Parameters",
  "ReturnType",
  "ThisParameterType",
]);

/** The name of a member, unless it is computed. */
export const memberName = (
  key: ESTree.Node,
  computed: boolean
): string | undefined => {
  if (key.type === "Literal") {
    return String(key.value);
  }

  return key.type === "Identifier" && !computed ? key.name : undefined;
};

/** The pattern of a parameter, without its default, modifier, or `...`. */
const patternOf = (param: ESTree.Node): ESTree.Node => {
  if (param.type === "TSParameterProperty") {
    return patternOf(param.parameter);
  }

  return param.type === "AssignmentPattern" ? param.left : param;
};

/** What the parameter {@link param} is annotated with, or nothing. */
export const annotationOf = (
  param: ESTree.Node,
  bindings: BoundType["bindings"] = new Map()
): BoundType[] => {
  const pattern = patternOf(param);

  return "typeAnnotation" in pattern &&
    pattern.typeAnnotation?.type === "TSTypeAnnotation"
    ? [{ bindings, node: pattern.typeAnnotation.typeAnnotation }]
    : [];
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

const signatureName = (signature: ESTree.TSSignature): MemberName => {
  switch (signature.type) {
    case "TSIndexSignature": {
      return ANY_NAME;
    }

    case "TSMethodSignature":
    case "TSPropertySignature": {
      return memberName(signature.key, signature.computed) ?? CALLED;
    }

    default: {
      return CALLED;
    }
  }
};

const writtenMembers = (
  signatures: readonly ESTree.TSSignature[],
  bindings: BoundType["bindings"]
): Members =>
  merge(
    signatures.map((signature): Members => {
      const name = signatureName(signature);

      // A method is a function type of its own.
      const node =
        signature.type === "TSIndexSignature" ||
        signature.type === "TSPropertySignature"
          ? signature.typeAnnotation?.typeAnnotation
          : signature;

      return node ? new Map([[name, [{ bindings, node }]]]) : new Map();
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

/** The arguments of a type reference, or of what an interface extends. */
const argumentsOf = (
  node: ESTree.TSInterfaceHeritage | ESTree.TSTypeReference,
  bindings: BoundType["bindings"]
): BoundType[] =>
  (node.typeArguments?.params ?? []).map((argument) => ({
    bindings,
    node: argument,
  }));

/** The nodes a type other than a reference or an object is made of. */
const innerNodes = (node: ESTree.Node): (ESTree.Node | null)[] => {
  switch (node.type) {
    case "TSArrayType":
    case "TSNamedTupleMember": {
      return [node.elementType];
    }

    case "TSUnionType": {
      return node.types;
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

    default: {
      return [];
    }
  }
};

/** The name of a type parameter, or of the key of a mapped type. */
const parameterName = (parameter: ESTree.Node): string => {
  if (parameter.type === "TSTypeParameter") {
    return parameter.name.name;
  }

  return parameter.type === "TSMappedType" ? parameter.key.name : "";
};

/**
 * Reads the types of one file, following the names it declares, their members,
 * and the built-in types listed above. It is no type checker: oxlint gives a
 * rule no type information, so a type computed in any other way is taken for
 * one that does not hold the accessor. A condition it cannot decide counts both
 * branches, because dropping the wrong one would let an accessor through.
 */
export class TypeReader {
  readonly #source: SourceCode;

  #depth = 0;

  #readings = 0;

  constructor(source: SourceCode) {
    this.#source = source;
  }

  /**
   * Whether a value of the type {@link type} is the accessor or holds it, or
   * is a function a generic type hands it to. Any other function is reported
   * where its parameters are written.
   */
  carriesAccessor(type: BoundType, seen: Seen = new Set()): boolean {
    return this.#limited(() => this.#readCarriesAccessor(type, seen), false);
  }

  #readCarriesAccessor(type: BoundType, seen: Seen): boolean {
    if (this.#isAccessor(type.node)) {
      return true;
    }

    const path = this.#enter(type, seen);

    return (
      path !== undefined &&
      this.#partsOf(type, path).some((part) => this.carriesAccessor(part, path))
    );
  }

  /** The types {@link types} give the member {@link name}, as far as is known. */
  memberTypes(
    types: readonly BoundType[],
    name: string | undefined
  ): readonly BoundType[] {
    return typesOf(merge(types.map((type) => this.#membersOf(type))), name);
  }

  /** The types {@link types} give the element at {@link position}. */
  elementTypes(
    types: readonly BoundType[],
    position: number
  ): readonly BoundType[] {
    return types.flatMap((type) =>
      this.#branchesOf(type, new Set()).flatMap((branch) =>
        this.#elementTypes(branch, String(position))
      )
    );
  }

  /** The branches of a union, through the names it is declared under. */
  #branchesOf(type: BoundType, seen: Seen): BoundType[] {
    return this.#limited(() => this.#readBranchesOf(type, seen), []);
  }

  #readBranchesOf(type: BoundType, seen: Seen): BoundType[] {
    const { bindings, node } = type;

    if (type.name !== undefined || this.#isAccessor(node)) {
      return [type];
    }

    const path = this.#enter(type, seen);

    if (!path) {
      return [];
    }

    const all = (types: readonly BoundType[]): BoundType[] =>
      types.flatMap((inner) => this.#branchesOf(inner, path));

    switch (node.type) {
      case "TSParenthesizedType":
      case "TSTypeAliasDeclaration": {
        return all([{ bindings, node: node.typeAnnotation }]);
      }

      case "TSConditionalType": {
        const { isDecided, types } = this.#conditionalTypes(
          node,
          bindings,
          path
        );

        // Both branches of an open condition would read as a union of the two.
        return isDecided ? all(types) : [type];
      }

      case "TSIndexedAccessType": {
        const types = this.#indexedTypes(node, bindings, path);

        return types.length > 0 ? all(types) : [type];
      }

      case "TSTypeReference": {
        const args = argumentsOf(node, bindings);
        const referent = this.#referentOf(node.typeName, args, bindings);

        if (referent.kind === "declared") {
          return all(referent.types);
        }

        return referent.kind === "built-in"
          ? this.#selectedBranches(referent.name, type, args, path)
          : [type];
      }

      case "TSUnionType": {
        return all(node.types.map((inner) => ({ bindings, node: inner })));
      }

      default: {
        return [type];
      }
    }
  }

  /**
   * The types a conditional type may answer, for all this file tells. One that
   * checks a type parameter is decided for each branch of its argument alone.
   */
  #conditionalTypes(
    { checkType, extendsType, falseType, trueType }: ESTree.TSConditionalType,
    bindings: BoundType["bindings"],
    seen: Seen
  ): Answers {
    const by = this.#branchesOf({ bindings, node: extendsType }, seen);
    const branches = this.#branchesOf({ bindings, node: checkType }, seen);

    const [declared] =
      checkType.type === "TSTypeReference"
        ? this.#declarationsOf(checkType.typeName)
        : [];

    const parameter = declared && bindings.has(declared) ? declared : undefined;

    // What the caller gives may be narrower than the constraint tells.
    if (!parameter && declared?.type === "TSTypeParameter") {
      return {
        isDecided: false,
        types: [trueType, falseType].map((node) => ({ bindings, node })),
      };
    }

    if (parameter) {
      const answers = branches.flatMap((branch) =>
        branch.node.type === "TSNeverKeyword"
          ? []
          : [
              {
                answer: this.#isAssignableToAny(branch, by, seen),
                bound: new Map([...bindings, [parameter, branch]]),
              },
            ]
      );

      return {
        isDecided: answers.every(({ answer }) => answer !== undefined),
        types: answers.flatMap(({ answer, bound }) => [
          ...(answer === false ? [] : [{ bindings: bound, node: trueType }]),
          ...(answer === true ? [] : [{ bindings: bound, node: falseType }]),
        ]),
      };
    }

    const answers = branches.map((branch) =>
      this.#isAssignableToAny(branch, by, seen)
    );

    const isAlways =
      answers.length > 0 && answers.every((answer) => answer === true);

    const types = [
      ...(answers.includes(false) ? [] : [{ bindings, node: trueType }]),
      ...(isAlways ? [] : [{ bindings, node: falseType }]),
    ];

    return { types, isDecided: types.length === 1 };
  }

  /** The declarations, imports included, that {@link name} refers to. */
  #declarationsOf(name: ESTree.Node): ESTree.Node[] {
    return name.type === "Identifier"
      ? this.#declarationsAt(name, name.name)
      : [];
  }

  /** The declarations, imports included, that {@link word} names at {@link node}. */
  #declarationsAt(node: ESTree.Node, word: string): ESTree.Node[] {
    let scope: ReturnType<SourceCode["getScope"]> | null =
      this.#source.getScope(node);

    while (scope && !scope.set.has(word)) {
      scope = scope.upper;
    }

    return scope?.set.get(word)?.defs.map((found) => found.node) ?? [];
  }

  /**
   * The types of the element {@link index} of an array or a tuple, or of every
   * element where the index is no literal.
   */
  #elementTypes(type: BoundType, index: string): BoundType[] {
    return this.#limited(() => this.#readElementTypes(type, index), []);
  }

  #readElementTypes({ bindings, node }: BoundType, index: string): BoundType[] {
    if (node.type === "TSTypeOperator") {
      return this.#elementTypes({ bindings, node: node.typeAnnotation }, index);
    }

    if (/^["']\D/u.test(index)) {
      return [];
    }

    if (node.type === "TSArrayType") {
      return [{ bindings, node: node.elementType }];
    }

    if (node.type === "TSTypeReference") {
      const args = argumentsOf(node, bindings);
      const referent = this.#referentOf(node.typeName, args, bindings);

      return referent.kind === "built-in" && ARRAY_TYPES.has(referent.name)
        ? args
        : [];
    }

    if (node.type !== "TSTupleType") {
      return [];
    }

    const slots = this.#slotsOf({ bindings, node });
    const digits = /^["']?(?<digits>\d+)["']?$/u.exec(index)?.groups?.digits;
    const open = slots.findIndex(({ isOpen }) => isOpen);
    const position = Number(digits);

    const reached =
      digits === undefined
        ? slots
        : slots.slice(
            ...(open === -1 || position < open
              ? [position, position + 1]
              : [open])
          );

    return reached.map(({ type }) => type);
  }

  /** The elements of a tuple, those of the tuples it spreads included. */
  #slotsOf(tuple: BoundType): Slot[] {
    return this.#limited(() => this.#readSlotsOf(tuple), []);
  }

  #readSlotsOf({ bindings, node }: BoundType): Slot[] {
    if (node.type === "TSTypeOperator") {
      return this.#slotsOf({ bindings, node: node.typeAnnotation });
    }

    if (node.type !== "TSTupleType") {
      return [];
    }

    return node.elementTypes.flatMap((element): Slot[] => {
      const isOptional =
        element.type === "TSOptionalType" ||
        (element.type === "TSNamedTupleMember" && element.optional);

      const type = { bindings, node: writtenType(element) };

      if (type.node.type !== "TSRestType") {
        return [{ isOptional, type, isOpen: false }];
      }

      const rested = { bindings, node: writtenType(type.node.typeAnnotation) };
      const branches = this.#branchesOf(rested, new Set());
      const [branch] = branches;

      if (branch && branches.length === 1 && this.#arrayOf(branch)?.isTuple) {
        return this.#slotsOf(branch);
      }

      const spread = branches.flatMap((one) =>
        this.#elementTypes(one, "number")
      );

      return (spread.length > 0 ? spread : [rested]).map((one) => ({
        isOpen: true,
        isOptional: false,
        type: one,
      }));
    });
  }

  /**
   * {@link seen} with the node of {@link type}, or `undefined` when a recursive
   * type has led back to it. A type parameter with an argument is no step of a
   * recursion: it is written once and read again for every use of its type.
   */
  #enter({ bindings, node }: BoundType, seen: Seen): Seen | undefined {
    if (
      !REFERENCES.has(node.type) ||
      (node.type === "TSTypeReference" &&
        this.#declarationsOf(node.typeName).some((found) =>
          bindings.has(found)
        ))
    ) {
      return seen;
    }

    return seen.has(node) ? undefined : new Set([...seen, node]);
  }

  /**
   * Runs one step of a reading, or answers {@link otherwise} past the limits.
   * TypeScript refuses a type that never ends, and the rule still has to come
   * back from one while it is being written.
   */
  #limited<T>(read: () => T, otherwise: T): T {
    if (this.#depth === 0) {
      this.#readings = 0;
    }

    if (this.#depth >= MAX_DEPTH || this.#readings >= MAX_READINGS) {
      return otherwise;
    }

    this.#depth += 1;
    this.#readings += 1;

    try {
      return read();
    } finally {
      this.#depth -= 1;
    }
  }

  /** The name {@link name} is exported under, or the one it is written as. */
  #exportedName(name: ESTree.Node): string | undefined {
    if (name.type === "TSQualifiedName") {
      return name.right.name;
    }

    if (name.type !== "Identifier") {
      return undefined;
    }

    const [declaration] = this.#declarationsOf(name);

    return declaration?.type === "ImportSpecifier" &&
      declaration.imported.type === "Identifier"
      ? declaration.imported.name
      : name.name;
  }

  /**
   * The parameters of a function type that take the accessor through what a
   * type parameter stands for, and so do not show it where they are written.
   */
  #handedTypes(
    params: readonly ESTree.Node[],
    bindings: BoundType["bindings"],
    seen: Seen
  ): BoundType[] {
    return bindings.size === 0
      ? []
      : params.flatMap((param) =>
          annotationOf(param).some((type) => this.carriesAccessor(type, seen))
            ? []
            : annotationOf(param, bindings)
        );
  }

  /** The types `Props["name"]` names, or those of every member it may name. */
  #indexedTypes(
    { indexType, objectType }: ESTree.TSIndexedAccessType,
    bindings: BoundType["bindings"],
    seen: Seen
  ): BoundType[] {
    const members = this.#membersOf({ bindings, node: objectType }, seen);
    const names = this.#namesOf({ bindings, node: indexType }, seen);

    const indexes = names
      ? [...names].map((name) => JSON.stringify(String(name)))
      : this.#branchesOf({ bindings, node: indexType }, seen).map(({ node }) =>
          this.#source.getText(node)
        );

    return [
      ...(names
        ? [...names].flatMap((name) => typesOf(members, name))
        : [...members.values()].flat()),
      ...this.#branchesOf({ bindings, node: objectType }, seen).flatMap(
        (type) => indexes.flatMap((index) => this.#elementTypes(type, index))
      ),
    ];
  }

  #innerTypes({ bindings, node }: BoundType, seen: Seen): BoundType[] {
    return node.type === "TSConditionalType"
      ? this.#conditionalTypes(node, bindings, seen).types
      : innerNodes(node).flatMap((inner) =>
          inner ? [{ bindings, node: inner }] : []
        );
  }

  /**
   * Whether {@link node} names the accessor: by its type, or as what one of the
   * functions that resolve it answers.
   */
  #isAccessor(node: ESTree.Node): boolean {
    if (node.type === "TSImportType") {
      const { qualifier } = node;

      const last =
        qualifier?.type === "TSQualifiedName" ? qualifier.right : qualifier;

      return last?.type === "Identifier" && ACCESSOR_TYPE.test(last.name);
    }

    if (node.type !== "TSTypeReference") {
      return false;
    }

    const name = this.#exportedName(node.typeName) ?? "";
    const [argument] = node.typeArguments?.params ?? [];

    return (
      ACCESSOR_TYPE.test(name) ||
      (name === "ReturnType" &&
        argument?.type === "TSTypeQuery" &&
        ACCESSOR_SOURCES.has(this.#exportedName(argument.exprName) ?? ""))
    );
  }

  /** The members of a mapped type, whose key stands for all of its names. */
  #mappedMembers(
    node: ESTree.TSMappedType,
    bindings: BoundType["bindings"],
    seen: Seen
  ): Members {
    const { typeAnnotation: annotation } = node;

    if (!annotation) {
      return new Map();
    }

    const key: BoundType = { bindings, node: node.constraint };
    const names = this.#namesOf(key, seen);

    const keys: BoundType[] = names
      ? [...names].map((name) => ({ ...key, name }))
      : [key];

    return merge(
      keys.map((bound): Members => {
        const inside = new Map([...bindings, [node, bound]]);
        const value: BoundType = { bindings: inside, node: annotation };

        const own: ReadonlySet<MemberName> =
          bound.name === undefined ? UNKNOWN_NAMES : new Set([bound.name]);

        const given = node.nameType
          ? (this.#namesOf({ bindings: inside, node: node.nameType }, seen) ??
            UNKNOWN_NAMES)
          : own;

        return new Map([...given].map((name) => [name, [value]]));
      })
    );
  }

  /**
   * The members of a type that this file spells out, inherited and selected
   * ones included. What another file declares adds those of its arguments.
   */
  #membersOf(type: BoundType, seen: Seen = new Set()): Members {
    return this.#limited(() => this.#readMembersOf(type, seen), new Map());
  }

  #readMembersOf(type: BoundType, seen: Seen): Members {
    const { bindings, node } = type;
    const path = this.#enter(type, seen);

    if (!path) {
      return new Map();
    }

    const all = (types: readonly BoundType[]): Members =>
      merge(types.map((inner) => this.#membersOf(inner, path)));

    const here = (nodes: readonly ESTree.Node[]): Members =>
      all(nodes.map((inner) => ({ bindings, node: inner })));

    switch (node.type) {
      case "TSConditionalType": {
        return all(this.#conditionalTypes(node, bindings, path).types);
      }

      case "TSIndexedAccessType": {
        return all(this.#indexedTypes(node, bindings, path));
      }

      case "TSInterfaceDeclaration": {
        return new Map([
          ...here(node.extends),
          ...writtenMembers(node.body.body, bindings),
        ]);
      }

      case "TSInterfaceHeritage":
      case "TSTypeReference": {
        return this.#referencedMembers(node, bindings, path);
      }

      case "TSIntersectionType": {
        const constituents = node.types.map((inner) => ({
          branches: this.#branchesOf({ bindings, node: inner }, path).map(
            (branch) => this.#membersOf(branch, path)
          ),
          members: here([inner]),
        }));

        const names = new Set(
          constituents.flatMap(({ members }) => [...members.keys()])
        );

        return new Map(
          [...names].map((name) => {
            const declaring = constituents.filter(({ members }) =>
              members.has(name)
            );

            const types = declaring.map(({ members }) =>
              typesOf(members, name)
            );

            // A branch without the member leaves it as the others declare it.
            const isShared = declaring.every(({ branches }) =>
              branches.every((members) => members.has(name))
            );

            return [name, isShared ? this.#narrowedTypes(types) : types.flat()];
          })
        );
      }

      case "TSUnionType": {
        return here(node.types);
      }

      case "TSMappedType": {
        return this.#mappedMembers(node, bindings, path);
      }

      case "TSParenthesizedType":
      case "TSTypeAliasDeclaration": {
        return here([node.typeAnnotation]);
      }

      case "TSTypeLiteral": {
        return writtenMembers(node.members, bindings);
      }

      default: {
        return new Map();
      }
    }
  }

  /** The names a type of strings spells out, or `undefined` when it does not. */
  #namesOf(type: BoundType, seen: Seen): ReadonlySet<MemberName> | undefined {
    return this.#limited(() => this.#readNamesOf(type, seen), undefined);
  }

  #readNamesOf(
    type: BoundType,
    seen: Seen
  ): ReadonlySet<MemberName> | undefined {
    const { bindings, name, node } = type;

    if (name !== undefined) {
      return new Set([name]);
    }

    const path = this.#enter(type, seen);

    if (!path) {
      return undefined;
    }

    if (node.type === "TSLiteralType") {
      return node.literal.type === "Literal"
        ? new Set([String(node.literal.value)])
        : undefined;
    }

    if (node.type === "TSNeverKeyword") {
      return new Set();
    }

    if (node.type === "TSIntersectionType") {
      return this.#sharedNames(
        node.types.map((inner) => ({ bindings, node: inner })),
        path
      );
    }

    if (node.type === "TSTypeOperator" && node.operator === "keyof") {
      const branches = this.#branchesOf(
        { bindings, node: node.typeAnnotation },
        path
      );

      return intersect(branches.map((branch) => this.#keysOf(branch, path)));
    }

    if (node.type === "TSTypeReference") {
      return this.#referencedNames(node, bindings, path);
    }

    if (node.type === "TSTypeOperator") {
      return undefined;
    }

    return this.#unionOfNames(this.#innerTypes(type, path), path);
  }

  /**
   * Whether the branch {@link branch} of a union is assignable to {@link by},
   * or `undefined` where this file does not tell.
   */
  #isAssignable(
    branch: BoundType,
    by: BoundType,
    seen: Seen
  ): boolean | undefined {
    const answer = this.#isPlainlyAssignable(branch, by);

    if (answer !== undefined || !OBJECT_TYPES.has(branch.node.type)) {
      return answer;
    }

    const members = this.#membersOf(branch, seen);

    const isRefused = [...this.#membersOf(by, seen)].some(([name, types]) => {
      const own = typesOf(members, name).flatMap((type) =>
        this.#branchesOf(type, seen)
      );

      return (
        own.length > 0 &&
        own.every((type) =>
          types.every(
            (other) => this.#isPlainlyAssignable(type, other) === false
          )
        )
      );
    });

    return isRefused ? false : undefined;
  }

  /** {@link TypeReader.#isAssignable}, to any branch of a union. */
  #isAssignableToAny(
    branch: BoundType,
    by: readonly BoundType[],
    seen: Seen
  ): boolean | undefined {
    return whetherAny(by.map((type) => this.#isAssignable(branch, type, seen)));
  }

  /** {@link TypeReader.#isAssignable}, without comparing any member. */
  #isPlainlyAssignable(type: BoundType, other: BoundType): boolean | undefined {
    return this.#limited(
      () => this.#readIsPlainlyAssignable(type, other),
      undefined
    );
  }

  #readIsPlainlyAssignable(
    type: BoundType,
    other: BoundType
  ): boolean | undefined {
    const branches = this.#branchesOf(type, new Set());
    const others = this.#branchesOf(other, new Set());
    const [branch] = branches;
    const [by] = others;

    if (!branch || !by) {
      return undefined;
    }

    if (branches.length > 1 || others.length > 1) {
      return whetherAll(
        branches.map((one) =>
          whetherAny(
            others.map((given) => this.#isPlainlyAssignable(one, given))
          )
        )
      );
    }

    if (
      branch.node.type === "TSNeverKeyword" ||
      TOP_TYPES.has(by.node.type) ||
      this.#isSame(branch, by)
    ) {
      return true;
    }

    if (branch.name !== undefined || by.name !== undefined) {
      return isNameAssignable(branch, by);
    }

    if (this.#arrayOf(branch) ?? this.#arrayOf(by)) {
      return this.#isArrayAssignable(branch, by);
    }

    const isAccessor = this.#isAccessor(branch.node);
    const isObject = isAccessor || OBJECT_TYPES.has(branch.node.type);

    if (isObject && PRIMITIVE_TYPES.has(by.node.type)) {
      return false;
    }

    if (isObject && by.node.type === "TSObjectKeyword") {
      return true;
    }

    if (!isAccessor) {
      return (
        this.#isPrimitiveAssignable(branch.node, by.node) ??
        this.#isObjectAssignable(branch, by)
      );
    }

    return this.#isAccessor(by.node) || takesAccessor(by.node);
  }

  /**
   * The types that the function types among {@link types} are written to answer.
   * `typeof` leads to a function of this file that annotates its answer.
   */
  #returnedTypes(types: readonly BoundType[], seen: Seen): BoundType[] {
    return types.flatMap((type) =>
      this.#branchesOf(type, seen).flatMap(({ bindings, node }) => {
        const functions =
          node.type === "TSTypeQuery"
            ? this.#declarationsOf(node.exprName).map((found) =>
                found.type === "VariableDeclarator" && found.init
                  ? found.init
                  : found
              )
            : [node];

        return functions.flatMap((fn) =>
          FUNCTIONS.has(fn.type) &&
          "returnType" in fn &&
          fn.returnType?.type === "TSTypeAnnotation"
            ? [{ bindings, node: fn.returnType.typeAnnotation }]
            : []
        );
      })
    );
  }

  /** Whether {@link type} may be more than the members read from it tell. */
  #isOpen({ bindings, node }: BoundType): boolean {
    if (node.type !== "TSTypeReference") {
      return node.type === "TSConditionalType";
    }

    const referent = this.#referentOf(node.typeName, [], bindings);

    return (
      referent.kind === "elsewhere" ||
      (referent.kind === "built-in" && BRANCH_SELECTIONS.has(referent.name))
    );
  }

  /** What kind of array {@link type} is, or `undefined` when it is none. */
  #arrayOf({
    bindings,
    node,
  }: BoundType): { isReadonly: boolean; isTuple: boolean } | undefined {
    if (node.type === "TSTypeOperator" && node.operator === "readonly") {
      return {
        isReadonly: true,
        isTuple: node.typeAnnotation.type === "TSTupleType",
      };
    }

    if (node.type === "TSTypeReference") {
      const referent = this.#referentOf(node.typeName, [], bindings);

      return referent.kind === "built-in" && ARRAY_TYPES.has(referent.name)
        ? { isReadonly: referent.name === "ReadonlyArray", isTuple: false }
        : undefined;
    }

    return node.type === "TSArrayType" || node.type === "TSTupleType"
      ? { isReadonly: false, isTuple: node.type === "TSTupleType" }
      : undefined;
  }

  /** {@link TypeReader.#isAssignable}, where either of the two is an array. */
  #isArrayAssignable(branch: BoundType, by: BoundType): boolean | undefined {
    const from = this.#arrayOf(branch);
    const to = this.#arrayOf(by);

    if (!from) {
      return this.#isAccessor(branch.node) ||
        branch.node.type === "TSFunctionType" ||
        this.#primitiveOf(branch.node) ||
        this.#propertiesOf(branch.node)?.has("length") === false
        ? false
        : undefined;
    }

    if (!to) {
      if (by.node.type === "TSObjectKeyword") {
        return true;
      }

      return this.#isAccessor(by.node) ||
        by.node.type === "TSFunctionType" ||
        PRIMITIVE_TYPES.has(by.node.type)
        ? false
        : this.#isBuiltInAssignable(by.node);
    }

    if (from.isReadonly && !to.isReadonly) {
      return false;
    }

    if (to.isTuple) {
      return this.#isTupleAssignable(
        from.isTuple ? this.#slotsOf(branch) : undefined,
        this.#slotsOf(by)
      );
    }

    return whetherAll(
      this.#elementTypes(branch, "number").flatMap((element) =>
        this.#elementTypes(by, "number").map((other) =>
          this.#isPlainlyAssignable(element, other)
        )
      )
    );
  }

  /**
   * {@link TypeReader.#isAssignable}, for one part of an object or a tuple. A
   * union that does not fit stays open, because each branch of it may meet
   * another branch of a union the whole is compared with.
   */
  #isPartAssignable(part: BoundType, other: BoundType): boolean | undefined {
    const answer = this.#isPlainlyAssignable(part, other);

    return answer === false && this.#branchesOf(part, new Set()).length > 1
      ? undefined
      : answer;
  }

  /**
   * {@link TypeReader.#isAssignable}, for a tuple, or an array when there are no
   * {@link given} slots, and a tuple.
   */
  #isTupleAssignable(
    given: readonly Slot[] | undefined,
    wanted: readonly Slot[]
  ): boolean | undefined {
    const isLoose = ({ isOpen, isOptional }: Slot): boolean =>
      isOpen || isOptional;

    if (wanted.some(isLoose)) {
      return undefined;
    }

    if (!given || given.length !== wanted.length || given.some(isLoose)) {
      return false;
    }

    return whetherAll(
      wanted.map(({ type }, index) => {
        const own = given[index]?.type;

        return own && this.#isPartAssignable(own, type);
      })
    );
  }

  /**
   * Whether an array or a primitive is assignable to the object type
   * {@link node}: it is to an empty one, and to none with a property of its own.
   */
  #isBuiltInAssignable(node: ESTree.Node): boolean | undefined {
    const properties = this.#propertiesOf(node);

    if (properties?.size === 0) {
      return true;
    }

    return [...(properties ?? [])].some(
      ([name, { optional }]) =>
        !optional &&
        !/^\d/u.test(name) &&
        !BUILT_IN_PROTOTYPES.some((prototype) => name in prototype)
    )
      ? false
      : undefined;
  }

  /**
   * {@link TypeReader.#isAssignable}, for an object type or a primitive and an
   * object type, where this file declares them in full.
   */
  #isObjectAssignable(branch: BoundType, by: BoundType): boolean | undefined {
    const to = this.#propertiesOf(by.node);

    if (EMPTY_TYPES.has(branch.node.type)) {
      return to ? false : undefined;
    }

    if (this.#primitiveOf(branch.node)) {
      return this.#isBuiltInAssignable(by.node);
    }

    const from = this.#propertiesOf(branch.node);

    if (!from || !to) {
      return undefined;
    }

    // TypeScript refuses a type that shares none of only optional properties.
    if (
      from.size > 0 &&
      to.size > 0 &&
      [...to].every(([name, { optional }]) => optional && !from.has(name))
    ) {
      return false;
    }

    return whetherAll(
      [...to].map(([name, wanted]) => {
        const given = from.get(name);

        if (!given) {
          return wanted.optional === true;
        }

        if (given.optional && !wanted.optional) {
          return false;
        }

        const own = given.typeAnnotation?.typeAnnotation;
        const other = wanted.typeAnnotation?.typeAnnotation;

        return own && other
          ? this.#isPartAssignable(
              { bindings: branch.bindings, node: own },
              { bindings: by.bindings, node: other }
            )
          : undefined;
      })
    );
  }

  /**
   * Whether the object type {@link type}, which no member was found in, is known
   * to have none.
   */
  #isEmpty(type: BoundType, seen: Seen): boolean {
    return this.#branchesOf(type, seen).every(({ bindings, node }) => {
      if (node.type === "TSMappedType") {
        return (
          this.#namesOf({ bindings, node: node.constraint }, seen) !== undefined
        );
      }

      if (node.type !== "TSTypeReference") {
        return this.#propertiesOf(node)?.size === 0;
      }

      const args = argumentsOf(node, bindings);
      const referent = this.#referentOf(node.typeName, args, bindings);
      const [first, second] = args;

      if (referent.kind !== "built-in" || !first) {
        return false;
      }

      if (referent.name === "Record") {
        return this.#namesOf(first, seen) !== undefined;
      }

      return (
        MEMBER_SELECTIONS.has(referent.name) &&
        second !== undefined &&
        this.#namesOf(second, seen) !== undefined &&
        (this.#membersOf(first, seen).size > 0 || this.#isEmpty(first, seen))
      );
    });
  }

  /** The properties of an object type, unless there may be more to it. */
  #propertiesOf(
    node: ESTree.Node
  ): ReadonlyMap<string, ESTree.TSPropertySignature> | undefined {
    const signatures =
      node.type === "TSInterfaceDeclaration" &&
      node.extends.length === 0 &&
      this.#declarationsOf(node.id).length === 1
        ? node.body.body
        : undefined;

    const members = node.type === "TSTypeLiteral" ? node.members : signatures;
    const properties = new Map<string, ESTree.TSPropertySignature>();

    for (const member of members ?? []) {
      const name =
        member.type === "TSPropertySignature"
          ? memberName(member.key, member.computed)
          : undefined;

      if (member.type !== "TSPropertySignature" || name === undefined) {
        return undefined;
      }

      properties.set(name, member);
    }

    return members ? properties : undefined;
  }

  /** {@link TypeReader.#isAssignable}, for a primitive or a literal of one. */
  #isPrimitiveAssignable(
    branch: ESTree.Node,
    by: ESTree.Node
  ): boolean | undefined {
    const kind = this.#primitiveOf(branch);
    const other = this.#primitiveOf(by);

    if (kind && by.type === "TSVoidKeyword") {
      return kind === "TSUndefinedKeyword";
    }

    if (!kind || !other) {
      return kind && (PRIMITIVE_FREE_TYPES.has(by.type) || this.#isAccessor(by))
        ? false
        : undefined;
    }

    if (kind !== other) {
      return false;
    }

    if (DISTINCT_TYPES.has(by.type)) {
      return true;
    }

    const value = literalValue(by);

    // `boolean` is the two literals at once, and one of them may be assignable.
    if (value === undefined || branch.type === "TSBooleanKeyword") {
      return undefined;
    }

    if (DISTINCT_TYPES.has(branch.type)) {
      return false;
    }

    const given = literalValue(branch);

    return given === undefined ? undefined : given === value;
  }

  /** The primitive type that {@link node} is, or is a literal of. */
  #primitiveOf(node: ESTree.Node): ESTree.Node["type"] | undefined {
    if (DISTINCT_TYPES.has(node.type)) {
      return node.type;
    }

    if (node.type === "TSTemplateLiteralType") {
      return "TSStringKeyword";
    }

    if (node.type !== "TSLiteralType") {
      return undefined;
    }

    const text = this.#source.getText(node);

    if (/^["'`]/u.test(text)) {
      return "TSStringKeyword";
    }

    if (text === "true" || text === "false") {
      return "TSBooleanKeyword";
    }

    return text.endsWith("n") ? "TSBigIntKeyword" : "TSNumberKeyword";
  }

  /**
   * Whether two types are written alike, with the names in them standing for the
   * same declarations and the same arguments.
   */
  #isSame(type: BoundType, other: BoundType): boolean {
    const text = this.#source.getText(type.node);
    const words = new Set(text.split(/\W+/u));

    const isGivenAlike = (from: BoundType, to: BoundType): boolean =>
      [...from.bindings].every(([parameter, bound]) => {
        const given = to.bindings.get(parameter);

        return (
          !words.has(parameterName(parameter)) ||
          (given !== undefined && this.#isSame(bound, given))
        );
      });

    const isNamedAlike = (word: string): boolean => {
      const [own] = this.#declarationsAt(type.node, word);
      const [given] = this.#declarationsAt(other.node, word);

      return own === given;
    };

    return (
      type.name === other.name &&
      text === this.#source.getText(other.node) &&
      [...words].every(isNamedAlike) &&
      isGivenAlike(type, other) &&
      isGivenAlike(other, type)
    );
  }

  /**
   * The branches the built-in type {@link name} leaves of its first argument,
   * or {@link type} itself where that is not one of them, or where this file
   * does not tell for every branch.
   */
  #selectedBranches(
    name: string,
    type: BoundType,
    args: readonly BoundType[],
    seen: Seen
  ): BoundType[] {
    const [from = [], by = []] = args.map((arg) => this.#branchesOf(arg, seen));

    if (name === "ReturnType") {
      const returned = this.#returnedTypes(args, seen);

      return returned.length > 0
        ? returned.flatMap((inner) => this.#branchesOf(inner, seen))
        : [type];
    }

    if (name === "NonNullable") {
      return from.filter(({ node }) => !EMPTY_TYPES.has(node.type));
    }

    return BRANCH_SELECTIONS.has(name) &&
      from.every(
        (branch) => this.#isAssignableToAny(branch, by, seen) !== undefined
      )
      ? this.#keptBranches(name, args, seen)
      : [type];
  }

  /**
   * The branches of a union that `Exclude` or `Extract` keeps, and those it is
   * not known to drop.
   */
  #keptBranches(
    name: string,
    args: readonly BoundType[],
    seen: Seen
  ): BoundType[] {
    const [from = [], by = []] = args.map((type) =>
      this.#branchesOf(type, seen)
    );

    return from.filter(
      (branch) =>
        this.#isAssignableToAny(branch, by, seen) !== (name === "Exclude")
    );
  }

  /**
   * What is left of the types that a value has to meet at once: the branches of
   * each that none of the others is known to refuse. Only a primitive refuses
   * one here, because a function can have the members of an object type as well.
   */
  #narrowedTypes(all: readonly (readonly BoundType[])[]): BoundType[] {
    const groups = all.map((types) =>
      types.flatMap((type) => this.#branchesOf(type, new Set()))
    );

    const isRefused = (
      branch: BoundType,
      others: readonly BoundType[]
    ): boolean =>
      others.length > 0 &&
      others.every(
        (type) =>
          PRIMITIVE_TYPES.has(type.node.type) &&
          this.#isPlainlyAssignable(branch, type) === false
      );

    return groups.flatMap((group) =>
      group.filter(
        (branch) =>
          !groups.some(
            (others) => others !== group && isRefused(branch, others)
          )
      )
    );
  }

  /** The types a value of the type {@link type} is made of. */
  #partsOf(type: BoundType, seen: Seen): readonly BoundType[] {
    const { bindings, node } = type;

    switch (node.type) {
      case "TSCallSignatureDeclaration":
      case "TSConstructSignatureDeclaration":
      case "TSConstructorType":
      case "TSFunctionType":
      case "TSMethodSignature": {
        return this.#handedTypes(node.params, bindings, seen);
      }

      case "TSIndexedAccessType": {
        return this.#indexedTypes(node, bindings, seen);
      }

      case "TSIntersectionType": {
        const types = this.#narrowedTypes(
          node.types.map((inner) => [{ bindings, node: inner }])
        );

        return [
          ...types.filter(
            (inner) =>
              this.#isOpen(inner) || this.#membersOf(inner, seen).size === 0
          ),
          ...[...this.#membersOf(type, seen).values()].flat(),
        ];
      }

      case "TSInterfaceDeclaration":
      case "TSMappedType":
      case "TSTypeLiteral": {
        return [...this.#membersOf(type, seen).values()].flat();
      }

      case "TSTypeReference": {
        return this.#referencedTypes(node, bindings, seen);
      }

      default: {
        return this.#innerTypes(type, seen);
      }
    }
  }

  #referencedMembers(
    node: ESTree.TSInterfaceHeritage | ESTree.TSTypeReference,
    bindings: BoundType["bindings"],
    seen: Seen
  ): Members {
    const args = argumentsOf(node, bindings);

    const referent = this.#referentOf(
      node.type === "TSTypeReference" ? node.typeName : node.expression,
      args,
      bindings
    );

    const all = (types: readonly BoundType[]): Members =>
      merge(types.map((type) => this.#membersOf(type, seen)));

    if (referent.kind !== "built-in") {
      return all(referent.kind === "declared" ? referent.types : args);
    }

    if (MEMBER_WRAPPERS.has(referent.name)) {
      return all(args.slice(0, 1));
    }

    if (BRANCH_SELECTIONS.has(referent.name)) {
      return all(this.#keptBranches(referent.name, args, seen));
    }

    if (referent.name === "ReturnType") {
      return all(this.#returnedTypes(args, seen));
    }

    const [first, second] = args;

    if (!first || !second) {
      return new Map();
    }

    if (referent.name === "Record") {
      return new Map(
        [...(this.#namesOf(first, seen) ?? UNKNOWN_NAMES)].map((name) => [
          name,
          [second],
        ])
      );
    }

    if (!MEMBER_SELECTIONS.has(referent.name)) {
      return new Map();
    }

    const members = all([first]);
    const names = this.#namesOf(second, seen);

    // Keys this file does not tell may be those of any member.
    if (!names) {
      const others = this.#branchesOf(second, seen);
      const dropped = referent.name === "Omit";

      return new Map(
        [...members].filter(
          ([name]) =>
            this.#isAssignableToAny({ ...first, name }, others, seen) !==
            dropped
        )
      );
    }

    return referent.name === "Pick"
      ? new Map([...names].map((name) => [name, typesOf(members, name)]))
      : new Map([...members].filter(([name]) => !names.has(name)));
  }

  #referencedNames(
    node: ESTree.TSTypeReference,
    bindings: BoundType["bindings"],
    seen: Seen
  ): ReadonlySet<MemberName> | undefined {
    const args = argumentsOf(node, bindings);
    const referent = this.#referentOf(node.typeName, args, bindings);

    if (referent.kind === "declared") {
      return this.#unionOfNames(referent.types, seen);
    }

    if (referent.kind !== "built-in" || !BRANCH_SELECTIONS.has(referent.name)) {
      return undefined;
    }

    const [first, second] = args;
    const from = first && this.#namesOf(first, seen);

    if (!from || !second) {
      return undefined;
    }

    const by = this.#namesOf(second, seen);
    const others = this.#branchesOf(second, seen);

    const answers = [...from].map((name): [MemberName, boolean | undefined] => [
      name,
      // The name does not tell the key `1` from the key `"1"`.
      by?.has(name) && /^\d/u.test(String(name))
        ? undefined
        : (by?.has(name) ??
          this.#isAssignableToAny({ ...first, name }, others, seen)),
    ]);

    return answers.some(([, answer]) => answer === undefined)
      ? undefined
      : new Set(
          answers.flatMap(([name, answer]) =>
            answer === (referent.name === "Extract") ? [name] : []
          )
        );
  }

  #referencedTypes(
    node: ESTree.TSTypeReference,
    bindings: BoundType["bindings"],
    seen: Seen
  ): readonly BoundType[] {
    const args = argumentsOf(node, bindings);
    const referent = this.#referentOf(node.typeName, args, bindings);

    if (referent.kind === "declared") {
      return referent.types;
    }

    if (
      referent.kind === "built-in" &&
      (referent.name === "Record" || MEMBER_SELECTIONS.has(referent.name))
    ) {
      return [...this.#membersOf({ bindings, node }).values()].flat();
    }

    if (referent.kind === "built-in" && BRANCH_SELECTIONS.has(referent.name)) {
      return this.#keptBranches(referent.name, args, seen);
    }

    if (referent.kind === "built-in" && referent.name === "ReturnType") {
      return this.#returnedTypes(args, seen);
    }

    return referent.kind === "built-in" && EXTRACTIONS.has(referent.name)
      ? []
      : args;
  }

  #referentOf(
    name: ESTree.Node,
    args: readonly BoundType[],
    bindings: BoundType["bindings"]
  ): Referent {
    const declarations = this.#declarationsOf(name);

    if (declarations.length === 0) {
      return name.type === "Identifier"
        ? { kind: "built-in", name: name.name }
        : { kind: "elsewhere" };
    }

    if (declarations.some(({ type }) => type === "ImportSpecifier")) {
      return { kind: "elsewhere" };
    }

    const types = declarations.flatMap((node): BoundType[] => {
      const bound = bindings.get(node);

      if (bound) {
        return [bound];
      }

      if (node.type === "TSTypeParameter") {
        return node.constraint ? [{ bindings, node: node.constraint }] : [];
      }

      return node.type === "TSInterfaceDeclaration" ||
        node.type === "TSTypeAliasDeclaration"
        ? [bind(node, args)]
        : [];
    });

    return { kind: "declared", types };
  }

  /** The names every one of {@link types} has. `string` has them all. */
  #sharedNames(
    types: readonly BoundType[],
    seen: Seen
  ): ReadonlySet<MemberName> | undefined {
    return intersect(
      types.flatMap((type) =>
        type.node.type === "TSStringKeyword" ? [] : [this.#namesOf(type, seen)]
      )
    );
  }

  /** The names of the members of an object type, which is no union. */
  #keysOf(type: BoundType, seen: Seen): ReadonlySet<MemberName> | undefined {
    const members = this.#membersOf(type, seen);

    return members.has(ANY_NAME) ||
      (members.size === 0 && !this.#isEmpty(type, seen))
      ? undefined
      : new Set(members.keys());
  }

  #unionOfNames(
    types: readonly BoundType[],
    seen: Seen
  ): ReadonlySet<MemberName> | undefined {
    const all = types.map((type) => this.#namesOf(type, seen));
    const names = all.flatMap((found) => (found ? [...found] : []));

    return all.length > 0 && !all.includes(undefined)
      ? new Set(names)
      : undefined;
  }
}
