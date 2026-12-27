import { toFormDataInput } from "@publira/utils/form-data";
import { z } from "zod";

import { publicIdSchema } from "./public-id";

const submittedEpisodeSchema = z.object({
  episodePublicId: publicIdSchema,
  seriesPublicId: publicIdSchema,
});

/**
 * The episode a refused form names, for the path the reader is sent back to, or
 * `null` when it names none.
 */
export const submittedEpisode = (
  formData: FormData
): z.output<typeof submittedEpisodeSchema> | null =>
  submittedEpisodeSchema.safeParse(
    toFormDataInput(formData, {
      episodePublicId: "value",
      seriesPublicId: "value",
    })
  ).data ?? null;
