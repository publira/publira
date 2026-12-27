import type { EpisodeItem, UnchangedEpisodeCreditItem } from "#lib/episode";

/**
 * What the create form's second submit control posts as `after_create`, to go
 * on to the next episode of the series rather than to the one just created.
 */
export const AFTER_CREATE_ANOTHER = "another";

export type EpisodeMutationMode = "create";

export type EpisodeActionState =
  | {
      ok: false;
      message: string;
      /** Keyed by the name each control posts as. */
      fieldErrors?: Partial<Record<string, string>>;
      mode: EpisodeMutationMode;
    }
  | {
      ok: true;
      message: string;
      mode: EpisodeMutationMode;
      episode: EpisodeItem;
    }
  | null;

/**
 * Result of a reorder of the episodes or of one episode's pages, which the
 * list submits rather than a form.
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
      unchangedEpisodes: UnchangedEpisodeCreditItem[];
    }
  | {
      ok: false;
      message: string;
      /** Keyed by the name each control posts as. */
      fieldErrors?: Partial<Record<string, string>>;
    }
  | null;
