import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { parse } from "yaml";

import {
  isJsonObject,
  isJsonString,
} from "../../packages/scripts-shared/src/json-value.ts";
import type {
  JsonObject,
  JsonValue,
} from "../../packages/scripts-shared/src/json-value.ts";

export const root = path.resolve(import.meta.dirname, "../..");

/** The contents of `file`, a path from the repository root. */
export const read = (file: string): string =>
  readFileSync(path.join(root, file), "utf-8");

/** `logLevel` silences the warning a Compose file's `!reset` tag raises. */
export const readYaml = (source: string): JsonValue =>
  parse(source, { logLevel: "error" });

export const objectAt = (
  value: JsonValue | undefined,
  where: string
): JsonObject => {
  assert.ok(isJsonObject(value), `${where} is not a mapping`);

  return value;
};

export const arrayAt = (
  value: JsonValue | undefined,
  where: string
): readonly JsonValue[] => {
  assert.ok(Array.isArray(value), `${where} is not a list`);

  return value;
};

export const stringAt = (
  value: JsonValue | undefined,
  where: string
): string => {
  assert.ok(isJsonString(value), `${where} is not a string`);

  return value;
};
