import { getLocaleLabel } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Textarea } from "@publira/ui-components/textarea";
import { Suspense } from "react";

import { InstantInput } from "#components/instant-input";
import { Message } from "#components/message";
import { TimeZoneUnavailableMessage } from "#components/time-zone-unavailable";
import {
  ANNOUNCEMENT_BODY_MAX_LENGTH,
  ANNOUNCEMENT_TITLE_MAX_LENGTH,
  translationFieldName,
} from "#lib/announcement-shared";
import type {
  AnnouncementItem,
  AnnouncementTranslation,
  CreateAnnouncementActionState,
} from "#lib/announcement-shared";
import { getMessages } from "#lib/get-messages";
import type { TenantLocales } from "#lib/tenant-locales";

import * as AnnouncementAudience from "./announcement-audience-fields";
import type {
  AudiencePlan,
  AudienceSeries,
} from "./announcement-audience-fields";
import * as AnnouncementPinned from "./announcement-pinned-controls";
import * as AnnouncementSchedule from "./announcement-schedule-controls";
import { AnnouncementTranslationTabs } from "./announcement-translation-tabs";

interface AnnouncementFormProps {
  action: (
    prevState: CreateAnnouncementActionState,
    formData: FormData
  ) => Promise<CreateAnnouncementActionState>;
  /** The scheduled announcement being edited; absent while one is created. */
  announcement?: AnnouncementItem;
  /** The plans a subscription condition can name. */
  plans: readonly AudiencePlan[];
  /** Why the plans could not be listed, shown beside the plan select. */
  plansErrorMessage?: string;
  /** The series a series condition can name. */
  series: readonly AudienceSeries[];
  /** Why the series could not be listed, shown beside the series combobox. */
  seriesErrorMessage?: string;
  tenantId: string;
  /**
   * The languages the site offers, one tab each, or `null` when they cannot be
   * read: the form then takes the announcement in the default language alone.
   */
  tenantLocales: TenantLocales | null;
  /**
   * The tenant's zone, which the delivery and banner times are written in;
   * `null` when it could not be read.
   */
  timeZone: string | null;
}

/** The fields' placeholders, which are attributes rather than nodes. */
interface AnnouncementTranslationPlaceholders {
  title: string;
  body: string;
}

/**
 * One language's title and body. The default language's are required, the
 * others optional, and `translation_locale` is posted empty for the default
 * one so the API resolves it to whatever the tenant's default is when the
 * announcement arrives.
 */
const AnnouncementTranslationFields = ({
  initial,
  locale,
  placeholders,
}: {
  /** What the announcement being edited says in this language. */
  initial?: Pick<AnnouncementTranslation, "body" | "title">;
  /** The language these fields are written in, absent for the default one. */
  locale?: Locale;
  placeholders: AnnouncementTranslationPlaceholders;
}) => {
  const required = locale === undefined;

  return (
    <>
      <input name="translation_locale" type="hidden" value={locale ?? ""} />

      <Field.Root>
        <Field.Label required={required}>
          <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
            <Message message="admin.announcements.form.title" />
          </Suspense>
        </Field.Label>
        <Field.Content>
          <Input
            defaultValue={initial?.title}
            maxLength={ANNOUNCEMENT_TITLE_MAX_LENGTH}
            name="title"
            placeholder={placeholders.title}
            required={required}
            type="text"
          />
          <ActionForm.FieldError name={translationFieldName("title", locale)} />
        </Field.Content>
      </Field.Root>

      <Field.Root>
        <Field.Label required={required}>
          <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
            <Message message="admin.announcements.form.body" />
          </Suspense>
        </Field.Label>
        <Field.Content>
          <Textarea
            defaultValue={initial?.body}
            maxLength={ANNOUNCEMENT_BODY_MAX_LENGTH}
            name="body"
            placeholder={placeholders.body}
            required={required}
            rows={5}
          />
          <ActionForm.FieldError name={translationFieldName("body", locale)} />
        </Field.Content>
      </Field.Root>
    </>
  );
};

/**
 * The title and body in every language the site offers, a tab each and the
 * default language's open first.
 */
const AnnouncementTranslations = ({
  announcement,
  placeholders,
  tabsLabel,
  tenantLocales,
}: {
  announcement?: AnnouncementItem;
  placeholders: AnnouncementTranslationPlaceholders;
  tabsLabel: string;
  tenantLocales: TenantLocales | null;
}) => {
  // Only a create gets here without the languages: a save would replace every
  // translation with this one, so the edit screen does not open the form.
  if (!tenantLocales) {
    return <AnnouncementTranslationFields placeholders={placeholders} />;
  }

  const { defaultLocale, supportedLocales } = tenantLocales;

  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
          <Message
            message="admin.announcements.form.translations_description"
            values={{ language: getLocaleLabel(defaultLocale) }}
          />
        </Suspense>
      </p>
      <AnnouncementTranslationTabs
        defaultLocale={defaultLocale}
        label={tabsLabel}
        panels={supportedLocales.map((code) => ({
          fields: (
            <AnnouncementTranslationFields
              initial={announcement?.translations.find(
                ({ locale }) => locale === code
              )}
              locale={code === defaultLocale ? undefined : code}
              placeholders={placeholders}
            />
          ),
          locale: code,
        }))}
      />
    </div>
  );
};

/**
 * Who the announcement is for: everyone, or the readers who meet every
 * condition, with how many that is.
 */
const AnnouncementAudienceSection = ({
  plans,
  plansErrorMessage,
  series,
  seriesErrorMessage,
  tenantId,
  tenantLocales,
}: Pick<
  AnnouncementFormProps,
  | "plans"
  | "plansErrorMessage"
  | "series"
  | "seriesErrorMessage"
  | "tenantId"
  | "tenantLocales"
>) => (
  <div className="grid gap-3">
    <Field.Root>
      <Field.Label>
        <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
          <Message message="admin.announcements.form.audience" />
        </Suspense>
      </Field.Label>
      <Field.Content>
        <AnnouncementAudience.Mode />
      </Field.Content>
    </Field.Root>
    <AnnouncementAudience.Conditions
      locales={
        tenantLocales
          ? [
              tenantLocales.defaultLocale,
              ...tenantLocales.supportedLocales.filter(
                (code) => code !== tenantLocales.defaultLocale
              ),
            ]
          : []
      }
      plans={plans}
      plansErrorMessage={plansErrorMessage}
      series={series}
      seriesErrorMessage={seriesErrorMessage}
      tenantId={tenantId}
    />
    <ActionForm.FieldError name="audience" />
  </div>
);

/**
 * Creates an announcement, or saves a scheduled one, through `action`. Awaits
 * the catalog for its placeholders, which are attributes rather than nodes. A
 * delivery, a schedule, and a save all redirect from the Action to the list.
 * The submit control is named after the delivery time on edit too: clearing
 * it delivers the announcement at once, which cannot be taken back.
 */
export const AnnouncementForm = async ({
  action,
  announcement,
  plans,
  plansErrorMessage,
  series,
  seriesErrorMessage,
  tenantId,
  tenantLocales,
  timeZone,
}: AnnouncementFormProps) => {
  const t = await getMessages();
  const initialDeliverAt = announcement?.deliverAt ?? "";

  return (
    <ActionForm.Root action={action} className="grid gap-5">
      <input name="tenant_id" type="hidden" value={tenantId} />
      {announcement ? (
        <input name="announcement_id" type="hidden" value={announcement.id} />
      ) : null}

      <AnnouncementSchedule.Root initialDeliverAt={initialDeliverAt}>
        <AnnouncementAudience.Root
          initialConditions={announcement?.audience ?? null}
        >
          <ActionForm.Fieldset className="grid gap-5">
            <AnnouncementTranslations
              announcement={announcement}
              placeholders={{
                body: t("admin.announcements.form.body_placeholder"),
                title: t("admin.announcements.form.title_placeholder"),
              }}
              tabsLabel={t("admin.translations.tabs_label")}
              tenantLocales={tenantLocales}
            />

            <Field.Root>
              <Field.Label>
                <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
                  <Message message="admin.announcements.form.link" />
                </Suspense>
              </Field.Label>
              <Field.Content>
                <Input
                  defaultValue={announcement?.linkUrl}
                  name="link_url"
                  placeholder={t("admin.announcements.form.link_placeholder")}
                  type="text"
                />
                <ActionForm.FieldError name="link_url" />
                <Field.Description>
                  <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                    <Message message="admin.announcements.form.link_description" />
                  </Suspense>
                </Field.Description>
              </Field.Content>
            </Field.Root>

            <AnnouncementAudienceSection
              plans={plans}
              plansErrorMessage={plansErrorMessage}
              series={series}
              seriesErrorMessage={seriesErrorMessage}
              tenantId={tenantId}
              tenantLocales={tenantLocales}
            />

            <AnnouncementAudience.WhileTargeted>
              <p className="text-sm text-muted-foreground">
                <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                  <Message message="admin.announcements.form.targeted_notice" />
                </Suspense>
              </p>
            </AnnouncementAudience.WhileTargeted>

            <Field.Root>
              <Field.Label>
                <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                  <Message message="admin.announcements.form.send_to_everyone" />
                </Suspense>
              </Field.Label>
              <Field.Content>
                <AnnouncementAudience.DeliveryCheckbox
                  defaultChecked={announcement?.delivery === "everyone"}
                />
                <Field.Description>
                  <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                    <Message message="admin.announcements.form.send_to_everyone_description" />
                  </Suspense>
                </Field.Description>
              </Field.Content>
            </Field.Root>

            <AnnouncementPinned.Root initialPinned={announcement?.pinned}>
              <Field.Root>
                <Field.Label>
                  <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
                    <Message message="admin.announcements.form.pinned" />
                  </Suspense>
                </Field.Label>
                <Field.Content>
                  <AnnouncementPinned.Checkbox />
                  <Field.Description>
                    <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                      <Message message="admin.announcements.form.pinned_description" />
                    </Suspense>
                  </Field.Description>
                </Field.Content>
              </Field.Root>

              <AnnouncementPinned.While>
                <Field.Root>
                  <Field.Label>
                    <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                      <Message message="admin.announcements.form.pinned_until" />
                    </Suspense>
                  </Field.Label>
                  <Field.Content>
                    <InstantInput
                      initialValue={announcement?.pinnedUntil}
                      name="pinned_until"
                      step={60}
                      timeZone={timeZone}
                    />
                    <ActionForm.FieldError name="pinned_until" />
                    {timeZone ? (
                      <Field.Description>
                        <Suspense
                          fallback={<SkeletonLine className="h-4 w-3/4" />}
                        >
                          <Message
                            message="admin.announcements.form.pinned_until_description"
                            values={{ time_zone: timeZone }}
                          />
                        </Suspense>
                      </Field.Description>
                    ) : (
                      <TimeZoneUnavailableMessage />
                    )}
                  </Field.Content>
                </Field.Root>
              </AnnouncementPinned.While>
            </AnnouncementPinned.Root>

            <Field.Root>
              <Field.Label>
                <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
                  <Message message="admin.announcements.form.deliver_at" />
                </Suspense>
              </Field.Label>
              <Field.Content>
                <AnnouncementSchedule.Input
                  initialDeliverAt={initialDeliverAt}
                  timeZone={timeZone}
                />
                {timeZone ? (
                  <Field.Description>
                    <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                      <Message
                        message="admin.announcements.form.deliver_at_description"
                        values={{ time_zone: timeZone }}
                      />
                    </Suspense>
                  </Field.Description>
                ) : (
                  <TimeZoneUnavailableMessage />
                )}
                <ActionForm.FieldError name="deliver_at" />
              </Field.Content>
            </Field.Root>
          </ActionForm.Fieldset>
        </AnnouncementAudience.Root>

        <div className="flex justify-end">
          <Suspense fallback={<SkeletonButton className="w-48" />}>
            <ActionForm.Submit>
              <ActionForm.Idle>
                <AnnouncementSchedule.WhileImmediate>
                  <Message message="admin.announcements.form.submit" />
                </AnnouncementSchedule.WhileImmediate>
                <AnnouncementSchedule.WhileScheduled>
                  {announcement ? (
                    <Message message="admin.announcements.form.save" />
                  ) : (
                    <Message message="admin.announcements.form.submit_schedule" />
                  )}
                </AnnouncementSchedule.WhileScheduled>
              </ActionForm.Idle>
              <ActionForm.Pending>
                <AnnouncementSchedule.WhileImmediate>
                  <Message message="admin.announcements.form.submitting" />
                </AnnouncementSchedule.WhileImmediate>
                <AnnouncementSchedule.WhileScheduled>
                  {announcement ? (
                    <Message message="admin.announcements.form.saving" />
                  ) : (
                    <Message message="admin.announcements.form.submitting" />
                  )}
                </AnnouncementSchedule.WhileScheduled>
              </ActionForm.Pending>
            </ActionForm.Submit>
          </Suspense>
        </div>
      </AnnouncementSchedule.Root>
    </ActionForm.Root>
  );
};
