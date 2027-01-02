"use server";

import {
  Code,
  isRpcError,
  rethrowUnclassifiedRpcError,
} from "@publira/api-client/errors";
import { StartEpisodeCheckoutRequest_Client } from "@publira/api-client/public/catalog";
import { ClientSurface } from "@publira/api-client/public/types";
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
import { readerAccessCacheTag } from "#lib/catalog";
import { requireCheckoutAvailable } from "#lib/checkout-availability";
import { assertSameOrigin } from "#lib/csrf";
import {
  LOCALE_FIELD_NAME,
  localeFormSchema,
  requireFormLocale,
} from "#lib/locale-form";
import { paymentProviderFormSchema } from "#lib/payment-providers";
import { PROMOTION_CODE_MAX_SALES } from "#lib/promotion-code";
import type { PromotionCodeState } from "#lib/promotion-code";
import {
  promotionCodeFormSchema,
  refusedForPromotionCode,
} from "#lib/promotion-code-form";
import { quoteVolumePromotionCode } from "#lib/promotion-code-quote";
import { publicIdSchema } from "#lib/public-id";
import { purchasesCacheTag } from "#lib/purchases";
import { recordIdSchema } from "#lib/record-id";
import { tenantLocalePath } from "#lib/tenant-locale-path";

const seriesFormSchema = z.object({
  locale: localeFormSchema,
  seriesPublicId: publicIdSchema,
  tenantId: tenantIdSchema,
});

const volumeCheckoutFormSchema = seriesFormSchema.extend({
  promotionCode: promotionCodeFormSchema,
  provider: paymentProviderFormSchema,
  volumeId: recordIdSchema,
});

/**
 * The volumes section's code field: the code the reader typed and the volumes
 * on sale there, which are the ones the code is quoted against.
 */
const volumePromotionCodeFormSchema = seriesFormSchema.extend({
  promotionCode: promotionCodeFormSchema,
  volumeIds: z.array(recordIdSchema).min(1).max(PROMOTION_CODE_MAX_SALES),
});

const remainderCheckoutFormSchema = seriesFormSchema.extend({
  provider: paymentProviderFormSchema,
  seriesId: recordIdSchema,
});

type SeriesForm = z.output<typeof seriesFormSchema>;

const seriesPath = (seriesPublicId: string): string =>
  `/series/${seriesPublicId}`;

const checkoutErrorPath = (seriesPublicId: string): string =>
  `${seriesPath(seriesPublicId)}?checkout=error`;

/**
 * Send a refused form back to the series page it was on, or to the home page
 * when it names no series.
 */
const redirectRefusedForm = async (
  formData: FormData,
  locale: Locale,
  toPath: (seriesPublicId: string) => string
): Promise<never> => {
  const { data: seriesPublicId } = publicIdSchema.safeParse(
    toFormDataInput(formData, { seriesPublicId: "value" }).seriesPublicId
  );

  return redirect(
    await tenantLocalePath(
      submittedTenantId(formData),
      locale,
      seriesPublicId ? toPath(seriesPublicId) : "/"
    )
  );
};

/**
 * Hand the reader to the provider's checkout `start` answers, starting from
 * the series page and coming back to it.
 *
 * Every refusal the page already words leads back to it, which reads what the
 * reader holds again and says what is true now: a volume or a rest of the
 * series already bought, one taken off sale, or one with nothing left to sell.
 * A code that stopped applying between the quote and the press leads back with
 * the code, which quotes it again and says why. Anything else is the page's
 * `checkout=error` notice.
 */
const startCheckout = async (
  {
    locale,
    promotionCode = "",
    seriesPublicId,
    tenantId,
  }: SeriesForm & { promotionCode?: string },
  start: (accessToken: string) => Promise<{ checkoutUrl: string }>
): Promise<never> => {
  // `returnTo` stays locale-less, the shape `sanitizeRedirectPath` stores;
  // only the `redirect()` targets below take a prefix.
  const returnTo = seriesPath(seriesPublicId);
  await requireCheckoutAvailable(locale, returnTo, tenantId);

  // A guest is offered a link to sign in instead of this form, so a session
  // missing here ended after the page was rendered, and the message says so.
  const accessToken = await requirePublicSession(locale, returnTo, tenantId);

  let checkoutURL = "";

  try {
    const response = await withPublicSessionReauth(
      locale,
      returnTo,
      () => start(accessToken),
      tenantId
    );

    checkoutURL = response.checkoutUrl.trim();
  } catch (error) {
    if (promotionCode && refusedForPromotionCode(error)) {
      redirect(
        await tenantLocalePath(
          tenantId,
          locale,
          `${returnTo}?${new URLSearchParams({ promotion_code: promotionCode }).toString()}`
        )
      );
    }

    if (
      isRpcError(
        error,
        Code.AlreadyExists,
        Code.FailedPrecondition,
        Code.NotFound
      )
    ) {
      redirect(await tenantLocalePath(tenantId, locale, returnTo));
    }

    rethrowUnclassifiedRpcError(error);
  }

  if (!checkoutURL) {
    redirect(
      await tenantLocalePath(
        tenantId,
        locale,
        checkoutErrorPath(seriesPublicId)
      )
    );
  }

  // A code that takes the whole price off records the purchase at once, and
  // the URL answered is the page's own return from a payment.
  if (promotionCode) {
    updateTag(readerAccessCacheTag(tenantId));
    updateTag(purchasesCacheTag(tenantId));
  }

  redirect(checkoutURL);
};

/** Buy one volume of the series, which opens every episode it holds. */
export const startVolumeCheckoutAction = async (
  formData: FormData
): Promise<void> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get(LOCALE_FIELD_NAME));

  const parsed = volumeCheckoutFormSchema.safeParse(
    toFormDataInput(formData, {
      locale: "value",
      promotionCode: "value",
      provider: "value",
      seriesPublicId: "value",
      tenantId: "value",
      volumeId: "value",
    })
  );

  if (!parsed.success) {
    return await redirectRefusedForm(
      formData,
      submittedLocale,
      checkoutErrorPath
    );
  }

  const { promotionCode, provider, tenantId, volumeId } = parsed.data;
  await startCheckout(parsed.data, (accessToken) =>
    apiClient.purchase.startVolumeCheckout(
      {
        promotionCode,
        provider,
        volumeId,
        client: StartEpisodeCheckoutRequest_Client.WEB,
        surface: ClientSurface.WEB,
        tenant: { tenantId },
      },
      buildSessionHeaders(accessToken)
    )
  );
};

/**
 * Quote the code the reader typed in the volumes section against the volumes
 * on sale there, for the section to rewrite their buttons with.
 *
 * The answer is the field's state, not a redirect: the quote spends one of the
 * reader's lookups, and a page that read the code back from the URL to show it
 * would spend another. An empty field takes the code off.
 */
export const applyVolumePromotionCodeAction = async (
  _previous: PromotionCodeState<string>,
  formData: FormData
): Promise<PromotionCodeState<string>> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get(LOCALE_FIELD_NAME));

  const parsed = volumePromotionCodeFormSchema.safeParse(
    toFormDataInput(formData, {
      locale: "value",
      promotionCode: "value",
      seriesPublicId: "value",
      tenantId: "value",
      volumeIds: "values",
    })
  );

  if (!parsed.success) {
    return await redirectRefusedForm(formData, submittedLocale, seriesPath);
  }

  const { locale, promotionCode, seriesPublicId, tenantId, volumeIds } =
    parsed.data;

  const returnTo = seriesPath(seriesPublicId);
  const accessToken = await requirePublicSession(locale, returnTo, tenantId);

  return await withPublicSessionReauth(
    locale,
    returnTo,
    () =>
      quoteVolumePromotionCode({
        accessToken,
        tenantId,
        code: promotionCode,
        volumeIds: [...new Set(volumeIds)],
      }),
    tenantId
  );
};

/**
 * Buy every episode of the series the reader does not hold yet, at the
 * series' bundle discount, in one checkout.
 */
export const startSeriesRemainderCheckoutAction = async (
  formData: FormData
): Promise<void> => {
  await assertSameOrigin();
  const submittedLocale = requireFormLocale(formData.get(LOCALE_FIELD_NAME));

  const parsed = remainderCheckoutFormSchema.safeParse(
    toFormDataInput(formData, {
      locale: "value",
      provider: "value",
      seriesId: "value",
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

  const { locale, provider, seriesId, tenantId } = parsed.data;
  await startCheckout(parsed.data, (accessToken) =>
    apiClient.purchase.startSeriesRemainderCheckout(
      {
        locale,
        provider,
        seriesId,
        client: StartEpisodeCheckoutRequest_Client.WEB,
        surface: ClientSurface.WEB,
        tenant: { tenantId },
      },
      buildSessionHeaders(accessToken)
    )
  );
};
