/** Unique run suffix so re-runs do not collide with leftover names, titles, or domains. */
export const uniqueSuffix = (): string =>
  crypto.randomUUID().replaceAll("-", "").slice(0, 12);
