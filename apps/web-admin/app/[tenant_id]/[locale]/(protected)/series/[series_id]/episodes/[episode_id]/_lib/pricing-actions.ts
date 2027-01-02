"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { encodePath } from "@publira/utils";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import {
  episodeCacheTag,
  episodesCacheTag,
  updateEpisodePricing,
} from "#lib/episode";
import { previewPageCountFor } from "#lib/episode-preview";
import { parseEpisodeRental } from "#lib/episode-rental";
import { withReviewReopened } from "#lib/episode-review";
import {
  nonNegativeIntFormSchema,
  optionalTrimmedString,
} from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import {
  parseTenantPrice,
  rawPriceFormSchema,
  refusedPrice,
} from "#lib/price-action";
import { refusedField, refusedForm } from "#lib/refused-form";

import {
  confirmEpisodeTarget,
  hiddenFormFields,
  hiddenParamsSchema,
} from "./episode-form";

const pricingFormSchema = async (locale: Locale) => {
  const [t, base] = await Promise.all([
    getMessagesFor(locale),
    hiddenParamsSchema(locale),
  ]);

  return base.extend({
    previewPageCount: nonNegativeIntFormSchema(
      t("admin.series.episodes.validation.preview_page_count_invalid")
    ),
    // Read once the tenant's currency is known.
    price: rawPriceFormSchema,
    // The currency the form showed the price in.
    priceCurrency: rawPriceFormSchema,
    readingPeriodHours: nonNegativeIntFormSchema(
      t("admin.series.episodes.validation.reading_period_invalid")
    ),
    // Read once the price is, which the rental is checked against.
    rentalPeriodHours: optionalTrimmedString(),
    rentalPrice: rawPriceFormSchema,
  });
};

export const updateEpisodePricingAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const schema = await pricingFormSchema(locale);

  const fields = {
    ...hiddenFormFields,
    previewPageCount: { kind: "value", name: "preview_page_count" },
    price: "value",
    priceCurrency: { kind: "value", name: "price_currency" },
    readingPeriodHours: { kind: "value", name: "reading_period_hours" },
    rentalPeriodHours: { kind: "value", name: "rental_period_hours" },
    rentalPrice: { kind: "value", name: "rental_price" },
  } as const;

  const parsed = schema.safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, {
      hidden: ["episodeId", "episodePublicId", "seriesPublicId"],
      locale,
    });
  }

  const {
    episodeId,
    episodePublicId,
    previewPageCount,
    price,
    priceCurrency,
    readingPeriodHours,
    rentalPeriodHours,
    rentalPrice,
    seriesPublicId,
  } = parsed.data;

  const mismatch = await confirmEpisodeTarget(
    { ...parsed.data, tenantId },
    locale
  );

  if (mismatch) {
    return { message: mismatch, ok: false };
  }

  const parsedPrice = await parseTenantPrice(
    price,
    priceCurrency,
    tenantId,
    locale
  );

  if (!parsedPrice.ok) {
    return refusedPrice(parsedPrice, "price", locale);
  }

  const rental = await parseEpisodeRental(
    {
      currency: parsedPrice.currency,
      price: parsedPrice.value,
      rentalPeriodHours,
      rentalPrice,
    },
    locale
  );

  if (!rental.ok) {
    return refusedField(rental.field, rental.message, locale);
  }

  const result = await withAdminSessionReauth(() =>
    withReviewReopened({ episodeId, tenantId }, () =>
      updateEpisodePricing(
        {
          currency: parsedPrice.currency,
          previewPageCount: previewPageCountFor(
            parsedPrice.value,
            previewPageCount
          ),
          price: parsedPrice.value,
          rentalPeriodHours: rental.rentalPeriodHours,
          rentalPrice: rental.rentalPrice,
          episodeId,
          readingPeriodHours,
          tenantId,
        },
        locale
      )
    )
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(episodesCacheTag(tenantId));
  updateTag(episodeCacheTag(tenantId, episodeId));

  redirect(
    `${encodePath("series", seriesPublicId, "episodes", episodePublicId)}?${
      result.reviewReopened ? "review_reopened" : "pricing_updated"
    }=1`
  );
};
