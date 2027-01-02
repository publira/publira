import type { Locale } from "@publira/i18n";

import { CreatorCredits } from "#components/creator-credits";
import type { CreatorCredit } from "#lib/catalog";
import { getPublishedCreatorDetail } from "#lib/creators";

/**
 * Who made the episode, each name opening the creator's page.
 *
 * Only a creator credited on a published series has a page. The work's own
 * creators therefore have one, while a guest credited on the episode alone may
 * not: their page is looked up, and a name whose page is missing or could not
 * be read stays text rather than leading to a not-found page.
 */
export const EpisodeCredits = async ({
  credits,
  locale,
  tenantId,
  workCredits,
}: {
  credits: CreatorCredit[];
  locale: Locale;
  tenantId: string;
  workCredits: CreatorCredit[];
}) => {
  const linkedCreatorIds = new Set(
    workCredits.map((credit) => credit.publicId)
  );

  const guestIds = new Set<string>();

  for (const { publicId } of credits) {
    if (!linkedCreatorIds.has(publicId)) {
      guestIds.add(publicId);
    }
  }

  await Promise.all(
    Array.from(guestIds, async (creatorId) => {
      const result = await getPublishedCreatorDetail(tenantId, creatorId, {
        limit: 1,
        locale,
      });

      if (result.ok && result.value) {
        linkedCreatorIds.add(creatorId);
      }
    })
  );

  return (
    <CreatorCredits
      credits={credits}
      linkedCreatorIds={linkedCreatorIds}
      locale={locale}
    />
  );
};
