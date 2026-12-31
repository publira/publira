import type { JsonObject, JsonValue } from "@publira/scripts-shared/json-value";

// A hook runs before `pnpm install` has linked `@publira/scripts-shared`, so it
// takes only types from there, which Node.js strips.

export const isJsonObject = (
  value: JsonValue | undefined
): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const isJsonString = (value: JsonValue | undefined): value is string =>
  typeof value === "string";
