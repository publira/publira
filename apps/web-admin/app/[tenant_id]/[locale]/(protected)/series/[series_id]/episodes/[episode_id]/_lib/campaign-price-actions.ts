"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { encodePath } from "@publira/utils";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { episodeCacheTag, episodesCacheTag } from "#lib/episode";
import {
  createEpisodeCampaignPrice,
  deleteEpisodeCampaignPrice,
  episodeCampaignPricesCacheTag,
} from "#lib/episode-campaign-price";
import { withReviewReopened } from "#lib/episode-review";
import { optionalTrimmedString, requiredRecordId } from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import {
  parseCampaignPrice,
  rawPriceFormSchema,
  refusedPrice,
} from "#lib/price-action";
import { refusedForm } from "#lib/refused-form";
import { toScheduledPeriod } from "#lib/scheduled-period";
import { readTenantTimeZone } from "#lib/tenant-timezone";

import type { EpisodeEditActionState } from "../episode-edit-types";
import {
  confirmEpisodeTarget,
  hiddenFormFields,
  hiddenParamsSchema,
  toFailure,
} from "./episode-form";

const campaignPriceFormSchema = async (locale: Locale) => {
  const base = await hiddenParamsSchema(locale);

  return base.extend({
    endsAt: optionalTrimmedString(),
    // Read once the tenant's currency is known.
    price: rawPriceFormSchema,
    // The currency the form showed the price in.
    priceCurrency: rawPriceFormSchema,
    startsAt: optionalTrimmedString(),
  });
};

const deleteCampaignPriceSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  const missing = t(
    "admin.series.episodes.campaign_prices.validation.campaign_price_missing"
  );

  return z.object({
    campaignPriceId: requiredRecordId(missing),
    episodeId: requiredRecordId(
      t("admin.series.episodes.validation.episode_missing")
    ),
  });
};

export const createEpisodeCampaignPriceAction = async (
  _prevState: EpisodeEditActionState,
  formData: FormData
): Promise<EpisodeEditActionState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const schema = await campaignPriceFormSchema(locale);

  const fields = {
    ...hiddenFormFields,
    endsAt: { kind: "value", name: "ends_at" },
    price: "value",
    priceCurrency: { kind: "value", name: "price_currency" },
    startsAt: { kind: "value", name: "starts_at" },
  } as const;

  const parsed = schema.safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, {
      hidden: ["episodeId", "episodePublicId", "seriesPublicId"],
      locale,
    });
  }

  const { episodeId, episodePublicId, seriesPublicId } = parsed.data;

  const period = await toScheduledPeriod(
    parsed.data,
    await readTenantTimeZone(tenantId),
    locale
  );

  if (!period.ok) {
    return period;
  }

  const mismatch = await confirmEpisodeTarget(
    { ...parsed.data, tenantId },
    locale
  );

  if (mismatch) {
    return toFailure(mismatch);
  }

  const price = await parseCampaignPrice(parsed.data, tenantId, locale);

  if (!price.ok) {
    return refusedPrice(price, "price", locale);
  }

  // Whether the price undercuts the episode's own is left to the API, which
  // compares it with the price stored now rather than the one this form was
  // rendered beside.
  const result = await withAdminSessionReauth(() =>
    withReviewReopened({ episodeId, tenantId }, () =>
      createEpisodeCampaignPrice(
        {
          currency: price.currency,
          endsAt: period.endsAt,
          price: price.value,
          startsAt: period.startsAt,
          episodeId,
          tenantId,
        },
        locale
      )
    )
  );

  if (!result.ok) {
    return toFailure(result.message);
  }

  updateTag(episodeCampaignPricesCacheTag(tenantId));
  updateTag(episodesCacheTag(tenantId));
  updateTag(episodeCacheTag(tenantId, episodeId));

  redirect(
    `${encodePath("series", seriesPublicId, "episodes", episodePublicId)}?${
      result.reviewReopened ? "review_reopened" : "campaign_price_created"
    }=1`
  );
};

export const deleteEpisodeCampaignPriceAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const schema = await deleteCampaignPriceSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      campaignPriceId: { kind: "value", name: "campaign_price_id" },
      episodeId: hiddenFormFields.episodeId,
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { campaignPriceId, episodeId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    withReviewReopened({ episodeId, tenantId }, () =>
      deleteEpisodeCampaignPrice({ campaignPriceId, tenantId }, locale)
    )
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  // The row goes from the list, so success is a toast rather than a message
  // left under a form that is gone. A campaign someone else deleted first
  // leaves the list too, which is why the tag is cleared on that outcome as
  // well.
  updateTag(episodeCampaignPricesCacheTag(tenantId));
  updateTag(episodesCacheTag(tenantId));
  updateTag(episodeCacheTag(tenantId, episodeId));
  const t = await getMessagesFor(locale);

  if (result.reviewReopened) {
    return {
      message: t("admin.series.episodes.review.reopened"),
      ok: true,
    };
  }

  return {
    message: result.alreadyDeleted
      ? t("admin.series.episodes.campaign_prices.errors.already_deleted")
      : t("admin.series.episodes.campaign_prices.deleted"),
    ok: true,
  };
};
