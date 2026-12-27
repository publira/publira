"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { refresh, updateTag } from "next/cache";
import { z } from "zod";

import { platformAuditLogsCacheTag } from "#lib/audit-logs";
import { emailFormSchema } from "#lib/auth-input";
import { withPlatformSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { platformDashboardCacheTag } from "#lib/dashboard";
import {
  optionalTrimmedString,
  requiredRecordId,
  requiredTrimmedString,
} from "#lib/form-schemas";
import { getPlatformLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import {
  isReauthenticationRequired,
  withReauthentication,
} from "#lib/reauthentication";
import {
  addPlatformTenantMember,
  cancelPlatformTenantAdminInvitation,
  createPlatformTenantAdminInvitation,
  deletePlatformTenant,
  platformTenantsCacheTag,
  removePlatformTenantMember,
  resendPlatformTenantAdminInvitation,
  resumePlatformTenant,
  suspendPlatformTenant,
  updatePlatformTenant,
  updatePlatformTenantMemberRole,
} from "#lib/tenants";
import type { PlatformTenantStatusChangeResult } from "#lib/tenants";
import { platformEndUsersCacheTag } from "#lib/users";

/**
 * Every schema below takes the `locale` and reads the catalog itself, so no
 * accessor travels as an argument. The read is one cached module import, so
 * composing several of them costs a request nothing.
 */
const tenantIdFormSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return requiredRecordId(t("platform.common.validation.required"));
};

const tenantMemberRoleFormSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.enum(["tenant_admin", "tenant_auditor", "tenant_editor"], {
    error: t("platform.common.validation.required"),
  });
};

const tenantIdOnlySchema = async (locale: Locale) => {
  const tenantId = await tenantIdFormSchema(locale);

  return z.object({ tenantId });
};

const updateTenantNameFormSchema = async (locale: Locale) => {
  const [t, tenantId] = await Promise.all([
    getMessagesFor(locale),
    tenantIdFormSchema(locale),
  ]);

  return z.object({
    name: requiredTrimmedString(t("platform.tenants.validation.name_required")),
    tenantId,
  });
};

const updateTenantDomainFormSchema = async (locale: Locale) => {
  const [t, tenantId] = await Promise.all([
    getMessagesFor(locale),
    tenantIdFormSchema(locale),
  ]);

  return z.object({
    adminDomain: optionalTrimmedString(),
    domain: requiredTrimmedString(
      t("platform.tenants.validation.domain_required")
    ),
    imageDomain: optionalTrimmedString(),
    tenantId,
  });
};

/**
 * The name is checked for presence and nothing else: the server compares it
 * with the tenant's saved name exactly, so it is sent untrimmed.
 */
const deleteTenantFormSchema = async (locale: Locale) => {
  const [t, tenantId] = await Promise.all([
    getMessagesFor(locale),
    tenantIdFormSchema(locale),
  ]);

  const nameRequired = t("platform.tenants.validation.delete_name_required");

  return z.object({
    name: z.string({ error: nameRequired }).min(1, nameRequired),
    tenantId,
  });
};

const addTenantMemberFormSchema = async (locale: Locale) => {
  const [email, role, tenantId] = await Promise.all([
    emailFormSchema(locale),
    tenantMemberRoleFormSchema(locale),
    tenantIdFormSchema(locale),
  ]);

  return z.object({ email, role, tenantId });
};

const updateTenantMemberRoleFormSchema = async (locale: Locale) => {
  const [t, role, tenantId] = await Promise.all([
    getMessagesFor(locale),
    tenantMemberRoleFormSchema(locale),
    tenantIdFormSchema(locale),
  ]);

  return z.object({
    role,
    tenantId,
    userId: requiredRecordId(t("platform.common.validation.required")),
  });
};

const removeTenantMemberFormSchema = async (locale: Locale) => {
  const [t, tenantId] = await Promise.all([
    getMessagesFor(locale),
    tenantIdFormSchema(locale),
  ]);

  return z.object({
    tenantId,
    userId: requiredRecordId(t("platform.common.validation.required")),
  });
};

const createInvitationFormSchema = async (locale: Locale) => {
  const [email, tenantId] = await Promise.all([
    emailFormSchema(locale),
    tenantIdFormSchema(locale),
  ]);

  return z.object({ email, tenantId });
};

const invitationIdFormSchema = async (locale: Locale) => {
  const [t, tenantId] = await Promise.all([
    getMessagesFor(locale),
    tenantIdFormSchema(locale),
  ]);

  return z.object({
    invitationId: requiredRecordId(t("platform.common.validation.required")),
    tenantId,
  });
};

/**
 * Suspends or resumes the tenant the form names, through `change`. Success
 * returns no message: the page renders the tenant's new status, and the other
 * of the two controls in place of this one.
 */
const changeTenantStatus = async (
  formData: FormData,
  change: (
    tenantId: string,
    locale: Locale
  ) => Promise<PlatformTenantStatusChangeResult>
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();
  const schema = await tenantIdOnlySchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withPlatformSessionReauth(() =>
    change(parsed.data.tenantId, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(platformTenantsCacheTag);
  updateTag(platformDashboardCacheTag);
  updateTag(platformAuditLogsCacheTag);

  return { message: "", ok: true };
};

// Written `async` rather than as an arrow returning the promise: Next.js
// rejects an exported Server Action that is not an async function.
export const suspendTenantAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> =>
  await changeTenantStatus(formData, suspendPlatformTenant);

export const resumeTenantAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> =>
  await changeTenantStatus(formData, resumePlatformTenant);

export const deleteTenantAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    deleteTenantFormSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      name: { kind: "value", name: "tenant_name_confirmation" },
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withPlatformSessionReauth(() =>
    withReauthentication(locale, "platform_super_admin", () =>
      deletePlatformTenant(parsed.data.tenantId, parsed.data.name, locale)
    )
  );

  if (isReauthenticationRequired(result)) {
    return result;
  }

  updateTag(platformTenantsCacheTag);
  updateTag(platformDashboardCacheTag);
  updateTag(platformAuditLogsCacheTag);

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  return { message: t("platform.tenants.delete_requested"), ok: true };
};

export const updateTenantNameAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    updateTenantNameFormSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      name: { kind: "value", name: "tenant_name" },
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withPlatformSessionReauth(() =>
    withReauthentication(locale, "platform_operator", () =>
      updatePlatformTenant(
        parsed.data.tenantId,
        { name: parsed.data.name },
        locale
      )
    )
  );

  if (isReauthenticationRequired(result)) {
    return result;
  }

  updateTag(platformTenantsCacheTag);
  updateTag(platformEndUsersCacheTag);
  updateTag(platformDashboardCacheTag);
  updateTag(platformAuditLogsCacheTag);

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  return { message: t("platform.common.saved"), ok: true };
};

export const updateTenantDomainAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    updateTenantDomainFormSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      adminDomain: { kind: "value", name: "tenant_admin_domain" },
      domain: { kind: "value", name: "tenant_domain" },
      imageDomain: { kind: "value", name: "tenant_image_domain" },
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withPlatformSessionReauth(() =>
    withReauthentication(locale, "platform_operator", () =>
      updatePlatformTenant(
        parsed.data.tenantId,
        {
          adminDomain: parsed.data.adminDomain,
          domain: parsed.data.domain,
          imageDomain: parsed.data.imageDomain,
        },
        locale
      )
    )
  );

  if (isReauthenticationRequired(result)) {
    return result;
  }

  updateTag(platformTenantsCacheTag);
  updateTag(platformAuditLogsCacheTag);

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  return { message: t("platform.common.saved"), ok: true };
};

export const addTenantMemberAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    addTenantMemberFormSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      email: { kind: "value", name: "member_email" },
      role: { kind: "value", name: "member_role" },
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withPlatformSessionReauth(() =>
    withReauthentication(locale, "platform_operator", () =>
      addPlatformTenantMember({ ...parsed.data, locale })
    )
  );

  if (isReauthenticationRequired(result)) {
    return result;
  }

  refresh();
  updateTag(platformEndUsersCacheTag);
  updateTag(platformDashboardCacheTag);
  updateTag(platformAuditLogsCacheTag);

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  return {
    message: t("platform.tenants.add_member_success"),
    ok: true,
  };
};

export const updateTenantMemberRoleAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    updateTenantMemberRoleFormSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      role: { kind: "value", name: "member_role" },
      tenantId: { kind: "value", name: "tenant_id" },
      userId: { kind: "value", name: "member_user_id" },
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withPlatformSessionReauth(() =>
    withReauthentication(locale, "platform_operator", () =>
      updatePlatformTenantMemberRole(
        parsed.data.tenantId,
        parsed.data.userId,
        parsed.data.role,
        locale
      )
    )
  );

  if (isReauthenticationRequired(result)) {
    return result;
  }

  refresh();
  updateTag(platformAuditLogsCacheTag);

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  return {
    message: t("platform.tenants.role_updated"),
    ok: true,
  };
};

export const removeTenantMemberAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    removeTenantMemberFormSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      tenantId: { kind: "value", name: "tenant_id" },
      userId: { kind: "value", name: "member_user_id" },
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withPlatformSessionReauth(() =>
    removePlatformTenantMember(parsed.data.tenantId, parsed.data.userId, locale)
  );

  refresh();
  updateTag(platformEndUsersCacheTag);
  updateTag(platformDashboardCacheTag);
  updateTag(platformAuditLogsCacheTag);

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  return {
    message: t("platform.tenants.delete_member_success"),
    ok: true,
  };
};

export const createTenantAdminInvitationAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    createInvitationFormSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      email: { kind: "value", name: "invite_email" },
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withPlatformSessionReauth(() =>
    withReauthentication(locale, "platform_operator", () =>
      createPlatformTenantAdminInvitation(
        parsed.data.tenantId,
        parsed.data.email,
        locale
      )
    )
  );

  if (isReauthenticationRequired(result)) {
    return result;
  }

  refresh();
  updateTag(platformEndUsersCacheTag);
  updateTag(platformDashboardCacheTag);
  updateTag(platformAuditLogsCacheTag);

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  if (result.roleGrantedImmediately) {
    return {
      message: t("platform.tenants.existing_admin_added"),
      ok: true,
    };
  }

  return {
    message: t("platform.tenants.invite_sent"),
    ok: true,
  };
};

export const resendTenantAdminInvitationAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    invitationIdFormSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      invitationId: { kind: "value", name: "invitation_id" },
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withPlatformSessionReauth(() =>
    resendPlatformTenantAdminInvitation(
      parsed.data.tenantId,
      parsed.data.invitationId,
      locale
    )
  );

  // The invitations are read uncached, so there is no tag to clear. A refusal
  // re-renders the row too: an invitation accepted since the screen was opened
  // then shows as accepted, with nothing left to resend.
  refresh();
  updateTag(platformAuditLogsCacheTag);

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  return {
    message: t("platform.tenants.resend_invite_success"),
    ok: true,
  };
};

export const cancelTenantAdminInvitationAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    invitationIdFormSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      invitationId: { kind: "value", name: "invitation_id" },
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withPlatformSessionReauth(() =>
    cancelPlatformTenantAdminInvitation(
      parsed.data.tenantId,
      parsed.data.invitationId,
      locale
    )
  );

  refresh();
  updateTag(platformAuditLogsCacheTag);

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  return {
    message: t("platform.tenants.cancel_invite_success"),
    ok: true,
  };
};
