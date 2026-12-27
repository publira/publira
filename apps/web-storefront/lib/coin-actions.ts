"use server";

import {
  Code,
  isRpcError,
  rethrowUnclassifiedRpcError,
} from "@publira/api-client/errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { redirect } from "next/navigation";
import { z } from "zod";

import { apiClient, buildSessionHeaders } from "./api-client";
import { submittedTenantId, tenantIdSchema } from "./auth-input";
import { requirePublicSession, withPublicSessionReauth } from "./auth-session";
import { requireCheckoutAvailable } from "./checkout-availability";
import { coinsPagePath, episodeCoinsPath } from "./coins-path";
import type { CoinPackCheckoutOutcome } from "./coins-path";
import { assertSameOrigin } from "./csrf";
import {
  LOCALE_FIELD_NAME,
  localeFormSchema,
  requireFormLocale,
} from "./locale-form";
import { paymentProviderFormSchema } from "./payment-providers";
import { publicIdSchema } from "./public-id";
import { recordIdSchema } from "./record-id";
import { submittedEpisode } from "./submitted-episode";
import { tenantLocalePath } from "./tenant-locale-path";

/**
 * A pack bought from an episode's gate names the episode, so the checkout
 * sends the reader back to it; one bought from `/my/coins` names none.
 */
const coinPackCheckoutFormSchema = z.union([
  z.object({
    coinPackId: recordIdSchema,
    episodeId: recordIdSchema,
    episodePublicId: publicIdSchema,
    locale: localeFormSchema,
    provider: paymentProviderFormSchema,
    seriesPublicId: publicIdSchema,
    tenantId: tenantIdSchema,
  }),
  z.object({
    coinPackId: recordIdSchema,
    episodeId: z.undefined(),
    locale: localeFormSchema,
    provider: paymentProviderFormSchema,
    tenantId: tenantIdSchema,
  }),
]);

/**
 * Hand the reader to the payment provider's checkout of a pack of the
 * tenant's coins, and have it send them back to the episode they were short
 * of coins for, or to `/my/coins`.
 *
 * A site that takes no payments leads back to that page as it is, which offers
 * no pack then. A pack taken off sale, or a tenant the API finds no longer
 * selling packs or taking payments, is `unavailable` there, which reads the
 * packs again; anything else is `error`.
 */
export const startCoinPackCheckoutAction = async (
  formData: FormData
): Promise<void> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get(LOCALE_FIELD_NAME));

  const parsed = coinPackCheckoutFormSchema.safeParse(
    toFormDataInput(formData, {
      coinPackId: "value",
      episodeId: "value",
      episodePublicId: "value",
      locale: "value",
      provider: "value",
      seriesPublicId: "value",
      tenantId: "value",
    })
  );

  if (!parsed.success) {
    const episode = submittedEpisode(formData);

    redirect(
      await tenantLocalePath(
        submittedTenantId(formData),
        submittedLocale,
        episode
          ? episodeCoinsPath(
              episode.seriesPublicId,
              episode.episodePublicId,
              "pack_error"
            )
          : coinsPagePath("error")
      )
    );
  }

  const { coinPackId, locale, provider, tenantId } = parsed.data;

  // Locale-less, the shape `sanitizeRedirectPath` stores; only the
  // `redirect()` targets below take a prefix.
  const fromPath = (outcome?: CoinPackCheckoutOutcome): string => {
    if (parsed.data.episodeId === undefined) {
      return coinsPagePath(outcome);
    }

    const { episodePublicId, seriesPublicId } = parsed.data;

    return episodeCoinsPath(
      seriesPublicId,
      episodePublicId,
      outcome && (outcome === "error" ? "pack_error" : "pack_unavailable")
    );
  };

  await requireCheckoutAvailable(locale, fromPath(), tenantId);

  const accessToken = await requirePublicSession(locale, fromPath(), tenantId);

  let checkoutURL = "";
  let outcome: CoinPackCheckoutOutcome | null = null;

  try {
    const response = await withPublicSessionReauth(
      locale,
      fromPath(),
      () =>
        apiClient.coin.startCoinPackCheckout(
          {
            coinPackId,
            locale,
            provider,
            returnEpisodeId: parsed.data.episodeId ?? "",
            tenant: { tenantId },
          },
          buildSessionHeaders(accessToken)
        ),
      tenantId
    );

    checkoutURL = response.checkoutUrl.trim();
  } catch (error) {
    rethrowUnclassifiedRpcError(error);
    outcome = isRpcError(error, Code.FailedPrecondition, Code.NotFound)
      ? "unavailable"
      : "error";
  }

  if (outcome || !checkoutURL) {
    redirect(
      await tenantLocalePath(tenantId, locale, fromPath(outcome ?? "error"))
    );
  }

  redirect(checkoutURL);
};
