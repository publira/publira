"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { encodePath, parseInstant, toInstantIsoString } from "@publira/utils";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { verifyAdminSession, withAdminSessionReauth } from "#lib/auth-session";
import { listAllCreatorsForTenant } from "#lib/creator";
import { listCreatorRolesForTenant } from "#lib/creator-roles";
import { sharePercentToBps } from "#lib/credit-share";
import { assertSameOrigin } from "#lib/csrf";
import { tenantDashboardCacheTag } from "#lib/dashboard";
import {
  bulkEditEpisodeCredits,
  createEpisode,
  episodesCacheTag,
  listAllEpisodesForTenant,
  reorderEpisodePage,
} from "#lib/episode";
import type { EpisodeItem } from "#lib/episode";
import {
  createSeriesCampaignPrices,
  episodeCampaignPricesCacheTag,
} from "#lib/episode-campaign-price";
import {
  createSeriesFreeWindows,
  episodeFreeWindowsCacheTag,
} from "#lib/episode-free-window";
import { previewPageCountFor } from "#lib/episode-preview";
import { parseEpisodeRental } from "#lib/episode-rental";
import {
  boundedIntFormSchema,
  jsonRecordIdArrayFormSchema,
  nonNegativeIntFormSchema,
  optionalTrimmedString,
  requiredPublicId,
  requiredRecordId,
  requiredTrimmedString,
} from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import {
  parseCampaignPrice,
  parseTenantPrice,
  rawPriceFormSchema,
  refusedPrice,
} from "#lib/price-action";
import { PURCHASE_AVAILABILITY_OVERRIDES } from "#lib/purchase-availability";
import { refusedField, refusedForm } from "#lib/refused-form";
import type { RefusedForm } from "#lib/refused-form";
import { toScheduledPeriod } from "#lib/scheduled-period";
import { EPISODE_AVAILABILITY_OVERRIDES } from "#lib/surface-availability";
import { readTenantTimeZone } from "#lib/tenant-timezone";

import { AFTER_CREATE_ANOTHER } from "../episode-types";
import type {
  BulkEditEpisodeCreditsActionState,
  EpisodeReorderResult,
  ListEpisodeCreditRangeCatalogResult,
} from "../episode-types";
import { MAX_BULK_EPISODE_CREDIT_EPISODES } from "./credit-range";
import {
  MAX_SERIES_FREE_WINDOW_EPISODES,
  freeWindowEpisodes,
} from "./free-window-target";
import { countReopenedEpisodes } from "./reopened-episodes";
import { selectedEpisodesInSeries } from "./selected-episodes";

const createEpisodeSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    // Only the second submit control posts it.
    afterCreate: z.literal(AFTER_CREATE_ANOTHER).optional().catch(undefined),
    // The empty value is the episode following its series.
    availability: z.enum(EPISODE_AVAILABILITY_OVERRIDES, {
      error: t("admin.series.episodes.validation.availability_invalid"),
    }),
    previewPageCount: nonNegativeIntFormSchema(
      t("admin.series.episodes.validation.preview_page_count_invalid")
    ),
    // Read once the tenant's currency is known.
    price: rawPriceFormSchema,
    // The currency the form showed the price in.
    priceCurrency: rawPriceFormSchema,
    publishAt: optionalTrimmedString(),
    // The empty value is the episode following its series.
    purchaseAvailability: z.enum(PURCHASE_AVAILABILITY_OVERRIDES, {
      error: t(
        "admin.series.episodes.validation.purchase_availability_invalid"
      ),
    }),
    readingPeriodHours: nonNegativeIntFormSchema(
      t("admin.series.episodes.validation.reading_period_invalid")
    ),
    // Read once the price is, which the rental is checked against.
    rentalPeriodHours: optionalTrimmedString(),
    rentalPrice: rawPriceFormSchema,
    seriesId: requiredRecordId(
      t("admin.series.episodes.validation.series_missing")
    ),
    seriesPublicId: requiredPublicId(
      t("admin.series.episodes.validation.series_missing")
    ),
    title: requiredTrimmedString(
      t("admin.series.episodes.validation.title_required")
    ),
  });
};

const reorderEpisodesSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    currentEpisodeIds: jsonRecordIdArrayFormSchema,
    orderedEpisodeIds: jsonRecordIdArrayFormSchema,
    seriesId: requiredRecordId(
      t("admin.series.episodes.validation.sort_data_missing")
    ),
  });
};

const toScheduledAt = async (
  publishAtRaw: string,
  tenantId: string,
  locale: Locale
): Promise<
  | { ok: true; value: string }
  | { ok: false; message: string }
  | RefusedForm<"publish_at">
> => {
  if (!publishAtRaw) {
    return { ok: true, value: "" };
  }

  // The form posts an absolute instant resolved against the zone it was
  // rendered in. A leftover `datetime-local` wall clock (no JS) is still
  // accepted and read in the tenant's current zone.
  const [t, timeZone] = await Promise.all([
    getMessagesFor(locale),
    readTenantTimeZone(tenantId),
  ]);

  if (!timeZone) {
    return {
      message: t("admin.common.time_zone_unavailable.save"),
      ok: false,
    };
  }

  const value = toInstantIsoString(publishAtRaw, timeZone);
  const parsed = parseInstant(value);

  if (!parsed) {
    return refusedField(
      "publish_at",
      t("admin.series.episodes.validation.publish_at_invalid"),
      locale
    );
  }

  // A time that has already passed is sent as it is: the server schedules the
  // episode for it and publishes it once its pages are added.
  return { ok: true, value };
};

export const createEpisodeAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const schema = await createEpisodeSchema(locale);

  const fields = {
    afterCreate: { kind: "value", name: "after_create" },
    availability: "value",
    previewPageCount: { kind: "value", name: "preview_page_count" },
    price: "value",
    priceCurrency: { kind: "value", name: "price_currency" },
    publishAt: { kind: "value", name: "publish_at" },
    purchaseAvailability: { kind: "value", name: "purchase_availability" },
    readingPeriodHours: { kind: "value", name: "reading_period_hours" },
    rentalPeriodHours: { kind: "value", name: "rental_period_hours" },
    rentalPrice: { kind: "value", name: "rental_price" },
    seriesId: { kind: "value", name: "series_id" },
    seriesPublicId: { kind: "value", name: "series_public_id" },
    title: "value",
  } as const;

  const parsed = schema.safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, {
      hidden: ["seriesId", "seriesPublicId"],
      locale,
    });
  }

  const price = await parseTenantPrice(
    parsed.data.price,
    parsed.data.priceCurrency,
    tenantId,
    locale
  );

  if (!price.ok) {
    return refusedPrice(price, "price", locale);
  }

  const rental = await parseEpisodeRental(
    {
      currency: price.currency,
      price: price.value,
      rentalPeriodHours: parsed.data.rentalPeriodHours,
      rentalPrice: parsed.data.rentalPrice,
    },
    locale
  );

  if (!rental.ok) {
    return refusedField(rental.field, rental.message, locale);
  }

  const scheduledAt = await toScheduledAt(
    parsed.data.publishAt,
    tenantId,
    locale
  );

  if (!scheduledAt.ok) {
    return scheduledAt;
  }

  // `orderIndex` is not sent: `ListEpisodes` reads one page at a time, so the
  // server decides where an appended episode lands.
  const result = await withAdminSessionReauth(() =>
    createEpisode(
      {
        tenantId,
        availability: parsed.data.availability,
        currency: price.currency,
        previewPageCount: previewPageCountFor(
          price.value,
          parsed.data.previewPageCount
        ),
        price: price.value,
        publishAt: scheduledAt.value,
        purchaseAvailability: parsed.data.purchaseAvailability,
        readingPeriodHours: parsed.data.readingPeriodHours,
        rentalPeriodHours: rental.rentalPeriodHours,
        rentalPrice: rental.rentalPrice,
        seriesId: parsed.data.seriesId,
        title: parsed.data.title,
      },
      locale
    )
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(episodesCacheTag(tenantId));
  updateTag(tenantDashboardCacheTag(tenantId));

  const { afterCreate, seriesPublicId } = parsed.data;
  const { publicId, reviewState } = result.episode;
  const flash = reviewState === "in_review" ? "created_in_review" : "created";

  redirect(
    afterCreate === AFTER_CREATE_ANOTHER
      ? `${encodePath("series", seriesPublicId, "episodes", "new")}?${flash}=1`
      : `${encodePath("series", seriesPublicId, "episodes", publicId)}?${flash}=1`
  );
};

export const reorderEpisodesAction = async (
  formData: FormData
): Promise<EpisodeReorderResult> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    reorderEpisodesSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      currentEpisodeIds: { kind: "value", name: "current_episode_ids" },
      orderedEpisodeIds: { kind: "value", name: "ordered_episode_ids" },
      seriesId: { kind: "value", name: "series_id" },
    })
  );

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, {
        fallback: t("admin.series.episodes.validation.sort_data_missing"),
        locale,
      }),
      ok: false,
    };
  }

  if (parsed.data.orderedEpisodeIds.length === 0) {
    return {
      message: t("admin.series.episodes.validation.no_episodes_to_sort"),
      ok: false,
    };
  }

  if (
    parsed.data.currentEpisodeIds.length !==
    parsed.data.orderedEpisodeIds.length
  ) {
    return {
      message: t("admin.series.episodes.validation.sort_data_missing"),
      ok: false,
    };
  }

  // The list screen posts the order of the page that was dragged on, not of the
  // whole series; the merge back into the series' order happens in the lib.
  const reordered = await withAdminSessionReauth(() =>
    reorderEpisodePage(
      {
        currentEpisodeIds: parsed.data.currentEpisodeIds,
        episodeIds: parsed.data.orderedEpisodeIds,
        seriesId: parsed.data.seriesId,
        tenantId,
      },
      locale
    )
  );

  if (!reordered.ok) {
    if (reordered.conflict) {
      updateTag(episodesCacheTag(tenantId));
    }

    return { message: reordered.message, ok: false };
  }

  updateTag(episodesCacheTag(tenantId));

  return {
    ok: true,
  };
};

const bulkEditEpisodeCreditsSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  const base = {
    episodeIds: jsonRecordIdArrayFormSchema,
    seriesId: requiredRecordId(
      t("admin.series.episodes.validation.series_missing")
    ),
  };

  const creditId = requiredRecordId(
    t("admin.series.episodes.credits.validation.credit_required")
  );

  const shareInvalid = t(
    "admin.series.episodes.credits.validation.share_invalid"
  );

  return z.discriminatedUnion(
    "operation",
    [
      z
        .object({
          ...base,
          creatorId: creditId,
          operation: z.literal(["add", "remove"]),
          roleId: creditId,
        })
        .transform(({ creatorId, operation, roleId, ...target }) => ({
          ...target,
          operation: { credit: { creatorId, roleId }, type: operation },
        })),
      z
        .object({
          ...base,
          fromCreatorId: creditId,
          fromRoleId: creditId,
          operation: z.literal("replace"),
          toCreatorId: creditId,
          toRoleId: creditId,
        })
        .refine(
          (value) =>
            value.fromCreatorId !== value.toCreatorId ||
            value.fromRoleId !== value.toRoleId,
          {
            error: t("admin.series.episodes.credits.validation.replace_same"),
            path: ["toCreatorId"],
          }
        )
        .transform(
          ({
            fromCreatorId,
            fromRoleId,
            operation,
            toCreatorId,
            toRoleId,
            ...target
          }) => ({
            ...target,
            operation: {
              from: { creatorId: fromCreatorId, roleId: fromRoleId },
              to: { creatorId: toCreatorId, roleId: toRoleId },
              type: operation,
            },
          })
        ),
      z
        .object({
          ...base,
          creatorId: creditId,
          operation: z.literal("set_share"),
          roleId: creditId,
          // `sharePercentToBps` reads an empty box as 0, but here it names no
          // share to set, so it is refused first.
          share: requiredTrimmedString(shareInvalid)
            .transform(sharePercentToBps)
            .pipe(z.number({ error: shareInvalid })),
        })
        .transform(({ creatorId, operation, roleId, share, ...target }) => ({
          ...target,
          operation: {
            credit: { creatorId, roleId },
            shareBps: share,
            type: operation,
          },
        })),
    ],
    {
      error: t("admin.series.episodes.credits.validation.operation_required"),
    }
  );
};

const listEpisodeCreditRangeOptionsSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    seriesId: requiredRecordId(
      t("admin.series.episodes.validation.series_missing")
    ),
  });
};

export const listEpisodeCreditRangeOptionsAction = async (
  tenantIdInput: string,
  seriesId: string
): Promise<ListEpisodeCreditRangeCatalogResult> => {
  const { locale, tenantId } = await getActionContext(tenantIdInput);
  const schema = await listEpisodeCreditRangeOptionsSchema(locale);

  const parsed = schema.safeParse({ seriesId });

  if (!parsed.success) {
    const message = toFormErrorMessage(parsed.error, { locale });

    return {
      creatorRoles: [],
      creators: [],
      episodes: [],
      episodesErrorMessage: message,
    };
  }

  // The tenant comes from the client and these lists are read with the
  // service credential, which answers for any tenant.
  await verifyAdminSession(tenantId);

  const [episodesResult, creatorsResult, creatorRolesResult] =
    await Promise.all([
      listAllEpisodesForTenant(
        { seriesId: parsed.data.seriesId, tenantId },
        locale
      ),
      listAllCreatorsForTenant(tenantId, locale),
      listCreatorRolesForTenant(tenantId, locale),
    ]);

  return {
    creatorRoles: creatorRolesResult.creatorRoles,
    creatorRolesErrorMessage: creatorRolesResult.ok
      ? undefined
      : creatorRolesResult.message,
    creators: creatorsResult.creators.map((creator) => ({
      id: creator.id,
      name: creator.name,
    })),
    creatorsErrorMessage: creatorsResult.ok
      ? undefined
      : creatorsResult.message,
    episodes: episodesResult.ok
      ? episodesResult.episodes.map((episode) => ({
          id: episode.id,
          published: episode.status === "published",
          publicId: episode.publicId,
          title: episode.title,
        }))
      : [],
    episodesErrorMessage: episodesResult.ok
      ? undefined
      : episodesResult.message,
  };
};

export const bulkEditEpisodeCreditsAction = async (
  _prevState: BulkEditEpisodeCreditsActionState,
  formData: FormData
): Promise<BulkEditEpisodeCreditsActionState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    bulkEditEpisodeCreditsSchema(locale),
  ]);

  const fields = {
    creatorId: { kind: "value", name: "creator_id" },
    episodeIds: { kind: "value", name: "episode_ids" },
    fromCreatorId: { kind: "value", name: "from_creator_id" },
    fromRoleId: { kind: "value", name: "from_role_id" },
    operation: "value",
    roleId: { kind: "value", name: "role_id" },
    seriesId: { kind: "value", name: "series_id" },
    share: "value",
    toCreatorId: { kind: "value", name: "to_creator_id" },
    toRoleId: { kind: "value", name: "to_role_id" },
  } as const;

  const parsed = schema.safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, {
      hidden: ["episodeIds", "operation", "seriesId"],
      locale,
    });
  }

  await verifyAdminSession(tenantId);

  const listed = await listAllEpisodesForTenant(
    { seriesId: parsed.data.seriesId, tenantId },
    locale
  );

  if (!listed.ok) {
    return {
      message: listed.message,
      ok: false,
    };
  }

  const resolved = selectedEpisodesInSeries(
    listed.episodes,
    parsed.data.episodeIds
  );

  if (!resolved.ok) {
    return {
      message:
        resolved.reason === "changed"
          ? t("admin.series.episodes.credits.errors.episodes_changed")
          : t("admin.series.episodes.credits.validation.selection_required"),
      ok: false,
    };
  }

  const selected = resolved.episodes;

  if (selected.length > MAX_BULK_EPISODE_CREDIT_EPISODES) {
    return {
      message: t(
        "admin.series.episodes.credits.validation.selection_too_many",
        {
          count: MAX_BULK_EPISODE_CREDIT_EPISODES,
        }
      ),
      ok: false,
    };
  }

  const result = await withAdminSessionReauth(() =>
    bulkEditEpisodeCredits(
      {
        operation: parsed.data.operation,
        episodeIds: selected.map((episode) => episode.id),
        seriesId: parsed.data.seriesId,
        tenantId,
      },
      locale
    )
  );

  if (!result.ok) {
    return result;
  }

  updateTag(episodesCacheTag(tenantId));

  const changed = new Set(result.changedEpisodeIds);

  const approved = selected.filter(
    (episode) =>
      changed.has(episode.id) &&
      episode.status === "scheduled" &&
      episode.reviewState === "approved"
  );

  return {
    ...result,
    reopenedEpisodeCount: await countReopenedEpisodes(
      approved,
      { seriesId: parsed.data.seriesId, tenantId },
      locale
    ),
  };
};

/**
 * Whether a bulk save took back the approval of an episode it changed, which
 * its answer does not say. The list marks the episodes under review, so its
 * tag is cleared first.
 */
const bulkReviewReopened = async (
  before: readonly EpisodeItem[],
  saved: readonly { episodeId: string }[],
  series: { seriesId: string; tenantId: string },
  locale: Locale
): Promise<boolean> => {
  updateTag(episodesCacheTag(series.tenantId));

  const changed = new Set(saved.map(({ episodeId }) => episodeId));

  const approved = before.filter(
    (episode) =>
      changed.has(episode.id) &&
      episode.status === "scheduled" &&
      episode.reviewState === "approved"
  );

  return (await countReopenedEpisodes(approved, series, locale)) > 0;
};

const createSeriesFreeWindowsSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  const base = {
    endsAt: optionalTrimmedString(),
    seriesId: requiredRecordId(
      t("admin.series.episodes.validation.series_missing")
    ),
    startsAt: optionalTrimmedString(),
  };

  return z.discriminatedUnion(
    "target",
    [
      z.object({
        ...base,
        episodeIds: jsonRecordIdArrayFormSchema,
        target: z.literal("selected"),
      }),
      z.object({
        ...base,
        firstCount: boundedIntFormSchema(
          t(
            "admin.series.episodes.free_windows.validation.first_count_invalid",
            { max: MAX_SERIES_FREE_WINDOW_EPISODES }
          ),
          { max: MAX_SERIES_FREE_WINDOW_EPISODES, min: 1 }
        ),
        target: z.literal("first"),
      }),
      z.object({ ...base, target: z.literal("all") }),
    ],
    {
      error: t("admin.series.episodes.free_windows.validation.target_invalid"),
    }
  );
};

/**
 * The free reading period action on the series episode list: one period on
 * the checked episodes, on the first ones, or on all of them, in one
 * all-or-nothing call. The windows show on each episode's screen rather than
 * on the list, so success is a message rather than a refresh.
 */
export const createSeriesFreeWindowsAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    createSeriesFreeWindowsSchema(locale),
  ]);

  const fields = {
    endsAt: { kind: "value", name: "ends_at" },
    episodeIds: { kind: "value", name: "episode_ids" },
    firstCount: { kind: "value", name: "first_count" },
    seriesId: { kind: "value", name: "series_id" },
    startsAt: { kind: "value", name: "starts_at" },
    target: "value",
  } as const;

  const parsed = schema.safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, {
      hidden: ["episodeIds", "seriesId", "target"],
      locale,
    });
  }

  const { seriesId } = parsed.data;

  const period = await toScheduledPeriod(
    parsed.data,
    await readTenantTimeZone(tenantId),
    locale
  );

  if (!period.ok) {
    return period;
  }

  await verifyAdminSession(tenantId);
  const listed = await listAllEpisodesForTenant({ seriesId, tenantId }, locale);

  if (!listed.ok) {
    return { message: listed.message, ok: false };
  }

  const covered = freeWindowEpisodes(listed.episodes, parsed.data);

  if (!covered.ok) {
    if (covered.reason === "too-many") {
      return {
        message: t(
          "admin.series.episodes.free_windows.validation.selection_too_many",
          { count: MAX_SERIES_FREE_WINDOW_EPISODES }
        ),
        ok: false,
      };
    }

    if (covered.reason === "changed") {
      return {
        message: t(
          "admin.series.episodes.free_windows.errors.episodes_changed"
        ),
        ok: false,
      };
    }

    return {
      message:
        parsed.data.target === "selected"
          ? t("admin.series.episodes.free_windows.validation.selection_empty")
          : t("admin.series.episodes.free_windows.errors.no_episodes"),
      ok: false,
    };
  }

  const result = await withAdminSessionReauth(() =>
    createSeriesFreeWindows(
      {
        endsAt: period.endsAt,
        episodeIds: covered.episodeIds,
        startsAt: period.startsAt,
        seriesId,
        tenantId,
      },
      locale
    )
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(episodeFreeWindowsCacheTag(tenantId));
  const count = result.freeWindows.length;

  const reviewReopened = await bulkReviewReopened(
    listed.episodes,
    result.freeWindows,
    { seriesId, tenantId },
    locale
  );

  return {
    message: reviewReopened
      ? t("admin.series.episodes.free_windows.bulk_created_in_review", {
          count,
        })
      : t("admin.series.episodes.free_windows.bulk_created", { count }),
    ok: true,
  };
};

/**
 * The most episodes `CreateSeriesCampaignPrices` takes in one call. A campaign
 * names every episode it covers, since its price has to undercut each one's.
 */
const MAX_SERIES_CAMPAIGN_PRICE_EPISODES = 1000;

const createSeriesCampaignPricesSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    endsAt: optionalTrimmedString(),
    episodeIds: jsonRecordIdArrayFormSchema,
    // Read once the tenant's currency is known.
    price: rawPriceFormSchema,
    // The currency the form showed the price in.
    priceCurrency: rawPriceFormSchema,
    seriesId: requiredRecordId(
      t("admin.series.episodes.validation.series_missing")
    ),
    startsAt: optionalTrimmedString(),
  });
};

/**
 * The campaign price action on the series episode list: one price and period
 * on the checked episodes, in one all-or-nothing call. The campaigns show on
 * each episode's screen rather than on the list, so success is a message
 * rather than a refresh.
 */
export const createSeriesCampaignPricesAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    createSeriesCampaignPricesSchema(locale),
  ]);

  const fields = {
    endsAt: { kind: "value", name: "ends_at" },
    episodeIds: { kind: "value", name: "episode_ids" },
    price: "value",
    priceCurrency: { kind: "value", name: "price_currency" },
    seriesId: { kind: "value", name: "series_id" },
    startsAt: { kind: "value", name: "starts_at" },
  } as const;

  const parsed = schema.safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, {
      hidden: ["episodeIds", "seriesId"],
      locale,
    });
  }

  const { seriesId } = parsed.data;

  const period = await toScheduledPeriod(
    parsed.data,
    await readTenantTimeZone(tenantId),
    locale
  );

  if (!period.ok) {
    return period;
  }

  await verifyAdminSession(tenantId);
  const price = await parseCampaignPrice(parsed.data, tenantId, locale);

  if (!price.ok) {
    return refusedPrice(price, "price", locale);
  }

  const listed = await listAllEpisodesForTenant({ seriesId, tenantId }, locale);

  if (!listed.ok) {
    return { message: listed.message, ok: false };
  }

  const resolved = selectedEpisodesInSeries(
    listed.episodes,
    parsed.data.episodeIds
  );

  if (!resolved.ok) {
    return {
      message:
        resolved.reason === "changed"
          ? t("admin.series.episodes.campaign_prices.errors.episodes_changed")
          : t(
              "admin.series.episodes.campaign_prices.validation.selection_empty"
            ),
      ok: false,
    };
  }

  const selected = resolved.episodes;

  if (selected.length > MAX_SERIES_CAMPAIGN_PRICE_EPISODES) {
    return {
      message: t(
        "admin.series.episodes.campaign_prices.validation.selection_too_many",
        { count: MAX_SERIES_CAMPAIGN_PRICE_EPISODES }
      ),
      ok: false,
    };
  }

  const result = await withAdminSessionReauth(() =>
    createSeriesCampaignPrices(
      {
        currency: price.currency,
        endsAt: period.endsAt,
        episodeIds: selected.map((episode) => episode.id),
        price: price.value,
        startsAt: period.startsAt,
        seriesId,
        tenantId,
      },
      locale
    )
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(episodeCampaignPricesCacheTag(tenantId));
  const count = result.campaignPrices.length;

  const reviewReopened = await bulkReviewReopened(
    listed.episodes,
    result.campaignPrices,
    { seriesId, tenantId },
    locale
  );

  return {
    message: reviewReopened
      ? t("admin.series.episodes.campaign_prices.bulk_created_in_review", {
          count,
        })
      : t("admin.series.episodes.campaign_prices.bulk_created", { count }),
    ok: true,
  };
};
