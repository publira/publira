"use client";

import { getLocaleLabel, getLocales, parseLocale } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import * as ActionForm from "@publira/ui-components/action-form";
import { Checkbox } from "@publira/ui-components/checkbox";
import * as Field from "@publira/ui-components/field";
import { Select } from "@publira/ui-components/select";
import { useId, useState } from "react";

import { useClientMessages } from "#components/client-message";

/**
 * The default language and the languages the site offers, chosen together
 * because the default is always one of them: its box is ticked and cannot be
 * cleared, and choosing a new default ticks the new one's.
 *
 * Every offered language goes out as a `supported_locales` entry, the default
 * included. A disabled checkbox submits nothing, so the default's entry is a
 * hidden input beside its box.
 */
export const TenantLocalesFields = ({
  initialDefaultLocale,
  initialSupportedLocales,
}: {
  /** Absent when the settings read failed, which closes the form. */
  initialDefaultLocale?: Locale;
  initialSupportedLocales?: readonly Locale[];
}) => {
  const t = useClientMessages();
  const supportedDescriptionId = useId();
  const [defaultLocale, setDefaultLocale] = useState(initialDefaultLocale);

  const [offered, setOffered] = useState<ReadonlySet<Locale>>(
    () => new Set(initialSupportedLocales)
  );

  const chooseDefault = (value: string) => {
    const code = parseLocale(value);

    if (!code) {
      return;
    }

    setDefaultLocale(code);
    setOffered((current) => new Set(current).add(code));
  };

  const setOfferedLocale = (code: Locale, checked: boolean) => {
    setOffered((current) => {
      const next = new Set(current);

      if (checked) {
        next.add(code);
      } else {
        next.delete(code);
      }

      return next;
    });
  };

  return (
    <>
      <Field.Root>
        <Field.Label>{t("admin.settings.locales.default_label")}</Field.Label>
        <Field.Content>
          {/* Autonyms read the same in every console language. */}
          <Select
            items={getLocales().map((locale) => ({
              label: getLocaleLabel(locale),
              value: locale,
            }))}
            name="default_locale"
            onValueChange={chooseDefault}
            placeholder={t("admin.settings.locales.placeholder")}
            value={defaultLocale ?? null}
          />
          <ActionForm.FieldError name="default_locale" />
          <Field.Description>
            {t("admin.settings.locales.default_description")}
          </Field.Description>
        </Field.Content>
      </Field.Root>

      <fieldset aria-describedby={supportedDescriptionId} className="min-w-0">
        <legend className="mb-2 text-sm font-medium text-foreground">
          {t("admin.settings.locales.supported_label")}
        </legend>
        <ul className="grid gap-2">
          {getLocales().map((code) => {
            const isDefault = code === defaultLocale;

            return (
              <li key={code}>
                <Field.Root>
                  <div className="flex items-center gap-2">
                    <Checkbox
                      checked={isDefault || offered.has(code)}
                      disabled={isDefault}
                      name="supported_locales"
                      onCheckedChange={(checked) => {
                        setOfferedLocale(code, checked);
                      }}
                      value={code}
                    />
                    {isDefault ? (
                      <input
                        name="supported_locales"
                        type="hidden"
                        value={code}
                      />
                    ) : null}
                    <Field.Label>
                      <span lang={code}>{getLocaleLabel(code)}</span>
                    </Field.Label>
                  </div>
                </Field.Root>
              </li>
            );
          })}
        </ul>
        <ActionForm.FieldError className="mt-2" name="supported_locales" />
        <p
          className="mt-2 text-xs text-muted-foreground"
          id={supportedDescriptionId}
        >
          {t("admin.settings.locales.supported_description")}
        </p>
      </fieldset>
    </>
  );
};
