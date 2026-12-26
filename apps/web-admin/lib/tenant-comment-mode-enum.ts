import { CommentMode } from "@publira/api-client/admin/types";

import type { TenantCommentMode } from "./tenant-comment-settings-shared";

/**
 * The proto enum each mode a tenant states stands for. `series.ts` adds the
 * empty value of a series that follows its tenant.
 */
export const TENANT_COMMENT_MODE_ENUM: Record<TenantCommentMode, CommentMode> =
  {
    approval_required: CommentMode.APPROVAL_REQUIRED,
    disabled: CommentMode.DISABLED,
    immediate: CommentMode.IMMEDIATE,
  };
