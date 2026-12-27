import { Message } from "#components/message";
import { listEpisodeCampaignPrices } from "#lib/episode-campaign-price";
import { getMessagesFor } from "#lib/messages";
import { getTenantCurrency } from "#lib/public-api";
import { readTenantTimeZone } from "#lib/tenant-timezone";

import {
  createEpisodeCampaignPriceAction,
  deleteEpisodeCampaignPriceAction,
} from "../_lib/campaign-price-actions";
import type { EditEpisodeSectionProps } from "../_lib/edit-episode-context";
import {
  loadEpisode,
  resolveEditEpisodeContext,
  toEpisodeTarget,
} from "../_lib/edit-episode-context";
import { EpisodeCampaignPricesSection } from "./episode-campaign-prices-section";
import { EpisodeSectionError } from "./episode-section-error";

export const EpisodeCampaignPricesSectionData = async ({
  params,
}: EditEpisodeSectionProps) => {
  const context = await resolveEditEpisodeContext(params);

  const [episodeResult, currency, timeZone] = await Promise.all([
    loadEpisode(context),
    getTenantCurrency(context.tenantId),
    readTenantTimeZone(context.tenantId),
  ]);

  if (!episodeResult.ok) {
    return (
      <EpisodeSectionError
        message={episodeResult.message}
        title={
          <Message message="admin.series.episodes.campaign_prices.list_error" />
        }
      />
    );
  }

  // A campaign price shown or entered in no currency is a number nobody can
  // read, as the episode's own price is.
  if (!currency) {
    const t = await getMessagesFor(context.locale);

    return (
      <EpisodeSectionError
        message={t("admin.price.currency_unavailable")}
        title={
          <Message message="admin.series.episodes.campaign_prices.list_error" />
        }
      />
    );
  }

  const campaignPricesResult = await listEpisodeCampaignPrices({
    episodeId: episodeResult.episode.id,
  });

  // A failed read hands back no campaigns, and "nothing scheduled" next to a
  // form would invite scheduling over a campaign nobody could see.
  if (!campaignPricesResult.ok) {
    return (
      <EpisodeSectionError
        message={campaignPricesResult.message}
        title={
          <Message message="admin.series.episodes.campaign_prices.list_error" />
        }
      />
    );
  }

  // The price input is uncontrolled, so the currency is in the key for the
  // reason the pricing form's is: a refresh that brings another currency
  // starts the form over in it. The dates are kept as typed, so the campaigns
  // are in it too: a campaign the form created, or one added or deleted
  // elsewhere, starts it over.
  return (
    <EpisodeCampaignPricesSection
      campaignPrices={campaignPricesResult.campaignPrices}
      createAction={createEpisodeCampaignPriceAction}
      currency={currency}
      deleteAction={deleteEpisodeCampaignPriceAction}
      episodePrice={episodeResult.episode.price}
      key={`${context.episodeId}:campaign:${currency}:${timeZone ?? ""}:${campaignPricesResult.campaignPrices.map(({ id }) => id).join(",")}`}
      locale={context.locale}
      now={Temporal.Now.instant()}
      target={toEpisodeTarget(context, episodeResult.episode.id)}
      timeZone={timeZone}
    />
  );
};
