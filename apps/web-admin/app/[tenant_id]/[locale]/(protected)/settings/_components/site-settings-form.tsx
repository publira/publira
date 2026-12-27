import type { Locale } from "@publira/i18n";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Textarea } from "@publira/ui-components/textarea";
import { Suspense } from "react";

import { Message } from "#components/message";
import { StoredFields } from "#components/stored-fields";
import { TranslationTabs } from "#components/translation-tabs";
import { getMessages } from "#lib/get-messages";
import type {
  TenantSiteSettings,
  TenantSiteSettingsTabs,
} from "#lib/site-settings";
import { translationEditPath } from "#lib/translation-locales";

import { updateSiteSettingsAction } from "../_lib/site-settings-actions";
import * as SettingsCard from "./settings-card";

interface SiteSettingsFieldsProps {
  settings: TenantSiteSettings;
  tenantId: string;
  /** The language the copy is written in; absent, the default language. */
  translationLocale: Locale | undefined;
}

/** Awaits the catalog for its placeholders, which are attributes rather than nodes. */
export const SiteSettingsFields = async ({
  settings,
  tenantId,
  translationLocale,
}: SiteSettingsFieldsProps) => {
  const t = await getMessages();

  return (
    <SettingsCard.Form
      action={updateSiteSettingsAction}
      className="sm:max-w-none"
    >
      <input name="tenant_id" type="hidden" value={tenantId} />
      <input
        name="translation_locale"
        type="hidden"
        value={translationLocale ?? ""}
      />

      <SettingsCard.Fieldset>
        <StoredFields stored={settings}>
          <Field.Root>
            <Field.Label>
              <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                <Message message="admin.settings.site.copyright" />
              </Suspense>
            </Field.Label>
            <Field.Content>
              <Input
                defaultValue={settings.copyrightText}
                name="copyright_text"
                placeholder={t("admin.settings.site.copyright_placeholder")}
                type="text"
              />
              <ActionForm.FieldError name="copyright_text" />
              <Field.Description>
                <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                  <Message message="admin.settings.site.copyright_description" />
                </Suspense>
              </Field.Description>
            </Field.Content>
          </Field.Root>

          <Field.Root>
            <Field.Label>
              <Suspense fallback={<SkeletonLine className="h-4 w-28" />}>
                <Message message="admin.settings.site.tagline" />
              </Suspense>
            </Field.Label>
            <Field.Content>
              <Input
                defaultValue={settings.siteTagline}
                name="site_tagline"
                placeholder={t("admin.settings.site.tagline_placeholder")}
                type="text"
              />
              <ActionForm.FieldError name="site_tagline" />
              <Field.Description>
                <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                  <Message message="admin.settings.site.tagline_description" />
                </Suspense>
              </Field.Description>
            </Field.Content>
          </Field.Root>

          <Field.Root>
            <Field.Label>
              <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                <Message message="admin.settings.site.site_description" />
              </Suspense>
            </Field.Label>
            <Field.Content>
              <Textarea
                defaultValue={settings.siteDescription}
                name="site_description"
                placeholder={t(
                  "admin.settings.site.site_description_placeholder"
                )}
                rows={3}
              />
              <ActionForm.FieldError name="site_description" />
              <Field.Description>
                <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                  <Message message="admin.settings.site.site_description_description" />
                </Suspense>
              </Field.Description>
            </Field.Content>
          </Field.Root>
        </StoredFields>
      </SettingsCard.Fieldset>

      <SettingsCard.Notices />

      <SettingsCard.Actions>
        <Suspense fallback={<SkeletonButton className="w-36" />}>
          <SettingsCard.Submit>
            <SettingsCard.SubmitLabel>
              <Message message="admin.settings.site.submit" />
            </SettingsCard.SubmitLabel>
          </SettingsCard.Submit>
        </Suspense>
      </SettingsCard.Actions>
    </SettingsCard.Form>
  );
};

interface SiteSettingsFormProps {
  canEdit: boolean;
  tabs: TenantSiteSettingsTabs;
  tenantId: string;
}

/** The site's copy, with a tab per language the site offers. */
export const SiteSettingsForm = ({
  canEdit,
  tabs: { locales, settings, shownLocale, translatedLocales },
  tenantId,
}: SiteSettingsFormProps) => (
  <SettingsCard.Root canEdit={canEdit}>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-32" />}>
            <Message message="admin.settings.site.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="admin.settings.site.description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    {shownLocale ? (
      <TranslationTabs
        hrefFor={(code) => translationEditPath("/settings", code)}
        locales={locales}
        selectedLocale={shownLocale}
        translatedLocales={translatedLocales}
      />
    ) : null}
    <SiteSettingsFields
      // A form per language, so a line typed on one tab never carries over to
      // another.
      key={shownLocale ?? ""}
      settings={settings}
      tenantId={tenantId}
      translationLocale={shownLocale}
    />
  </SettingsCard.Root>
);
