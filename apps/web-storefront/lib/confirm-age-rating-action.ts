"use server";

import { toFormDataInput } from "@publira/utils/form-data";
import { refresh } from "next/cache";
import { z } from "zod";

import { withConfirmedAgeRating } from "./age-rating";
import {
  readAgeRatingConfirmation,
  setAgeRatingConfirmation,
} from "./age-rating-confirmation-cookie";
import { assertSameOrigin } from "./csrf";

const confirmAgeRatingFormSchema = z.object({
  rating: z.enum(["r15", "r18", "unknown"]),
});

/**
 * Record that this browser confirms the rating the interstitial asked about.
 *
 * The confirmation is written to the cookie the rated pages read when they
 * render, and `refresh()` re-renders this reader's route with it, which is
 * what replaces the interstitial with the body: the body was never sent
 * before. It is a statement about this browser, not about an account, so a
 * reader who never signed in can make it too.
 */
export const confirmAgeRatingAction = async (
  formData: FormData
): Promise<void> => {
  await assertSameOrigin();

  const parsed = confirmAgeRatingFormSchema.safeParse(
    toFormDataInput(formData, { rating: "value" })
  );

  if (!parsed.success) {
    return;
  }

  const current = await readAgeRatingConfirmation();
  await setAgeRatingConfirmation(
    withConfirmedAgeRating(current, parsed.data.rating)
  );
  refresh();
};
