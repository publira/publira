import type { Locale } from "@publira/i18n";
import { toFormDataInput } from "@publira/utils/form-data";
import { z } from "zod";

import { passwordFormSchema, tenantIdFormSchema } from "#lib/auth-input";
import { localeFormSchema } from "#lib/locale-form";

const deleteAccountFormSchema = async (locale: Locale) => {
  const [password, tenantId] = await Promise.all([
    passwordFormSchema(locale),
    tenantIdFormSchema(locale),
  ]);

  return z.object({ locale: localeFormSchema, password, tenantId });
};

export const parseDeleteAccountForm = async (
  locale: Locale,
  formData: FormData
) => {
  const schema = await deleteAccountFormSchema(locale);

  return schema.safeParse(
    toFormDataInput(formData, {
      locale: "value",
      password: "value",
      tenantId: "value",
    })
  );
};
