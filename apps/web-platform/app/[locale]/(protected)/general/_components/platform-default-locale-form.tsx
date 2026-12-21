import { getLocaleLabel, getLocales } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { FormMessage } from "@publira/ui-components/form-message";
import { Select } from "@publira/ui-components/select";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { getLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";

import { updatePlatformDefaultLocaleAction } from "../_lib/actions";
import { DefaultLocaleSavedRefresh } from "./default-locale-saved-refresh";

export const PlatformDefaultLocaleForm = async ({
  initialDefaultLocale,
  loadErrorMessage,
}: {
  /** The saved value, absent when the settings read failed. */
  initialDefaultLocale?: Locale;
  loadErrorMessage?: string;
}) => {
  const locale = await getLocale();
  const t = await getMessagesFor(locale);
  const hasLoadError = Boolean(loadErrorMessage);

  const items = getLocales().map((value) => ({
    label: getLocaleLabel(value),
    value,
  }));

  return (
    <ConsoleSection.Root>
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Title>
            <Suspense fallback={<SkeletonLine className="h-6 w-40" />}>
              <Message message="platform.settings.default_locale_title" />
            </Suspense>
          </ConsoleSection.Title>
          <ConsoleSection.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
              <Message message="platform.settings.default_locale_description" />
            </Suspense>
          </ConsoleSection.Description>
        </ConsoleSection.Heading>
      </ConsoleSection.Header>
      <ActionForm.Root
        action={updatePlatformDefaultLocaleAction}
        className="grid gap-4 sm:max-w-lg"
      >
        <DefaultLocaleSavedRefresh />
        <Field.Root>
          <Field.Label>
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="platform.settings.default_locale_label" />
            </Suspense>
          </Field.Label>
          <Field.Content>
            <Suspense fallback={<Skeleton className="h-10 w-full" />}>
              {/* A save refreshes the default; keying on it remounts the
                  select instead of changing a mounted field's default. */}
              <Select
                defaultValue={initialDefaultLocale}
                disabled={hasLoadError}
                items={items}
                key={initialDefaultLocale}
                name="default_locale"
                placeholder={t("platform.settings.default_locale_placeholder")}
              />
            </Suspense>
            <Field.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
                <Message message="platform.settings.default_locale_help" />
              </Suspense>
            </Field.Description>
          </Field.Content>
        </Field.Root>

        {loadErrorMessage ? (
          <FormMessage variant="destructive">
            {loadErrorMessage}
            <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
              <Message message="platform.settings.default_locale_reload" />
            </Suspense>
          </FormMessage>
        ) : null}

        <div className="mt-2 flex justify-end gap-2">
          <Suspense fallback={<SkeletonButton className="w-24" />}>
            <ActionForm.Submit disabled={hasLoadError}>
              <Message message="platform.settings.default_locale_save" />
            </ActionForm.Submit>
          </Suspense>
        </div>
      </ActionForm.Root>
    </ConsoleSection.Root>
  );
};
