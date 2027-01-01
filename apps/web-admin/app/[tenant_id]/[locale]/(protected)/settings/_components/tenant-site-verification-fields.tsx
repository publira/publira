"use client";

import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { FormMessage } from "@publira/ui-components/form-message";
import { Input } from "@publira/ui-components/input";
import { createContext, use, useMemo, useState } from "react";
import type { ReactNode } from "react";

import { ClientMessage } from "#components/client-message";
import type { TenantSiteVerification } from "#lib/tenant-site-verification";
import type {
  SiteVerificationCodeRefusal,
  SiteVerificationService,
} from "#lib/tenant-site-verification-shared";
import {
  parseSiteVerificationCode,
  SITE_VERIFICATION_META_NAMES,
} from "#lib/tenant-site-verification-shared";

import type { TenantSiteVerificationActionState } from "../settings-types";

type SettledState = NonNullable<TenantSiteVerificationActionState>;

interface CodeFieldContextValue {
  value: string;
  /** Why the value cannot be saved, once the operator has left the field. */
  refusal: SiteVerificationCodeRefusal | undefined;
  /** The name the code posts as, which the Action's refusal of it comes under. */
  name: string;
  service: SiteVerificationService;
  setValue: (value: string) => void;
  /** Called as the operator leaves the field. */
  leave: () => void;
}

const CodeFieldContext = createContext<CodeFieldContextValue | null>(null);

const useCodeField = (): CodeFieldContextValue => {
  const context = use(CodeFieldContext);

  if (!context) {
    throw new Error("A code field slot must sit inside <CodeField>.");
  }

  return context;
};

/**
 * One service's code. Leaving the field reads it: a pasted `<meta>` element
 * is replaced with its `content` value, which is what a save sends, and a
 * value that is neither is named before the round trip.
 */
const CodeField = ({
  children,
  initialValue,
  name,
  service,
}: {
  children: ReactNode;
  initialValue: string;
  name: string;
  service: SiteVerificationService;
}) => {
  const [value, setValue] = useState(initialValue);
  const [touched, setTouched] = useState(false);
  const state = ActionForm.useState<SettledState>();
  const refused = state?.ok === false && state.fieldErrors?.[name];

  const result = parseSiteVerificationCode(service, value);

  const refusal = touched && !result.ok ? result.reason : undefined;

  const context = useMemo(
    () => ({
      leave: () => {
        const left = parseSiteVerificationCode(service, value);

        if (left.ok) {
          setValue(left.code);
        }

        setTouched(true);
      },
      name,
      refusal,
      service,
      setValue,
      value,
    }),
    [name, refusal, service, value]
  );

  return (
    <CodeFieldContext value={context}>
      <Field.Root invalid={refusal !== undefined || Boolean(refused)}>
        {children}
      </Field.Root>
    </CodeFieldContext>
  );
};

const CodeInput = () => {
  const { leave, name, setValue, value } = useCodeField();

  return (
    <Input
      autoCapitalize="none"
      autoComplete="off"
      name={name}
      onBlur={leave}
      onChange={(event) => {
        setValue(event.target.value);
      }}
      spellCheck={false}
      value={value}
    />
  );
};

/**
 * The field's own reading of its value, or else what the server said about
 * it, so one message is never shown twice.
 */
const CodeError = () => {
  const { name, refusal, service } = useCodeField();

  if (refusal === undefined) {
    return <ActionForm.FieldError name={name} />;
  }

  return (
    <FormMessage variant="destructive">
      {refusal === "other_service" ? (
        <ClientMessage
          message="admin.settings.site_verification.validation.other_service"
          values={{ name: SITE_VERIFICATION_META_NAMES[service] }}
        />
      ) : (
        <ClientMessage message="admin.settings.site_verification.validation.invalid" />
      )}
    </FormMessage>
  );
};

interface TenantSiteVerificationFieldsProps {
  /** The saved codes, absent when they were not read. */
  initialSiteVerification?: TenantSiteVerification;
}

/** The Google and Bing codes. */
export const TenantSiteVerificationFields = ({
  initialSiteVerification,
}: TenantSiteVerificationFieldsProps) => {
  const saved = initialSiteVerification ?? { bing: "", google: "" };

  return (
    <>
      <CodeField
        initialValue={saved.google}
        name="google_site_verification"
        service="google"
      >
        <Field.Label>
          <ClientMessage message="admin.settings.site_verification.google_label" />
        </Field.Label>
        <Field.Content>
          <CodeInput />
          <CodeError />
          <Field.Description>
            <ClientMessage message="admin.settings.site_verification.google_description" />
          </Field.Description>
        </Field.Content>
      </CodeField>

      <CodeField
        initialValue={saved.bing}
        name="bing_site_verification"
        service="bing"
      >
        <Field.Label>
          <ClientMessage message="admin.settings.site_verification.bing_label" />
        </Field.Label>
        <Field.Content>
          <CodeInput />
          <CodeError />
          <Field.Description>
            <ClientMessage message="admin.settings.site_verification.bing_description" />
          </Field.Description>
        </Field.Content>
      </CodeField>
    </>
  );
};
