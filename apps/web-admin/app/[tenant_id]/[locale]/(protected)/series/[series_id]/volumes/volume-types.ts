/** An episode of the series, as a volume's episode list names it. */
export interface VolumeEpisodeOption {
  id: string;
  title: string;
  /** Where the episode stands in the series, 1-based, as its list shows it. */
  position: number;
}
