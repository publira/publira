import type { UnchangedEpisodeCreditItem } from "#lib/episode";

/**
 * What the create form's second submit control posts as `after_create`, to go
 * on to the next episode of the series rather than to the one just created.
 */
export const AFTER_CREATE_ANOTHER = "another";

/**
 * Result of a reorder of the episodes, which the list submits rather than a
 * form.
 */
export type EpisodeReorderResult =
  | { ok: true }
  | { ok: false; message: string };

export interface EpisodeCreditRangeOption {
  id: string;
  /** Whether the episode is published, as opposed to a draft or scheduled. */
  published: boolean;
  publicId: string;
  title: string;
}

export interface CreditPickerOption {
  id: string;
  name: string;
}

export interface ListEpisodeCreditRangeCatalogResult {
  creatorRoles: CreditPickerOption[];
  creatorRolesErrorMessage?: string;
  creators: CreditPickerOption[];
  creatorsErrorMessage?: string;
  episodes: EpisodeCreditRangeOption[];
  episodesErrorMessage?: string;
}

export type BulkEditEpisodeCreditsActionState =
  | {
      ok: true;
      changedEpisodeIds: string[];
      /** How many of the changed episodes lost their approval to the change. */
      reopenedEpisodeCount: number;
      unchangedEpisodes: UnchangedEpisodeCreditItem[];
    }
  | {
      ok: false;
      message: string;
      /** Keyed by the name each control posts as. */
      fieldErrors?: Partial<Record<string, string>>;
    }
  | null;
