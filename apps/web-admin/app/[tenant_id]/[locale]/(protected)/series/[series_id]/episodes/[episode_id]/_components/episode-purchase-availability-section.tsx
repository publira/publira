import { Message } from "#components/message";
import { redirectToLoginIfSessionRejected } from "#lib/auth-session";
import { resolvePurchaseAvailability } from "#lib/purchase-availability";
import { getSeries } from "#lib/series";
import { getTenantPurchaseSettings } from "#lib/tenant-purchase-settings";

import { updateEpisodePurchaseAvailabilityAction } from "../_lib/availability-actions";
import type { EditEpisodeSectionProps } from "../_lib/edit-episode-context";
import {
  loadEpisode,
  resolveEditEpisodeContext,
  toEpisodeTarget,
} from "../_lib/edit-episode-context";
import { EpisodePurchaseAvailabilityForm } from "./episode-purchase-availability-form";
import { EpisodeSectionError } from "./episode-section-error";

export const EpisodePurchaseAvailabilitySection = async ({
  params,
}: EditEpisodeSectionProps) => {
  const context = await resolveEditEpisodeContext(params);

  const [episodeResult, seriesResult, purchaseSettingsResult] =
    await Promise.all([
      loadEpisode(context),
      // Likewise only to name the place of sale the series follows; a series
      // that sets none follows the tenant's default.
      getSeries({ publicId: context.seriesId }),
      getTenantPurchaseSettings(context.tenantId, context.locale),
    ]);

  await redirectToLoginIfSessionRejected(purchaseSettingsResult);

  if (!episodeResult.ok) {
    return (
      <EpisodeSectionError
        message={episodeResult.message}
        title={
          <Message message="admin.series.episodes.purchase_availability.error" />
        }
      />
    );
  }

  return (
    <EpisodePurchaseAvailabilityForm
      action={updateEpisodePurchaseAvailabilityAction}
      initialPurchaseAvailability={episodeResult.purchaseAvailability}
      key={`${context.episodeId}:purchase:${episodeResult.purchaseAvailability}`}
      seriesPurchaseAvailability={
        seriesResult.ok && purchaseSettingsResult.ok
          ? resolvePurchaseAvailability(
              purchaseSettingsResult.settings.purchaseAvailability,
              seriesResult.purchaseAvailability
            )
          : undefined
      }
      target={toEpisodeTarget(context, episodeResult.episode.id)}
    />
  );
};
