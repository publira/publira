/**
 * The name of a cache tag for one tenant's data:
 * `tenant:<id>:<subject>[:<record>]`. Every `*CacheTag` function in `lib/` is
 * built on this one, so a read and the Action that clears it cannot spell the
 * same tag two ways.
 *
 * `publira server` sends tags of the same form to `/api/v1/revalidate`, which
 * marks them stale with `revalidateTag(tag, "max")`. That replaces an earlier
 * `updateTag()` of the same name, and the next read is then answered with the
 * entry from before the save. A subject the server also sends therefore takes
 * a `console-` prefix in the tag this app's Actions clear, and a read that has
 * to follow the server's writes carries the server's tag as a second one. Only
 * `site` is shared, because the page that saved it reads it again at once.
 */
export const tenantCacheTag = (
  tenantId: string,
  subject: string,
  record?: string
): string => {
  const tag = `tenant:${tenantId.trim()}:${subject}`;

  return record === undefined ? tag : `${tag}:${record}`;
};
