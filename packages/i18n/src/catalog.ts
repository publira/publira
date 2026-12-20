/**
 * Synchronous lookup into the repo-root locale catalog.
 *
 * `rpcErrorMessage` and the form helpers run inside `catch` / `safeParse` and
 * must stay sync, so these lookups use static imports. The UI
 * loads its request locale separately.
 */

import { getMessage } from "@publira/intl";
import type { MessageKey } from "@publira/intl";

import { CATALOGS } from "./__generated__/locale-catalogs";
import type { LocaleMessages } from "./__generated__/locale-catalogs";
import { toIntlLocale } from "./i18n";
import type { Locale } from "./i18n";
import type { SharedRpcDisposition } from "./rpc-disposition";

export type { SharedRpcDisposition } from "./rpc-disposition";

export type SharedMessages = LocaleMessages;

const RPC_MESSAGE_KEYS: Readonly<
  Record<SharedRpcDisposition, MessageKey<SharedMessages>>
> = {
  conflict: "errors.rpc.conflict",
  forbidden: "errors.rpc.forbidden",
  "invalid-argument": "errors.rpc.invalid-argument",
  "not-found": "errors.rpc.not-found",
  "rate-limited": "errors.rpc.rate-limited",
  unauthenticated: "errors.rpc.unauthenticated",
  unavailable: "errors.rpc.unavailable",
};

const isSharedRpcDisposition = (
  disposition: string
): disposition is SharedRpcDisposition =>
  Object.hasOwn(RPC_MESSAGE_KEYS, disposition);

/**
 * The catalog for `locale`.
 *
 * `locale` is required: a caller that cannot name one has a locale to resolve
 * rather than a catalog to read, and defaulting the argument here would answer
 * every such caller in the same language regardless of the reader.
 */
export const sharedCatalog = (locale: Locale): SharedMessages =>
  CATALOGS[locale];

export const sharedMessage = (
  key: MessageKey<SharedMessages>,
  locale: Locale
): string => getMessage(sharedCatalog(locale), toIntlLocale(locale), key);

/**
 * Shared wording for one RPC failure category, or `undefined` when that
 * category has no shared copy (`precondition` / `unexpected`).
 */
export const sharedRpcErrorMessage = (
  disposition: SharedRpcDisposition | string,
  locale: Locale
): string | undefined => {
  if (!isSharedRpcDisposition(disposition)) {
    return undefined;
  }

  return sharedMessage(RPC_MESSAGE_KEYS[disposition], locale);
};
