"use client";

import { getLocaleLabel, getLocales, parseLocale } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import { Checkbox } from "@publira/ui-components/checkbox";
import * as Field from "@publira/ui-components/field";
import { Select } from "@publira/ui-components/select";
import { useId, useState } from "react";

import { useClientMessages } from "#components/client-message";

/**
 * The new tenant's default language and the languages its site offers, chosen
 * together because the default is always one of them: its box is ticked and
 * cannot be cleared. Only the boxes the operator ticked are kept in state, so a
 * default they change away from is not left offered.
 *
 * Every offered language goes out as a `tenant_supported_locales` entry, the
 * default included. A disabled checkbox submits nothing, so the default's
 * entry is a hidden input beside its box.
 */
export const TenantLocalesPicker = ({
  initialDefaultLocale,
}: {
  /** Absent when there is none to open on, which leaves the choice empty. */
  initialDefaultLocale?: Locale;
}) => {
  const t = useClientMessages();
  const supportedDescriptionId = useId();
  const [defaultLocale, setDefaultLocale] = useState(initialDefaultLocale);

  const [ticked, setTicked] = useState<ReadonlySet<Locale>>(() => new Set());

  const chooseDefault = (value: string) => {
    const code = parseLocale(value);

    if (code) {
      setDefaultLocale(code);
    }
  };

  const setTickedLocale = (code: Locale, checked: boolean) => {
    setTicked((current) => {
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
        <Field.Label required>
          {t("platform.tenants.default_locale")}
        </Field.Label>
        <Field.Content>
          <Select
            items={getLocales().map((value) => ({
              label: getLocaleLabel(value),
              value,
            }))}
            name="tenant_default_locale"
            onValueChange={chooseDefault}
            placeholder={t("platform.tenants.default_locale_placeholder")}
            value={defaultLocale ?? null}
          />
          <Field.Description>
            {t("platform.tenants.default_locale_help")}
          </Field.Description>
        </Field.Content>
      </Field.Root>

      <fieldset aria-describedby={supportedDescriptionId} className="min-w-0">
        <legend className="mb-2 text-sm font-medium text-foreground">
          {t("platform.tenants.supported_locales")}
        </legend>
        <ul className="grid gap-2">
          {getLocales().map((code) => {
            const isDefault = code === defaultLocale;

            return (
              <li key={code}>
                <Field.Root>
                  <div className="flex items-center gap-2">
                    <Checkbox
                      checked={isDefault || ticked.has(code)}
                      disabled={isDefault}
                      name="tenant_supported_locales"
                      onCheckedChange={(checked) => {
                        setTickedLocale(code, checked);
                      }}
                      value={code}
                    />
                    {isDefault ? (
                      <input
                        name="tenant_supported_locales"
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
        <p
          className="mt-2 text-xs text-muted-foreground"
          id={supportedDescriptionId}
        >
          {t("platform.tenants.supported_locales_help")}
        </p>
      </fieldset>
    </>
  );
};
