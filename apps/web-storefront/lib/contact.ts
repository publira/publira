import { rpcErrorMessage } from "@publira/api-client/error-messages";
import { rethrowUnclassifiedRpcError } from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";

import {
  apiClient,
  buildClientAddressHeaders,
  buildSessionHeaders,
} from "./api-client";
import { getMessagesFor } from "./messages";
import { resolveAccessToken } from "./session";

export interface ContactMessageInput {
  body: string;
  locale: Locale;
  replyToEmail: string;
  /** Empty when the reader gave none. */
  subject: string;
  tenantId: string;
}

export type SubmitContactMessageResult =
  | {
      ok: true;
      /**
       * The code the reader quotes to name the message. Empty from a server of
       * a release that gives none.
       */
      reference: string;
    }
  | { message: string; ok: false };

/**
 * Send one message to the tenant's staff.
 *
 * The session goes along when there is one, so staff can tell a question about
 * an account from one about the site, and a guest sends without one. A session
 * the API no longer accepts does not stop the message either: the API sends it
 * as a guest's rather than asking a reader who may be unable to sign in to do
 * so first.
 */
export const submitContactMessage = async (
  input: ContactMessageInput
): Promise<SubmitContactMessageResult> => {
  const [t, accessToken] = await Promise.all([
    getMessagesFor(input.locale),
    resolveAccessToken(),
  ]);

  const callOptions = accessToken
    ? buildSessionHeaders(accessToken)
    : await buildClientAddressHeaders();

  try {
    const { reference } = await apiClient.contact.submitContactMessage(
      {
        body: input.body,
        replyToEmail: input.replyToEmail,
        subject: input.subject,
        tenant: { tenantId: input.tenantId },
      },
      callOptions
    );

    return { ok: true, reference };
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(error, t("storefront.contact.submit_failed"), {
        locale: input.locale,
        // The one conflict this RPC answers is the reader sending the same
        // message to the same address again a moment later. The shared
        // wording asks them to change the values, and what they need to hear
        // is that the message has already reached the staff.
        overrides: {
          conflict: t("storefront.contact.errors.submit_duplicate"),
        },
      }),
      ok: false,
    };
  }
};
