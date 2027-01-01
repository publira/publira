"use server";

import type { Locale } from "@publira/i18n";
import { toSubmittedFieldErrors } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { getMessagesFor } from "#lib/messages";
import { refusedForm } from "#lib/refused-form";
import {
  tenantCrawlerSettingsCacheTag,
  updateTenantCrawlerSettings,
} from "#lib/tenant-crawler-settings";
import {
  MAX_CRAWLER_EXCLUDED_PATHS,
  MAX_CRAWLER_PATH_BYTES,
  parseCrawlerPaths,
} from "#lib/tenant-crawler-settings-shared";
import type { CrawlerPathsResult } from "#lib/tenant-crawler-settings-shared";

import type { TenantCrawlerSettingsActionState } from "../settings-types";

/**
 * The paths arrive as one `excluded_paths` field per input, blank ones
 * included, and are checked entry by entry with the rule the settings card
 * applies as each field is left — the server's own, so a list this accepts is
 * one the server accepts. The crawlers arrive as one `excluded_user_agents`
 * field per ticked box; whether each is a crawler the server offers is the
 * server's check.
 */
const tenantCrawlerSettingsSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  const refusalMessage = (
    refusal: Extract<CrawlerPathsResult, { ok: false }>
  ): string => {
    switch (refusal.reason) {
      case "too_many": {
        return t("admin.settings.crawlers.validation.too_many", {
          max: MAX_CRAWLER_EXCLUDED_PATHS,
        });
      }

      case "reserved": {
        return t("admin.settings.crawlers.validation.path_reserved", {
          path: refusal.path,
        });
      }

      case "too_long": {
        return t("admin.settings.crawlers.validation.path_too_long", {
          max: MAX_CRAWLER_PATH_BYTES,
          path: refusal.path,
        });
      }

      default: {
        return t("admin.settings.crawlers.validation.path_invalid", {
          path: refusal.path,
        });
      }
    }
  };

  return z.object({
    excludedPaths: z.array(z.string()).transform((values, context) => {
      const result = parseCrawlerPaths(values);

      if (result.ok) {
        return result.paths;
      }

      context.addIssue({
        code: "custom",
        message: refusalMessage(result),
      });

      return z.NEVER;
    }),
    excludedUserAgents: z.array(z.string()),
    revision: z.coerce
      .string()
      .trim()
      .regex(
        /^\d{1,19}$/u,
        t("admin.settings.policy.validation.revision_invalid")
      )
      .transform(BigInt),
  });
};

export const updateTenantCrawlerSettingsAction = async (
  _prevState: TenantCrawlerSettingsActionState,
  formData: FormData
): Promise<TenantCrawlerSettingsActionState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    tenantCrawlerSettingsSchema(locale),
  ]);

  const fields = {
    excludedPaths: { kind: "values", name: "excluded_paths" },
    excludedUserAgents: { kind: "values", name: "excluded_user_agents" },
    revision: { kind: "value", name: "revision" },
  } as const;

  const parsed = schema.safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, { hidden: ["revision"], locale });
  }

  const { excludedPaths, excludedUserAgents, revision } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateTenantCrawlerSettings(
      {
        excludedPaths,
        excludedUserAgents,
        tenantId,
        expectedRevision: revision,
      },
      locale
    )
  );

  if (!result.ok) {
    return {
      fieldErrors:
        result.fieldErrors &&
        toSubmittedFieldErrors(result.fieldErrors, fields),
      message: result.message,
      ok: false,
    };
  }

  // The settings screen reads the setting through a shared cache, so without
  // this every operator would keep seeing the previous exclusions. The
  // storefront's copy is dropped by the API as the update lands.
  updateTag(tenantCrawlerSettingsCacheTag(tenantId));

  return { message: t("admin.settings.crawlers.saved"), ok: true };
};
