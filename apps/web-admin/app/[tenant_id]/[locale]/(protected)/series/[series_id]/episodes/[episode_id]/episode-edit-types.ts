import type { CreatorCreditSource } from "@publira/api-client/admin/types";

import type { EpisodeDeletionReference } from "#lib/episode";

/** The episode a form on its screen changes. */
export interface EpisodeTarget {
  /** The internal ID the Action acts on. */
  episodeId: string;
  /** The ID in the screen's URL, which the Action redirects back to. */
  episodePublicId: string;
  seriesPublicId: string;
  tenantId: string;
}

export interface EpisodeCreatorCredit {
  creatorId: string;
  roleId: string;
  /** Basis points: 10000 is 100%. */
  shareBps: number;
  source: CreatorCreditSource;
}

export type EpisodeEditActionState = {
  ok: boolean;
  message: string;
} | null;

/**
 * Result of a reorder of the episode's pages, which the grid submits rather
 * than a form. `reviewReopened` is set when the new order took the episode's
 * approval back.
 */
export type EpisodeImageReorderResult =
  | { ok: true; reviewReopened: boolean }
  | { ok: false; message: string };

/**
 * A deletion the API refused, with the list that holds what refers to the
 * episode when one does. A deletion that goes through leaves the screen
 * instead of answering.
 */
export type EpisodeDeleteActionState = {
  ok: false;
  message: string;
  reference?: EpisodeDeletionReference;
} | null;
