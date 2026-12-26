import { rpcErrorMessage } from "@publira/api-client/error-messages";
import type { Locale } from "@publira/i18n";
import { cachedReadFailure } from "@publira/utils/cached-read";
import type { CachedReadResult } from "@publira/utils/cached-read";

/**
 * The failure half of a cached read, worded in the reader's language.
 *
 * `fallback` is the operation's own sentence, for the categories
 * `rpcErrorMessage` has no shared copy for, and `locale` is what the reader is
 * on.
 */
export const localizedReadFailure = <TValue = never>(
  cause: unknown,
  locale: Locale,
  fallback: string
): CachedReadResult<TValue> =>
  cachedReadFailure<TValue>(rpcErrorMessage(cause, fallback, { locale }));
