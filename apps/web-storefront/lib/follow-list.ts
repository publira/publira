import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  Code,
  isRpcError,
  rpcErrorDisposition,
} from "@publira/api-client/errors";
import { ClientSurface } from "@publira/api-client/public/types";
import type { MyFollow } from "@publira/api-client/public/types";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import { cacheTag } from "next/cache";

import { apiClient, buildSessionHeaders } from "./api-client";
import { applyOutsideChangeCacheLife } from "./cached-read";
import { followsCacheTag, toFollowTargetKind } from "./follow";
import type { FollowTargetKind } from "./follow";
import { getMessagesFor } from "./messages";
import { resolveAccessToken } from "./session";

const defaultFollowPageSize = 20;

/** The generated `MyFollow` fields {@link mapMyFollow} reads. */
type RawMyFollow = Pick<
  MyFollow,
  | "followedAt"
  | "targetId"
  | "targetName"
  | "targetNameLocale"
  | "targetPublicId"
  | "targetType"
>;

export interface FollowListItem {
  followedAt: string;
  href: string;
  publicId: string;
  /** The internal ID of the followed series or creator, which unfollowing takes. */
  targetId: string;
  targetKind: FollowTargetKind;
  title: string;
  /** Absent for a creator, whose name is not translated. */
  titleLocale: string | undefined;
}

export type ListMyFollowsResult =
  | {
      follows: FollowListItem[];
      nextToken: string;
      ok: true;
      previousToken: string;
    }
  | {
      follows: FollowListItem[];
      message: string;
      nextToken: string;
      ok: false;
      previousToken: string;
      requiresSignIn: boolean;
    };

export interface ListMyFollowsInput {
  limit?: number;
  /** UI locale of the titles and the failure wording; part of the cache key. */
  locale: Locale;
  token?: string;
}

const emptyFollowPage: Pick<
  ListMyFollowsResult,
  "follows" | "nextToken" | "previousToken"
> = {
  follows: [],
  nextToken: "",
  previousToken: "",
};

/**
 * Only an expired or missing session sends the reader back through login.
 * `InvalidArgument` is not a session problem here: a cursor token can pass
 * the base64url shape check and still be rejected by `ListMyFollows`.
 * Treating that as sign-in would bounce the same `?token=` URL after login.
 */
const isSignInRequiredError = (cause: unknown): boolean =>
  isRpcError(cause, Code.Unauthenticated);

const followHref = (kind: FollowTargetKind, publicId: string): string =>
  kind === "creator" ? `/creators/${publicId}` : `/series/${publicId}`;

const mapMyFollow = (item: RawMyFollow): FollowListItem | null => {
  const publicId = item.targetPublicId?.trim() ?? "";
  const targetId = item.targetId?.trim() ?? "";
  const targetKind = toFollowTargetKind(item.targetType);

  if (!(publicId && targetId && targetKind)) {
    return null;
  }

  return {
    publicId,
    targetId,
    targetKind,
    followedAt: item.followedAt ?? "",
    href: followHref(targetKind, publicId),
    title: item.targetName,
    titleLocale: item.targetNameLocale || undefined,
  };
};

/** A private, paged list of the signed-in member's currently public follows. */
const readFollowList = async (
  tenantId: string,
  input: ListMyFollowsInput,
  accessToken: string
): Promise<CachedRead<ListMyFollowsResult>> => {
  "use cache: private";
  cacheTag(followsCacheTag(tenantId));
  applyOutsideChangeCacheLife();

  const { locale } = input;
  const t = await getMessagesFor(locale);

  if (!accessToken) {
    return {
      ...emptyFollowPage,
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: true,
    };
  }

  try {
    const response = await apiClient.follow.listMyFollows(
      {
        locale,
        limit: input.limit ?? defaultFollowPageSize,
        surface: ClientSurface.WEB,
        tenant: { tenantId },
        token: input.token ?? "",
      },
      buildSessionHeaders(accessToken)
    );

    return {
      follows: (response.follows ?? []).flatMap((item) => {
        const mapped = mapMyFollow(item);

        return mapped ? [mapped] : [];
      }),
      nextToken: response.nextToken ?? "",
      ok: true,
      previousToken: response.previousToken ?? "",
    };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      ...emptyFollowPage,
      message: rpcErrorMessage(error, t("storefront.settings.follows_failed"), {
        locale,
      }),
      ok: false,
      requiresSignIn: isSignInRequiredError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

export const listMyFollows = async (
  tenantId: string,
  input: ListMyFollowsInput
): Promise<ListMyFollowsResult> => {
  const accessToken = await resolveAccessToken();

  return settleCachedRead(await readFollowList(tenantId, input, accessToken));
};
