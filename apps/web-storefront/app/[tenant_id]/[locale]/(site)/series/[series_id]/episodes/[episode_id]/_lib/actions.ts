"use server";

import {
  Code,
  isRpcError,
  rethrowUnclassifiedRpcError,
  RPC_ERROR_REASON,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
import { StartEpisodeCheckoutRequest_Client } from "@publira/api-client/public/catalog";
import { ClientSurface, PurchaseKind } from "@publira/api-client/public/types";
import type { Locale } from "@publira/i18n";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { apiClient, buildSessionHeaders } from "#lib/api-client";
import { submittedTenantId, tenantIdSchema } from "#lib/auth-input";
import {
  requirePublicSession,
  withPublicSessionReauth,
} from "#lib/auth-session";
import { readerAccessCacheTag, seriesCacheTag } from "#lib/catalog";
import { requireCheckoutAvailable } from "#lib/checkout-availability";
import { episodeCoinsPath } from "#lib/coins-path";
import type { EpisodeCoinsOutcome } from "#lib/coins-path";
import { assertSameOrigin } from "#lib/csrf";
import { episodePath } from "#lib/episode-path";
import {
  LOCALE_FIELD_NAME,
  localeFormSchema,
  requireFormLocale,
} from "#lib/locale-form";
import { paymentProviderFormSchema } from "#lib/payment-providers";
import type { EpisodeSaleKind, PromotionCodeState } from "#lib/promotion-code";
import {
  promotionCodeFormSchema,
  refusedForPromotionCode,
} from "#lib/promotion-code-form";
import { quoteEpisodePromotionCode } from "#lib/promotion-code-quote";
import { publicIdSchema } from "#lib/public-id";
import { purchasesCacheTag } from "#lib/purchases";
import { recordIdSchema } from "#lib/record-id";
import { submittedEpisode } from "#lib/submitted-episode";
import { tenantLocalePath } from "#lib/tenant-locale-path";

import type { PurchaseSearchParams } from "./purchase-search-params";

const episodeFormSchema = z.object({
  episodeId: recordIdSchema,
  episodePublicId: publicIdSchema,
  locale: localeFormSchema,
  seriesPublicId: publicIdSchema,
  tenantId: tenantIdSchema,
});

/**
 * Which of the episode's sales the gate's button was for. A form that names
 * none is the permanent copy, which is all an episode that is not rented sells.
 */
const checkoutFormSchema = episodeFormSchema.extend({
  kind: z.enum(["purchase", "rental"]).default("purchase"),
});

const episodeCheckoutFormSchema = checkoutFormSchema.extend({
  promotionCode: promotionCodeFormSchema,
  provider: paymentProviderFormSchema,
});

const purchaseKinds = {
  purchase: PurchaseKind.PURCHASE,
  rental: PurchaseKind.RENTAL,
} as const;

/**
 * Send a refused form back to the episode it was on, or to the home page when
 * it names no episode.
 */
const redirectRefusedForm = async (
  formData: FormData,
  locale: Locale,
  toPath: (seriesPublicId: string, episodePublicId: string) => string
): Promise<never> => {
  const episode = submittedEpisode(formData);

  return redirect(
    await tenantLocalePath(
      submittedTenantId(formData),
      locale,
      episode ? toPath(episode.seriesPublicId, episode.episodePublicId) : "/"
    )
  );
};

const checkoutErrorPath = (
  seriesPublicId: string,
  episodePublicId: string
): string => `${episodePath(seriesPublicId, episodePublicId)}?checkout=error`;

export const startEpisodeCheckoutAction = async (
  formData: FormData
): Promise<void> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get(LOCALE_FIELD_NAME));

  const parsed = episodeCheckoutFormSchema.safeParse(
    toFormDataInput(formData, {
      episodeId: "value",
      episodePublicId: "value",
      kind: "value",
      locale: "value",
      promotionCode: "value",
      provider: "value",
      seriesPublicId: "value",
      tenantId: "value",
    })
  );

  if (!parsed.success) {
    return await redirectRefusedForm(
      formData,
      submittedLocale,
      checkoutErrorPath
    );
  }

  const {
    episodeId,
    episodePublicId,
    kind,
    locale,
    promotionCode,
    provider,
    seriesPublicId,
    tenantId,
  } = parsed.data;

  // `returnTo` is the episode itself. Handing `episodeLoginHref()` to these
  // helpers would give them a `/login?...` URL, which `sanitizeRedirectPath`
  // rejects — the reader would come back to the tenant home instead. It stays
  // locale-less, the shape `sanitizeRedirectPath` stores; only the `redirect()`
  // targets below take a prefix.
  const returnTo = episodePath(seriesPublicId, episodePublicId);
  await requireCheckoutAvailable(locale, returnTo, tenantId);

  const accessToken = await requirePublicSession(locale, returnTo, tenantId);

  let checkoutURL = "";

  try {
    const response = await withPublicSessionReauth(
      locale,
      returnTo,
      () =>
        apiClient.purchase.startEpisodeCheckout(
          {
            episodeId,
            locale,
            promotionCode,
            provider,
            kind: purchaseKinds[kind],
            client: StartEpisodeCheckoutRequest_Client.WEB,
            surface: ClientSurface.WEB,
            tenant: { tenantId },
          },
          buildSessionHeaders(accessToken)
        ),
      tenantId
    );

    checkoutURL = response.checkoutUrl.trim();
  } catch (error) {
    // A code that stopped applying between the quote and the press: back to
    // the gate with the code, which quotes it again and says why.
    if (promotionCode && refusedForPromotionCode(error)) {
      const returnPath = await tenantLocalePath(
        tenantId,
        locale,
        `${returnTo}?${new URLSearchParams({ promotion_code: promotionCode }).toString()}`
      );

      redirect(returnPath);
    }

    // Already bought or still rented, or refused for a reason the episode page
    // states: free, not rented, sold in the app alone, or a tenant that cannot
    // take payments right now.
    if (
      isRpcError(error, Code.AlreadyExists) ||
      isRpcError(error, Code.FailedPrecondition)
    ) {
      const returnPath = await tenantLocalePath(tenantId, locale, returnTo);
      redirect(returnPath);
    }

    rethrowUnclassifiedRpcError(error);

    const errorPath = await tenantLocalePath(
      tenantId,
      locale,
      checkoutErrorPath(seriesPublicId, episodePublicId)
    );

    redirect(errorPath);
  }

  if (!checkoutURL) {
    const errorPath = await tenantLocalePath(
      tenantId,
      locale,
      checkoutErrorPath(seriesPublicId, episodePublicId)
    );

    redirect(errorPath);
  }

  // A code that takes the whole price off records the purchase at once, and
  // the URL answered is the episode's own return from a payment.
  if (promotionCode) {
    updateTag(readerAccessCacheTag(tenantId));
    updateTag(purchasesCacheTag(tenantId));
  }

  redirect(checkoutURL);
};

/**
 * The gate's code field: the code the reader typed and the sales of the
 * episode its buttons offer, which are the ones the code is quoted against.
 */
const promotionCodeQuoteFormSchema = episodeFormSchema.extend({
  kinds: z
    .array(z.enum(["purchase", "rental"]))
    .min(1)
    .max(2),
  promotionCode: promotionCodeFormSchema,
});

/**
 * Quote the code the reader typed at the gate against each sale its buttons
 * offer, for the gate to rewrite their prices with.
 *
 * The answer is the field's state, not a redirect: the quote spends one of the
 * reader's lookups, and a page that read the code back from the URL to show it
 * would spend another. An empty field takes the code off.
 */
export const applyEpisodePromotionCodeAction = async (
  _previous: PromotionCodeState<string>,
  formData: FormData
): Promise<PromotionCodeState<EpisodeSaleKind>> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get(LOCALE_FIELD_NAME));

  const parsed = promotionCodeQuoteFormSchema.safeParse(
    toFormDataInput(formData, {
      episodeId: "value",
      episodePublicId: "value",
      kinds: "values",
      locale: "value",
      promotionCode: "value",
      seriesPublicId: "value",
      tenantId: "value",
    })
  );

  if (!parsed.success) {
    return await redirectRefusedForm(formData, submittedLocale, episodePath);
  }

  const {
    episodeId,
    episodePublicId,
    kinds,
    locale,
    promotionCode,
    seriesPublicId,
    tenantId,
  } = parsed.data;

  const returnTo = episodePath(seriesPublicId, episodePublicId);
  const accessToken = await requirePublicSession(locale, returnTo, tenantId);

  return await withPublicSessionReauth(
    locale,
    returnTo,
    () =>
      quoteEpisodePromotionCode({
        code: promotionCode,
        kinds: [...new Set(kinds)],
        episodeId,
        accessToken,
        tenantId,
      }),
    tenantId
  );
};

const tipErrorPath = (
  seriesPublicId: string,
  episodePublicId: string
): string => `${episodePath(seriesPublicId, episodePublicId)}?tip=error`;

/** The form of the tip dialog: the amount is the button the reader pressed. */
const tipFormSchema = episodeFormSchema.extend({
  amount: z.coerce.number().int().positive(),
  provider: paymentProviderFormSchema,
});

/**
 * Hand the reader to the provider's checkout of a tip to the episode's Authors.
 *
 * The provider returns them to the episode with `tip` in the query. A refusal
 * comes back to the episode saying the tip did not start, because nothing else
 * on it would change: the amounts a tenant changed since the shared read, and
 * an episode it no longer publishes, are what it could show differently, so
 * that read is dropped first.
 */
export const startTipCheckoutAction = async (
  formData: FormData
): Promise<void> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get(LOCALE_FIELD_NAME));

  const parsed = tipFormSchema.safeParse(
    toFormDataInput(formData, {
      amount: "value",
      episodeId: "value",
      episodePublicId: "value",
      locale: "value",
      provider: "value",
      seriesPublicId: "value",
      tenantId: "value",
    })
  );

  if (!parsed.success) {
    return await redirectRefusedForm(formData, submittedLocale, tipErrorPath);
  }

  const {
    amount,
    episodeId,
    episodePublicId,
    locale,
    provider,
    seriesPublicId,
    tenantId,
  } = parsed.data;

  const returnTo = episodePath(seriesPublicId, episodePublicId);
  await requireCheckoutAvailable(locale, returnTo, tenantId);

  const accessToken = await requirePublicSession(locale, returnTo, tenantId);

  let checkoutURL = "";

  try {
    const response = await withPublicSessionReauth(
      locale,
      returnTo,
      () =>
        apiClient.purchase.startTipCheckout(
          {
            amount,
            episodeId,
            locale,
            provider,
            client: StartEpisodeCheckoutRequest_Client.WEB,
            surface: ClientSurface.WEB,
            tenant: { tenantId },
          },
          buildSessionHeaders(accessToken)
        ),
      tenantId
    );

    checkoutURL = response.checkoutUrl.trim();
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    // The amount is invalid_argument, a tenant taking no tips
    // failed_precondition, and the episode not_found; the release before
    // answers all three with failed_precondition.
    if (
      isRpcError(error, Code.InvalidArgument) ||
      isRpcError(error, Code.FailedPrecondition) ||
      isRpcError(error, Code.NotFound)
    ) {
      updateTag(seriesCacheTag(tenantId, seriesPublicId));
    }
  }

  redirect(
    checkoutURL ||
      (await tenantLocalePath(
        tenantId,
        locale,
        tipErrorPath(seriesPublicId, episodePublicId)
      ))
  );
};

const episodeWaitFreePath = (
  seriesPublicId: string,
  episodePublicId: string,
  outcome: PurchaseSearchParams["wait_free"]
): string => {
  const path = episodePath(seriesPublicId, episodePublicId);

  return outcome ? `${path}?wait_free=${outcome}` : path;
};

/**
 * Spend the reader's wait-for-free ticket on the episode, and come back to it.
 *
 * Every answer but a failure to reach the API leads back to the episode
 * itself, which reads the reader's access and ticket again and says what
 * holds now: the body once the ticket opened it, and otherwise why it did not
 * — an episode already open, one of the latest the rule keeps a ticket off, a
 * ticket still recharging, a rule an editor turned off, an age the reader has
 * not proved. Those are the states the gate already words, so the Action does
 * not word them a second time. A ticket that was used is named in the URL: the
 * open body alone says neither when it closes nor when the next ticket is
 * ready.
 */
export const openWithWaitFreeTicketAction = async (
  formData: FormData
): Promise<void> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get(LOCALE_FIELD_NAME));

  const parsed = episodeFormSchema.safeParse(
    toFormDataInput(formData, {
      episodeId: "value",
      episodePublicId: "value",
      locale: "value",
      seriesPublicId: "value",
      tenantId: "value",
    })
  );

  if (!parsed.success) {
    return await redirectRefusedForm(
      formData,
      submittedLocale,
      (seriesPublicId, episodePublicId) =>
        episodeWaitFreePath(seriesPublicId, episodePublicId, "error")
    );
  }

  const { episodeId, episodePublicId, locale, seriesPublicId, tenantId } =
    parsed.data;

  const returnTo = episodePath(seriesPublicId, episodePublicId);
  const accessToken = await requirePublicSession(locale, returnTo, tenantId);

  let outcome: PurchaseSearchParams["wait_free"] = "";

  try {
    await withPublicSessionReauth(
      locale,
      returnTo,
      () =>
        apiClient.waitFree.useTicket(
          {
            episodeId,
            surface: ClientSurface.WEB,
            tenant: { tenantId },
          },
          buildSessionHeaders(accessToken)
        ),
      tenantId
    );
    outcome = "used";
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    if (
      !isRpcError(
        error,
        Code.AlreadyExists,
        Code.FailedPrecondition,
        Code.NotFound,
        Code.PermissionDenied
      )
    ) {
      // Too many attempts, or an API that could not be reached: nothing the
      // episode can show tells the reader the ticket was not used.
      outcome = "error";
    }
  }

  // A refusal changes what the gate says as well — a ticket that was not ready
  // after all is a countdown now — so the reads are dropped either way.
  updateTag(readerAccessCacheTag(tenantId));

  const returnPath = await tenantLocalePath(
    tenantId,
    locale,
    episodeWaitFreePath(seriesPublicId, episodePublicId, outcome)
  );

  redirect(returnPath);
};

/**
 * The gate's coin payment: which sale, the coin price the reader was shown,
 * and the key that makes a second tap of the same button spend nothing more.
 */
const coinPaymentFormSchema = checkoutFormSchema.extend({
  coins: z.coerce.number().int().positive(),
  idempotencyKey: z.string().trim().min(1).max(200),
});

/**
 * Pay for the episode with the reader's coins, and come back to it.
 *
 * Most answers lead back to the episode alone, which reads the reader's access
 * and balance again and says what holds now: the body once the coins opened
 * it, the pack to buy once the balance falls short, and nothing to pay for an
 * episode the reader already holds or the site no longer sells for coins.
 * Those are states the gate words, so the Action does not word them again. A
 * price that changed since the gate showed it is said outright, because the
 * reader would otherwise see a new number with nothing saying why.
 */
export const payEpisodeWithCoinsAction = async (
  formData: FormData
): Promise<void> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get(LOCALE_FIELD_NAME));

  const parsed = coinPaymentFormSchema.safeParse(
    toFormDataInput(formData, {
      coins: "value",
      episodeId: "value",
      episodePublicId: "value",
      idempotencyKey: "value",
      kind: "value",
      locale: "value",
      seriesPublicId: "value",
      tenantId: "value",
    })
  );

  if (!parsed.success) {
    return await redirectRefusedForm(
      formData,
      submittedLocale,
      (seriesPublicId, episodePublicId) =>
        episodeCoinsPath(seriesPublicId, episodePublicId, "pay_error")
    );
  }

  const {
    coins,
    episodeId,
    episodePublicId,
    idempotencyKey,
    kind,
    locale,
    seriesPublicId,
    tenantId,
  } = parsed.data;

  const returnTo = episodePath(seriesPublicId, episodePublicId);
  const accessToken = await requirePublicSession(locale, returnTo, tenantId);

  let outcome: EpisodeCoinsOutcome | undefined;

  try {
    await withPublicSessionReauth(
      locale,
      returnTo,
      () =>
        apiClient.coin.payEpisodeWithCoins(
          {
            coins,
            episodeId,
            idempotencyKey,
            locale,
            kind: purchaseKinds[kind],
            surface: ClientSurface.WEB,
            tenant: { tenantId },
          },
          buildSessionHeaders(accessToken)
        ),
      tenantId
    );
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    if (rpcErrorHasReason(error, RPC_ERROR_REASON.coinPriceChanged)) {
      outcome = "price_changed";
      // The price the gate showed came from this series' shared episode read,
      // which still holds it for every reader.
      updateTag(seriesCacheTag(tenantId, seriesPublicId));
    } else if (
      !isRpcError(
        error,
        Code.AlreadyExists,
        Code.FailedPrecondition,
        Code.NotFound,
        Code.PermissionDenied
      )
    ) {
      // Too many payments, or an API that could not be reached: nothing the
      // episode can show tells the reader the coins were not spent.
      outcome = "pay_error";
    }
  }

  // A refusal changes what the gate says as well — a balance that fell short
  // offers a pack now — so the reads are dropped either way.
  updateTag(readerAccessCacheTag(tenantId));
  updateTag(purchasesCacheTag(tenantId));

  const returnPath = await tenantLocalePath(
    tenantId,
    locale,
    episodeCoinsPath(seriesPublicId, episodePublicId, outcome)
  );

  redirect(returnPath);
};
