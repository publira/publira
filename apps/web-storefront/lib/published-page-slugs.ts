import { readTagRevalidatedAt } from "@publira/next-cache-handlers/tags";
import { createRevalidatedCache } from "@publira/utils/revalidated-cache";

/** The one call the resolver makes to the public API, and what it reads back. */
interface PageSlugsClient {
  pages: {
    listPublishedPageSlugs: (request: {
      tenant: { tenantId: string };
    }) => Promise<{ slugs: string[] }>;
  };
}

/**
 * Every published page of a tenant, the footer links included.
 *
 * The locale stays out of the tag. Each locale is already its own cache entry,
 * because the read takes the locale as an argument, and a publish drops this
 * one tag — not a per-locale one — so every locale of the list is cleared
 * together.
 *
 * It is exported here rather than from `lib/pages.ts` so that the proxy does
 * not import the cached reads.
 */
export const pagesCacheTag = (tenantId: string): string =>
  `tenant:${tenantId.trim()}:pages`;

/**
 * A tenant's published page slugs (`/privacy`), held per instance for the
 * proxy, where no `"use cache"` runs. A revalidation of `pagesCacheTag`, read
 * back from the shared Redis on every call, makes the next call read them
 * again; when Redis cannot be read, `ttl` bounds how stale they get.
 */
export const createPublishedPageSlugResolver = (
  publicApiClient: PageSlugsClient,
  options?: {
    max?: number;
    now?: () => number;
    readRevalidatedAt?: (tag: string) => Promise<number | undefined>;
    ttl?: number;
  }
) => {
  const cache = createRevalidatedCache<
    ReadonlySet<string>,
    ReadonlySet<string> | null
  >({
    max: options?.max ?? 500,
    now: options?.now,
    readRevalidatedAt: options?.readRevalidatedAt ?? readTagRevalidatedAt,
    tagOf: pagesCacheTag,
    ttl: options?.ttl ?? 60_000,
  });

  /** `null` when the slugs cannot be read and nothing was held. */
  return function resolvePublishedPageSlugs(
    tenantId: string
  ): Promise<ReadonlySet<string> | null> {
    return cache.get(tenantId, {
      // The proxy runs this on every page request, so a throw would take the
      // whole site down over the few paths a published page serves. A failed
      // read keeps serving what was held rather than dropping every page to
      // the app's 404 until the API answers again.
      onFailure: (error, held) => {
        console.warn("[web-storefront] listPublishedPageSlugs failed", error);

        return held ?? null;
      },
      read: async () => {
        const response = await publicApiClient.pages.listPublishedPageSlugs({
          tenant: { tenantId },
        });

        return new Set(response.slugs);
      },
    });
  };
};
