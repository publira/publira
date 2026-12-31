/**
 * Which surfaces a work may be shown on: both, the web storefront alone, or
 * the mobile app alone.
 *
 * Strings rather than the generated `SurfaceAvailability` enum, because that is
 * what a form posts. `surface-availability-enum.ts` is where they meet the
 * enum, and it is in the server graph — this module is the half a Client
 * Component may import.
 */
export const SURFACE_AVAILABILITIES = ["all", "web", "app"] as const;

export type SurfaceAvailabilityValue = (typeof SURFACE_AVAILABILITIES)[number];

/** What a series nobody has set is shown on, as the API stores it. */
export const DEFAULT_SURFACE_AVAILABILITY: SurfaceAvailabilityValue = "all";

const surfaceAvailabilities: ReadonlySet<string> = new Set(
  SURFACE_AVAILABILITIES
);

export const isSurfaceAvailabilityValue = (
  value: string
): value is SurfaceAvailabilityValue => surfaceAvailabilities.has(value);

/**
 * What one episode states of its own. The empty value is the episode following
 * its series, stored as no value at all, which is what keeps it following after
 * the series changes.
 */
export type EpisodeAvailabilityOverride = "" | SurfaceAvailabilityValue;

export const EPISODE_AVAILABILITY_OVERRIDES = [
  "",
  ...SURFACE_AVAILABILITIES,
] as const satisfies readonly EpisodeAvailabilityOverride[];

const episodeAvailabilityOverrides: ReadonlySet<string> = new Set(
  EPISODE_AVAILABILITY_OVERRIDES
);

export const isEpisodeAvailabilityOverride = (
  value: string
): value is EpisodeAvailabilityOverride =>
  episodeAvailabilityOverrides.has(value);

/**
 * Where an episode is actually shown. The series is the upper bound, so an
 * episode naming the one surface its series is kept off is shown nowhere.
 */
export const episodeShownOn = (
  seriesAvailability: SurfaceAvailabilityValue,
  override: EpisodeAvailabilityOverride
): SurfaceAvailabilityValue | "none" => {
  if (override === "" || override === "all") {
    return seriesAvailability;
  }

  if (seriesAvailability === "all" || seriesAvailability === override) {
    return override;
  }

  return "none";
};
