import { Message } from "#components/message";
import { redirectToLoginIfSessionRejected } from "#lib/auth-session";
import { listEpisodeImages } from "#lib/episode";
import { getMessagesFor } from "#lib/messages";
import { getTenantCurrency } from "#lib/public-api";
import { getSeries } from "#lib/series";

import type { EditEpisodeSectionProps } from "../_lib/edit-episode-context";
import {
  loadEpisode,
  resolveEditEpisodeContext,
  toEpisodeTarget,
} from "../_lib/edit-episode-context";
import { updateEpisodePricingAction } from "../_lib/pricing-actions";
import { EpisodePricingForm } from "./episode-pricing-form";
import { EpisodeSectionError } from "./episode-section-error";

export const EpisodePricingSection = async ({
  params,
}: EditEpisodeSectionProps) => {
  const context = await resolveEditEpisodeContext(params);

  const [episodeResult, currency, seriesResult] = await Promise.all([
    loadEpisode(context),
    getTenantCurrency(context.tenantId),
    getSeries({ publicId: context.seriesId }),
  ]);

  if (!episodeResult.ok) {
    return (
      <EpisodeSectionError
        message={episodeResult.message}
        title={<Message message="admin.series.episodes.pricing.error" />}
      />
    );
  }

  // A price shown or entered in no currency is a number nobody can read.
  if (!currency) {
    const t = await getMessagesFor(context.locale);

    return (
      <EpisodeSectionError
        message={t("admin.price.currency_unavailable")}
        title={<Message message="admin.series.episodes.pricing.error" />}
      />
    );
  }

  const {
    previewPageCount,
    price,
    readingPeriodHours,
    rentalPeriodHours,
    rentalPrice,
  } = episodeResult.episode;

  // Only the note on a preview past the last page needs the pages, so a read
  // that fails leaves that note out rather than the form.
  const imagesResult = await listEpisodeImages(
    { episodeId: episodeResult.episode.id, tenantId: context.tenantId },
    context.locale
  );

  await redirectToLoginIfSessionRejected(imagesResult);

  // An episode that is not rented offers the series' period, so renting it
  // takes only a price. A series that could not be read offers none.
  const seriesRentalPeriodHours = seriesResult.ok
    ? seriesResult.series.rentalPeriodHours
    : 0;

  const initialRentalPeriodHours =
    rentalPrice > 0 ? rentalPeriodHours : seriesRentalPeriodHours;

  // The price input is uncontrolled, so a refresh that brings another
  // currency, from an image upload or a reorder on this screen, would keep the
  // amount typed in the old one beside the new currency the form sends with it.
  // The currency is in the key so that the form starts over in it instead.
  return (
    <EpisodePricingForm
      action={updateEpisodePricingAction}
      currency={currency}
      initialPreviewPageCount={previewPageCount}
      initialPrice={price}
      initialReadingPeriodHours={readingPeriodHours}
      initialRentalPeriodHours={initialRentalPeriodHours}
      initialRentalPrice={rentalPrice}
      key={`${context.episodeId}:pricing:${currency}:${price}:${readingPeriodHours}:${rentalPrice}:${initialRentalPeriodHours}:${previewPageCount}`}
      pageCount={imagesResult.ok ? imagesResult.images.length : undefined}
      target={toEpisodeTarget(context, episodeResult.episode.id)}
    />
  );
};
