import type { SearchParamValue } from "@publira/utils/search-params";
import { searchParamString } from "@publira/utils/search-params";

// The toast reads this in the browser. The localized enum validator imports
// the static shared catalogs, which would ship every locale with the toast.
const flashFlagSchema = searchParamString({ fallback: "" });

/** True only when the flash query is the literal `1` this screen posts. */
export const isFlashFlagSet = (value: SearchParamValue | null): boolean =>
  flashFlagSchema.parse(value ?? undefined) === "1";
