import { notFound } from "next/navigation";

import { getSeries } from "#lib/series";

/** The series by its title, or by its public ID when the read failed. */
export const SeriesTitle = async ({
  seriesPublicId,
}: {
  seriesPublicId: string;
}) => {
  const result = await getSeries({ publicId: seriesPublicId });

  if (result.ok) {
    return result.series.title;
  }

  if (result.notFound) {
    notFound();
  }

  return seriesPublicId;
};
