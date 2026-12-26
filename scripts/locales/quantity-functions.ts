import type { MessageTree } from "@publira/intl";

import { isJsonString } from "../shared/json-value.ts";

/**
 * The variable names that stand for a quantity in every message, and so carry
 * a number function in all of them. A name that is a number in one message and
 * text in another is left out: `$price` is a count of coins in one and a
 * formatted amount of money in the rest, and a percentage arrives formatted
 * unless the message writes the sign itself.
 */
const QUANTITY_VARIABLES = [
  "bonus",
  "count",
  "day",
  "days",
  "findings",
  "first",
  "height",
  "hours",
  "index",
  "last",
  "length",
  "limit",
  "matched",
  "max",
  "max_rows",
  "min",
  "minimum",
  "minutes",
  "number",
  "page",
  "per_day",
  "per_hour",
  "per_minute",
  "position",
  "purchases",
  "rank",
  "records",
  "saved",
  "score",
  "total",
  "week",
  "width",
];

// An escaped brace is text, and `\{$count\}` has a backslash before its `}`.
const bareReference = new RegExp(
  String.raw`(?<=\{\s*\$)(?:${QUANTITY_VARIABLES.join("|")})(?=\s*\})`,
  "gu"
);

const annotatedInput = /(?<=\.input\s*\{\s*\$)[\w-]+(?=\s+:)/gu;

/**
 * The quantity variables [message] places without a number function, neither
 * on the placeholder nor on an `.input` declaration of the variable.
 */
export const unannotatedQuantities = (message: string): string[] => {
  const declared = new Set(message.match(annotatedInput));
  const bare = new Set(message.match(bareReference));

  return [...bare].filter((name) => !declared.has(name)).toSorted();
};

/**
 * The namespaces the check skips. An annotation in `mobile` changes the
 * parameter types of the app's generated catalog, so its messages are annotated
 * together with the app's call sites:
 * https://github.com/publira/publira/issues/8431
 */
const SKIPPED_NAMESPACES = new Set(["mobile"]);

const problemsIn = (tree: MessageTree, prefix: string): string[] =>
  Object.entries(tree).flatMap(([name, child]) => {
    const key = `${prefix}${name}`;

    return isJsonString(child)
      ? unannotatedQuantities(child).map(
          (variable) =>
            `${key}: $${variable} is a quantity; write it with a number function, as in {$${variable} :integer}`
        )
      : problemsIn(child, `${key}.`);
  });

/** One line for each quantity a message of [catalog] leaves unannotated. */
export const quantityProblems = (catalog: MessageTree): string[] =>
  Object.entries(catalog)
    .filter(([namespace]) => !SKIPPED_NAMESPACES.has(namespace))
    .flatMap(([namespace, child]) => problemsIn({ [namespace]: child }, ""));
