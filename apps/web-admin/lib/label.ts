import type { Label } from "@publira/api-client/admin/types";
import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  Code,
  isMissingResourceRpcError,
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  RPC_ERROR_REASON,
  rpcErrorCode,
  rpcErrorDisposition,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
import type { RpcErrorReason } from "@publira/api-client/errors";
import { forEachPageWithToken } from "@publira/api-client/pagination";
import { toIntlLocale } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import { cacheTag } from "next/cache";
import { z } from "zod";

import { verifyAdminPageSession } from "./admin-page-session";
import {
  apiClient,
  withServiceHeaders,
  withSessionHeaders,
} from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import type { CropRect } from "./crop-rect";
import type { CursorPageOptions, CursorPageTokens } from "./cursor-page";
import {
  cursorPageRequest,
  cursorPageTokens,
  emptyCursorPageTokens,
} from "./cursor-page";
import type { EyeCatchImageChange } from "./eye-catch-image";
import {
  mentionsAspectImageRejection,
  mentionsImageRejection,
  mentionsStorageNotConfigured,
} from "./image-rejection";
import { getMessagesFor } from "./messages";
import type { AdminMessageKey } from "./messages";
import { getAccessToken } from "./session";

export interface LabelItem {
  /** The primary key an edit addresses the label by. */
  id: string;
  publicId: string;
  name: string;
  eyeCatchImageUpdatedAt: string;
  eyeCatchImageVariants: {
    variantType: string;
    label: string;
    url: string;
    contentType: string;
    width: number;
    height: number;
    fileSizeBytes: bigint;
  }[];
}

export type ListLabelsResult = CursorPageTokens &
  (
    | { ok: true; labels: LabelItem[] }
    | {
        ok: false;
        message: string;
        labels: LabelItem[];
      }
  );

export type CreateLabelResult =
  | { ok: true; label: LabelItem }
  | { ok: false; message: string };

export type UpdateLabelResult =
  | { ok: true; label: LabelItem }
  | { ok: false; message: string };

/**
 * The console screen that holds what keeps a label from being deleted, for a
 * refusal it can point to.
 */
export type LabelDeletionReference =
  | "promotion_codes"
  | "series"
  | "subscription_plans";

export type DeleteLabelResult =
  | { ok: true }
  | { ok: false; message: string; reference?: LabelDeletionReference };

/**
 * `notFound: true` is the "there is nothing to show here" failure the edit
 * screen turns into `notFound()`. It carries no message: the screen is replaced
 * by `not-found.tsx`, and wording that distinguished a missing label from
 * another tenant's label would leak whether it exists.
 *
 * The flag exists because `getLabel()` runs inside a `"use cache"`
 * scope, where a thrown `notFound()` is not observable by the caller.
 * The interrupt has to be raised by the caller, outside the cache scope.
 */
export type GetLabelResult =
  | { ok: true; label: LabelItem }
  | { notFound: true; ok: false }
  | {
      message: string;
      notFound?: false;
      ok: false;
    };

const invalidArgumentMessage = async (
  cause: unknown,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  return mentionsImageRejection(cause)
    ? t("admin.labels.image_invalid")
    : t("errors.rpc.invalid-argument");
};

const mapErrorToMessage = async (
  cause: unknown,
  fallbackMessage: string,
  locale: Locale,
  /** What any other failed precondition means for this write. */
  preconditionMessage?: string
): Promise<string> => {
  const t = await getMessagesFor(locale);

  return rpcErrorMessage(cause, fallbackMessage, {
    locale,
    overrides: {
      "invalid-argument": await invalidArgumentMessage(cause, locale),
      precondition: mentionsStorageNotConfigured(cause)
        ? t("admin.errors.storage_not_configured")
        : preconditionMessage,
    },
  });
};

/** The generated `Label` fields {@link mapLabel} reads. */
type RawLabel = Pick<
  Label,
  | "eyeCatchImageUpdatedAt"
  | "eyeCatchImageVariants"
  | "id"
  | "name"
  | "publicId"
>;

const mapLabel = (label: RawLabel): LabelItem => ({
  eyeCatchImageUpdatedAt: label.eyeCatchImageUpdatedAt ?? "",
  eyeCatchImageVariants: (label.eyeCatchImageVariants ?? []).flatMap(
    (variant) => {
      const mappedVariant = {
        contentType: variant.contentType ?? "",
        fileSizeBytes: variant.fileSizeBytes ?? 0n,
        height: variant.height ?? 0,
        label: variant.label ?? "",
        url: variant.url ?? "",
        variantType: variant.variantType ?? "",
        width: variant.width ?? 0,
      };

      return mappedVariant.label.length > 0 && mappedVariant.url.length > 0
        ? [mappedVariant]
        : [];
    }
  ),
  id: label.id,
  name: label.name,
  publicId: label.publicId,
});

/** The tag every label read is filed under, and every write to a label drops. */
export const labelsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "console-labels");

/** The tag one label's read carries. */
export const labelCacheTag = (tenantId: string, publicId: string): string =>
  tenantCacheTag(tenantId, "console-labels", publicId);

const listLabelsForTenant = async (
  tenantId: string,
  locale: Locale,
  options: CursorPageOptions
): Promise<CachedRead<ListLabelsResult>> => {
  "use cache";
  cacheTag(labelsCacheTag(tenantId));

  const t = await getMessagesFor(locale);

  try {
    const response = await apiClient.label.listLabels(
      {
        ...cursorPageRequest(options),
        tenant: { tenantId },
      },
      withServiceHeaders()
    );

    return {
      ...cursorPageTokens(response),
      labels: (response.labels ?? []).map((item) => mapLabel(item)),
      ok: true,
    };
  } catch (error) {
    // A `"use cache"` scope cannot rethrow: the fill would fail the whole
    // request. The entry is dropped instead, so the answer comes back as soon
    // as the API does, and an unexpected failure is thrown by the caller.
    dropFailedCacheEntry();

    return {
      ...emptyCursorPageTokens,
      labels: [],
      message: await mapErrorToMessage(
        error,
        t("admin.labels.list_failed"),
        locale
      ),
      ok: false,
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * One page of the tenant's labels, newest first.
 *
 * The rows keep the server's keyset order (`created_at`, `id` descending).
 * Sorting them here would only sort the rows that happen to share a page, which
 * reads as a broken order as soon as the list spans more than one page.
 */
export const listLabels = async (
  options: CursorPageOptions = {}
): Promise<ListLabelsResult> => {
  const { locale, tenantId } = await verifyAdminPageSession();

  return settleCachedRead(await listLabelsForTenant(tenantId, locale, options));
};

const listAllLabelsForTenant = async (
  tenantId: string,
  locale: Locale
): Promise<CachedRead<ListLabelsResult>> => {
  "use cache";
  cacheTag(labelsCacheTag(tenantId));

  const t = await getMessagesFor(locale);

  try {
    const labels: LabelItem[] = [];

    const walkStop = await forEachPageWithToken(
      async (token, limit) => {
        const response = await apiClient.label.listLabels(
          {
            limit,
            token,
            tenant: { tenantId },
          },
          withServiceHeaders()
        );

        return {
          items: response.labels ?? [],
          nextToken: response.nextToken ?? "",
        };
      },
      (items) => {
        for (const item of items) {
          labels.push(mapLabel(item));
        }
      }
    );

    // Match listAllCreators / episode reorder: never hand the form a partial
    // option list that looks complete.
    if (walkStop !== "completed") {
      dropFailedCacheEntry();

      return {
        ...emptyCursorPageTokens,
        labels: [],
        message: t("admin.labels.list_failed"),
        ok: false,
      };
    }

    return {
      ...emptyCursorPageTokens,
      labels: labels.toSorted((a, b) =>
        a.name.localeCompare(b.name, toIntlLocale(locale))
      ),
      ok: true,
    };
  } catch (error) {
    // A `"use cache"` scope cannot rethrow: the fill would fail the whole
    // request. The entry is dropped instead, so the answer comes back as soon
    // as the API does, and an unexpected failure is thrown by the caller.
    dropFailedCacheEntry();

    return {
      ...emptyCursorPageTokens,
      labels: [],
      message: await mapErrorToMessage(
        error,
        t("admin.labels.list_failed"),
        locale
      ),
      ok: false,
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * Every label in the tenant for combobox pickers (series form, etc.).
 *
 * Walks `ListLabels` cursor pages so the client-side Combobox can search
 * beyond a single RPC page. The `/labels` list keeps {@link listLabels}
 * (one page) so list paging stays independent of picker loading.
 *
 * Sorted by name for readable search results. An incomplete walk (budget
 * exhausted or a repeated token) fails with an empty list rather than a
 * partial option set that would hide labels beyond the rows already read.
 */
export const listAllLabels = async (): Promise<ListLabelsResult> => {
  const { locale, tenantId } = await verifyAdminPageSession();

  return settleCachedRead(await listAllLabelsForTenant(tenantId, locale));
};

export const createLabel = async (
  input: {
    tenantId: string;
    name: string;
    eyeCatchImageContentType?: string;
    eyeCatchImageData?: Uint8Array;
  },
  locale: Locale
): Promise<CreateLabelResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.label.createLabel(
      {
        eyeCatchImageContentType: input.eyeCatchImageContentType,
        eyeCatchImageData: input.eyeCatchImageData,
        name: input.name,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    if (!response.label?.id?.trim()) {
      return {
        message: t("admin.labels.save_failed"),
        ok: false,
      };
    }

    return {
      label: mapLabel(response.label),
      ok: true,
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapErrorToMessage(
        error,
        t("admin.labels.save_failed"),
        locale
      ),
      ok: false,
    };
  }
};

export const updateLabel = async (
  input: {
    tenantId: string;
    id: string;
    name: string;
    clearEyeCatchImage?: boolean;
    eyeCatchImageContentType?: string;
    eyeCatchImageData?: Uint8Array;
  },
  locale: Locale
): Promise<UpdateLabelResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.label.updateLabel(
      {
        clearEyeCatchImage: input.clearEyeCatchImage,
        eyeCatchImageContentType: input.eyeCatchImageContentType,
        eyeCatchImageData: input.eyeCatchImageData,
        labelId: input.id,
        name: input.name,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    if (!response.label?.id?.trim()) {
      return {
        message: t("admin.labels.save_failed"),
        ok: false,
      };
    }

    return {
      label: mapLabel(response.label),
      ok: true,
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapErrorToMessage(
        error,
        t("admin.labels.save_failed"),
        locale
      ),
      ok: false,
    };
  }
};

/**
 * The eye-catch save of a server of the release before, which has no eye-catch
 * RPCs of a label's own: `UpdateLabel` writes the name it is sent, so it is
 * sent the name read just now, and only a rename saved between the read and
 * the write is lost.
 */
const saveLabelEyeCatchImageThroughUpdate = async (
  input: {
    tenantId: string;
    id: string;
    publicId: string;
    image: EyeCatchImageChange;
  },
  sessionId: string,
  locale: Locale
): Promise<UpdateLabelResult> => {
  const t = await getMessagesFor(locale);
  let currentName: string;

  try {
    const response = await apiClient.label.getLabel(
      { publicId: input.publicId, tenant: { tenantId: input.tenantId } },
      withSessionHeaders(sessionId)
    );

    currentName = response.label?.name ?? "";
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapErrorToMessage(
        error,
        t("admin.labels.save_failed"),
        locale
      ),
      ok: false,
    };
  }

  if (!currentName) {
    return { message: t("admin.labels.save_failed"), ok: false };
  }

  return updateLabel(
    {
      clearEyeCatchImage: input.image === null,
      eyeCatchImageContentType: input.image?.contentType,
      eyeCatchImageData: input.image?.data,
      id: input.id,
      name: currentName,
      tenantId: input.tenantId,
    },
    locale
  );
};

/**
 * Gives the label an eye-catch, all four ratios cut from the one image, or
 * takes its eye-catch away, and leaves its name as it is.
 */
export const saveLabelEyeCatchImage = async (
  input: {
    tenantId: string;
    id: string;
    /** Read by a server of the release before, which is sent the name. */
    publicId: string;
    image: EyeCatchImageChange;
  },
  locale: Locale
): Promise<UpdateLabelResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  const tenant = { tenantId: input.tenantId };

  try {
    const response = input.image
      ? await apiClient.label.uploadLabelEyeCatchImage(
          {
            imageContentType: input.image.contentType,
            imageData: input.image.data,
            labelId: input.id,
            tenant,
          },
          withSessionHeaders(sessionId)
        )
      : await apiClient.label.deleteLabelEyeCatchImage(
          { labelId: input.id, tenant },
          withSessionHeaders(sessionId)
        );

    if (!response.label?.id?.trim()) {
      return {
        message: t("admin.labels.save_failed"),
        ok: false,
      };
    }

    return {
      label: mapLabel(response.label),
      ok: true,
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);

    // The previous release's server has no such RPC, and an install may run
    // it beside this console while it upgrades.
    if (rpcErrorCode(error) === Code.Unimplemented) {
      return saveLabelEyeCatchImageThroughUpdate(input, sessionId, locale);
    }

    rethrowUnclassifiedRpcError(error);

    return {
      message: await mapErrorToMessage(
        error,
        t("admin.labels.save_failed"),
        locale
      ),
      ok: false,
    };
  }
};

const getLabelInputSchema = z.object({
  publicId: z.string().trim().min(1).max(255),
  tenantId: z.string().trim().min(1).max(255),
});

const readLabelForTenant = async (
  input: {
    tenantId: string;
    publicId: string;
  },
  locale: Locale
): Promise<CachedRead<GetLabelResult>> => {
  "use cache";
  const parsed = getLabelInputSchema.safeParse(input);

  if (!parsed.success) {
    // Same notFound as a missing / other-tenant label: the URL is not a
    // resource, and wording that said "malformed" would only help an
    // attacker probe which strings the server accepts.
    return { notFound: true, ok: false };
  }

  cacheTag(labelsCacheTag(parsed.data.tenantId));
  cacheTag(labelCacheTag(parsed.data.tenantId, parsed.data.publicId));

  const t = await getMessagesFor(locale);

  try {
    const response = await apiClient.label.getLabel(
      {
        publicId: parsed.data.publicId,
        tenant: { tenantId: parsed.data.tenantId },
      },
      withServiceHeaders()
    );

    if (!response.label?.publicId?.trim()) {
      dropFailedCacheEntry();

      return {
        message: t("admin.labels.list_failed"),
        ok: false,
      };
    }

    return {
      label: mapLabel(response.label),
      ok: true,
    };
  } catch (error) {
    if (isMissingResourceRpcError(error)) {
      return { notFound: true, ok: false };
    }

    // A `"use cache"` scope cannot rethrow: the fill would fail the whole
    // request. The entry is dropped instead, so the answer comes back as soon
    // as the API does, and an unexpected failure is thrown by the caller.
    dropFailedCacheEntry();

    return {
      message: await mapErrorToMessage(
        error,
        t("admin.labels.list_failed"),
        locale
      ),
      ok: false,
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * {@link getLabel} for the tenant and locale it is given.
 *
 * Exported for a Server Action, which cannot read the `[tenant_id]` segment
 * and is given the tenant by the client: it calls `verifyAdminSession` with
 * that tenant first, because the service credential this reads with answers
 * for any tenant.
 */
export const getLabelForTenant = async (
  input: {
    tenantId: string;
    publicId: string;
  },
  locale: Locale
): Promise<GetLabelResult> =>
  settleCachedRead(await readLabelForTenant(input, locale));

export const getLabel = async (input: {
  publicId: string;
}): Promise<GetLabelResult> => {
  const { locale, tenantId } = await verifyAdminPageSession();

  return getLabelForTenant({ ...input, tenantId }, locale);
};

export type LabelEyeCatchAspectResult =
  | { ok: true; label: LabelItem }
  /**
   * The API refused the image itself. It carries no message: the minimum to
   * name is the one of the ratio that was refused, and only the slot that
   * submitted knows which ratio that is and what size it asks for.
   */
  | { ok: false; imageRejected: true }
  | { ok: false; message: string };

/**
 * Replaces the image of one aspect ratio of the label eye-catch. The other
 * ratios keep the images they already hold, so the eye-catch has to exist
 * before one ratio can be swapped on its own.
 */
export const uploadLabelEyeCatchAspectImage = async (
  input: {
    tenantId: string;
    id: string;
    variantType: string;
    imageContentType?: string;
    imageData: Uint8Array;
    /** Where in the upload the cut is taken; omitted, the API centres it. */
    crop?: CropRect;
  },
  locale: Locale
): Promise<LabelEyeCatchAspectResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.label.uploadLabelEyeCatchAspectImage(
      {
        crop: input.crop,
        imageContentType: input.imageContentType,
        imageData: input.imageData,
        labelId: input.id,
        tenant: { tenantId: input.tenantId },
        variantType: input.variantType,
      },
      withSessionHeaders(sessionId)
    );

    if (!response.label?.id?.trim()) {
      return {
        message: t("admin.labels.save_failed"),
        ok: false,
      };
    }

    return { label: mapLabel(response.label), ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    if (mentionsAspectImageRejection(error)) {
      return { imageRejected: true, ok: false };
    }

    return {
      // A label with no eye-catch yet has no ratio to replace.
      message: await mapErrorToMessage(
        error,
        t("admin.labels.save_failed"),
        locale,
        t("admin.eye_catch.aspect.eye_catch_required")
      ),
      ok: false,
    };
  }
};

/**
 * What `DeleteLabel` refuses a label for, in the order the API checks them,
 * with the sentence each is worded in and the screen that holds it.
 */
const LABEL_DELETION_REFUSALS: readonly {
  message: AdminMessageKey;
  reason: RpcErrorReason;
  reference: LabelDeletionReference;
}[] = [
  {
    message: "admin.labels.delete.refused.has_series",
    reason: RPC_ERROR_REASON.labelHasSeries,
    reference: "series",
  },
  {
    message: "admin.labels.delete.refused.in_subscription_plan",
    reason: RPC_ERROR_REASON.labelInSubscriptionPlan,
    reference: "subscription_plans",
  },
  {
    message: "admin.labels.delete.refused.in_promotion_code",
    reason: RPC_ERROR_REASON.labelInPromotionCode,
    reference: "promotion_codes",
  },
];

/**
 * Deletes a label that nothing refers to. A refusal names what refers to it
 * from the ErrorInfo reason rather than the server's English message, and one
 * with no reason this console knows is still worded as a refusal rather than a
 * failure.
 */
export const deleteLabel = async (
  input: { tenantId: string; id: string },
  locale: Locale
): Promise<DeleteLabelResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    await apiClient.label.deleteLabel(
      { labelId: input.id, tenant: { tenantId: input.tenantId } },
      withSessionHeaders(sessionId)
    );

    return { ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    const refusal = LABEL_DELETION_REFUSALS.find(({ reason }) =>
      rpcErrorHasReason(error, reason)
    );

    if (refusal) {
      return {
        message: t(refusal.message),
        ok: false,
        reference: refusal.reference,
      };
    }

    return {
      message: rpcErrorMessage(error, t("admin.labels.delete.failed"), {
        locale,
        overrides: {
          "not-found": t("admin.labels.delete.not_found"),
          precondition: t("admin.labels.delete.refused.referenced"),
        },
      }),
      ok: false,
    };
  }
};
