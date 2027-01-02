/**
 * Whether the reader owns every episode of the volume for good. Owned rather
 * than readable: a reader renting every episode, or holding a ticket for each,
 * is still offered the volume that keeps them. A volume of no episodes is
 * nobody's.
 */
export const ownsVolume = (
  { episodeIds }: { episodeIds: readonly string[] },
  ownedEpisodeIds: ReadonlySet<string>
): boolean =>
  episodeIds.length > 0 && episodeIds.every((id) => ownedEpisodeIds.has(id));
