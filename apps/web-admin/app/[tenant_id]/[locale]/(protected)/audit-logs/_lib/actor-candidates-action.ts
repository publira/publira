"use server";

import type { Locale } from "@publira/i18n";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { z } from "zod";

import { listAuditActorCandidates } from "#lib/audit";
import { redirectToLoginIfSessionRejected } from "#lib/auth-session";
import { requiredTrimmedString } from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";

import type { SearchAuditActorsResult } from "./actor-candidates";

/** An email address is the longest thing an operator types to find an actor. */
const ACTOR_QUERY_MAX_LENGTH = 254;

/** How many members one search offers; a narrower query finds the rest. */
const ACTOR_SEARCH_LIMIT = 20;

const searchAuditActorsSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    query: z
      .string()
      .trim()
      .max(
        ACTOR_QUERY_MAX_LENGTH,
        t("admin.audit.filter.validation.actor_query_too_long", {
          count: String(ACTOR_QUERY_MAX_LENGTH),
        })
      ),
    tenantId: requiredTrimmedString(
      t("admin.audit.filter.validation.tenant_missing")
    ),
  });
};

/**
 * The tenant's members whose public ID, name, or email address contains
 * `query`, for the actor filter to offer as the operator types.
 */
export const searchAuditActorsAction = async (
  tenantId: string,
  query: string,
  locale: Locale
): Promise<SearchAuditActorsResult> => {
  // This Server Action only reads members; the same-origin check applies to
  // mutations.
  const schema = await searchAuditActorsSchema(locale);
  const parsed = schema.safeParse({ query, tenantId });

  if (!parsed.success) {
    return {
      actors: [],
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const result = await listAuditActorCandidates(parsed.data.tenantId, locale, {
    limit: ACTOR_SEARCH_LIMIT,
    query: parsed.data.query,
  });

  await redirectToLoginIfSessionRejected(result);

  if (!result.ok) {
    return { actors: [], message: result.message, ok: false };
  }

  return { actors: result.actors, ok: true };
};
