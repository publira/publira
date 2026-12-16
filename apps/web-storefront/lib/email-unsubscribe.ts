import {
  Code,
  isRpcError,
  rethrowUnclassifiedRpcError,
} from "@publira/api-client/errors";
import { NotificationEmailCategory } from "@publira/api-client/public/notification";
import { searchParamString } from "@publira/utils/search-params";
import { z } from "zod";

import { apiClient, buildClientAddressHeaders } from "./api-client";

/**
 * Far above the few hundred characters of a token the server signs, and low
 * enough that a link stuffed with anything else is dropped before the RPC.
 */
const UNSUBSCRIBE_TOKEN_MAX_LENGTH = 2048;

/**
 * The characters a token can carry unescaped in the query of the URL the
 * server writes into a mail. The token is the server's to read, so its shape
 * is checked no further.
 */
const UNSUBSCRIBE_TOKEN_PATTERN = /^[\w.-]+$/u;

const isUnsubscribeToken = (value: string): boolean =>
  UNSUBSCRIBE_TOKEN_PATTERN.test(value);

/** The `token` of an unsubscribe URL, or `""` for one no mail could carry. */
export const unsubscribeTokenSearchParamSchema = searchParamString({
  fallback: "",
  maxLength: UNSUBSCRIBE_TOKEN_MAX_LENGTH,
}).transform((value) => (isUnsubscribeToken(value) ? value : ""));

/** The token the confirmation form carries back in a hidden field. */
export const unsubscribeTokenFormSchema = z
  .string()
  .max(UNSUBSCRIBE_TOKEN_MAX_LENGTH)
  .refine(isUnsubscribeToken);

/** The email cell an unsubscribe turned off, as the page's query names it. */
export const UNSUBSCRIBED_CATEGORIES = [
  "announcements",
  "comments",
  "followed_creators",
  "followed_episodes",
] as const;

export type UnsubscribedCategory = (typeof UNSUBSCRIBED_CATEGORIES)[number];

const UNSUBSCRIBED_CATEGORY_BY_EMAIL_CATEGORY: Partial<
  Record<NotificationEmailCategory, UnsubscribedCategory>
> = {
  [NotificationEmailCategory.ANNOUNCEMENTS]: "announcements",
  [NotificationEmailCategory.COMMENTS]: "comments",
  [NotificationEmailCategory.FOLLOWED_CREATORS]: "followed_creators",
  [NotificationEmailCategory.FOLLOWED_EPISODES]: "followed_episodes",
};

/**
 * What turning a mail's setting off came to. A refusal names what the reader
 * or the mail client can do about it: nothing for a link that does not work
 * or an account that is gone, and trying again later for the rest, whose
 * `cause` still carries the RPC error for the wording and the `Retry-After`.
 *
 * `category` is `null` for a category this build has no name for, which a
 * newer server can answer with.
 */
export type EmailUnsubscribeResult =
  | { category: UnsubscribedCategory | null; ok: true }
  | { ok: false; reason: "account_gone" | "invalid_link" }
  | { cause: unknown; ok: false; reason: "rate_limited" | "unavailable" };

/**
 * Turn off the email cell the token of a notification mail's unsubscribe URL
 * names, without a session: the token names the reader. A failure the RPC
 * codes do not account for is thrown.
 */
export const unsubscribeNotificationEmail = async (
  tenantId: string,
  token: string
): Promise<EmailUnsubscribeResult> => {
  try {
    const response = await apiClient.notification.unsubscribeNotificationEmail(
      { tenant: { tenantId }, token },
      await buildClientAddressHeaders()
    );

    return {
      category:
        UNSUBSCRIBED_CATEGORY_BY_EMAIL_CATEGORY[response.category] ?? null,
      ok: true,
    };
  } catch (error) {
    if (isRpcError(error, Code.Unauthenticated, Code.InvalidArgument)) {
      return { ok: false, reason: "invalid_link" };
    }

    if (isRpcError(error, Code.NotFound)) {
      return { ok: false, reason: "account_gone" };
    }

    rethrowUnclassifiedRpcError(error);

    return {
      cause: error,
      ok: false,
      reason: isRpcError(error, Code.ResourceExhausted)
        ? "rate_limited"
        : "unavailable",
    };
  }
};
