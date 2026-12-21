import * as AuthScreen from "@publira/layouts/auth-screen";
import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import * as PasswordInput from "@publira/ui-components/password-input";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import { PASSWORD_MIN_LENGTH } from "@publira/utils/password";
import type { Metadata } from "next";
import { Suspense } from "react";

import { LocaleField } from "#components/locale-field";
import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";
import { TenantIdField } from "#components/tenant-id-field";
import { getMessages } from "#lib/get-messages";
import { getLocale } from "#lib/locale";
import { getTenantSiteCopy, getTenantSiteLabel } from "#lib/tenant";
import { getTenantId } from "#lib/tenant-id";

import { SignInPanel } from "../_components/sign-in-panel";
import { confirmPasswordAction } from "./_lib/actions";
import { parseConfirmPasswordSearchParams } from "./_lib/search-params";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("storefront.auth.confirm_password.title") };
};

/**
 * Cache Components streams the static shell first. An operable fallback
 * with `token=""` would submit an empty token, or flash the invalid-link
 * copy, before `searchParams` resolve.
 */
const ConfirmPasswordFormSkeleton = () => (
  <>
    <AuthScreen.Body>
      <div className="grid gap-2">
        <SkeletonLine className="h-4 w-32" />
        <Skeleton className="h-10 w-full" />
      </div>
      <div className="grid gap-2">
        <SkeletonLine className="h-4 w-44" />
        <Skeleton className="h-10 w-full" />
      </div>
      <Skeleton className="h-9 w-40" />
    </AuthScreen.Body>
    <AuthScreen.Footer>
      <SkeletonLine className="h-4 w-40" />
    </AuthScreen.Footer>
  </>
);

/** A link that carried no token, and the screen that can issue a fresh one. */
const ConfirmPasswordInvalidLink = () => (
  <>
    <AuthScreen.Body>
      <AuthScreen.Text>
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <Message message="storefront.auth.confirm_password.invalid" />
        </Suspense>
      </AuthScreen.Text>
    </AuthScreen.Body>
    <AuthScreen.Footer>
      <p>
        <Suspense fallback={<SkeletonLine className="inline-block h-4 w-40" />}>
          <LocaleLink
            className="text-primary underline underline-offset-4"
            href="/reset-password"
          >
            <Message message="storefront.auth.confirm_password.to_reset_password" />
          </LocaleLink>
        </Suspense>
      </p>
    </AuthScreen.Footer>
  </>
);

/**
 * Only the token comes from the query, so the form resolves no catalog of its
 * own: every string is a `<Message>` behind the boundary sized for it, and a
 * refused submission is reported by the form from what the Action returns.
 */
const ConfirmPasswordForm = ({ token }: { token: string }) => (
  <>
    <AuthScreen.Body>
      <ActionForm.Root action={confirmPasswordAction} className="grid gap-4">
        <LocaleField />
        <TenantIdField />
        <input name="token" type="hidden" value={token} />

        <Field.Root>
          <Field.Label required>
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="storefront.auth.confirm_password.password_label" />
            </Suspense>
          </Field.Label>
          <Field.Content>
            <PasswordInput.Root>
              <PasswordInput.Control
                autoComplete="new-password"
                name="newPassword"
                placeholder="••••••••"
                required
              />
              <Suspense fallback={null}>
                <PasswordInput.Toggle>
                  <Message message="storefront.common.show_password" />
                </PasswordInput.Toggle>
              </Suspense>
            </PasswordInput.Root>
            <Field.Description>
              <Suspense fallback={<SkeletonLine className="h-3 w-40" />}>
                <Message
                  message="storefront.auth.fields.password_requirement"
                  values={{ count: PASSWORD_MIN_LENGTH }}
                />
              </Suspense>
            </Field.Description>
          </Field.Content>
        </Field.Root>

        <Field.Root>
          <Field.Label required>
            <Suspense fallback={<SkeletonLine className="h-4 w-44" />}>
              <Message message="storefront.auth.confirm_password.password_confirm_label" />
            </Suspense>
          </Field.Label>
          <Field.Content>
            <PasswordInput.Root>
              <PasswordInput.Control
                autoComplete="new-password"
                name="confirmPassword"
                placeholder="••••••••"
                required
              />
              <Suspense fallback={null}>
                <PasswordInput.Toggle>
                  <Message message="storefront.common.show_password" />
                </PasswordInput.Toggle>
              </Suspense>
            </PasswordInput.Root>
          </Field.Content>
        </Field.Root>

        <Suspense fallback={<SkeletonButton className="w-48" />}>
          <ActionForm.Submit className="justify-self-start">
            <Message message="storefront.auth.confirm_password.submit" />
          </ActionForm.Submit>
        </Suspense>
      </ActionForm.Root>
    </AuthScreen.Body>

    <AuthScreen.Footer>
      <p>
        <Suspense fallback={<SkeletonLine className="inline-block h-4 w-32" />}>
          <LocaleLink
            className="text-primary underline underline-offset-4"
            href="/login"
          >
            <Message message="storefront.auth.fields.to_login" />
          </LocaleLink>
        </Suspense>
      </p>
    </AuthScreen.Footer>
  </>
);

const ConfirmPasswordFormContent = async ({
  searchParams,
}: {
  searchParams: PageProps<"/[tenant_id]/[locale]/confirm-password">["searchParams"];
}) => {
  const { token } = parseConfirmPasswordSearchParams(await searchParams);

  if (!token) {
    return <ConfirmPasswordInvalidLink />;
  }

  return <ConfirmPasswordForm token={token} />;
};

/** The tenant's own name and tagline, which only the site read can supply. */
const ConfirmPasswordHeader = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const [{ siteTagline }, siteLabel] = await Promise.all([
    getTenantSiteCopy(tenantId, locale),
    getTenantSiteLabel(tenantId, locale),
  ]);

  return (
    <>
      <AuthScreen.Title>{siteLabel}</AuthScreen.Title>
      {siteTagline ? (
        <AuthScreen.Tagline>{siteTagline}</AuthScreen.Tagline>
      ) : null}
    </>
  );
};

const ConfirmPasswordPage = ({
  searchParams,
}: PageProps<"/[tenant_id]/[locale]/confirm-password">) => (
  <AuthScreen.Root>
    <AuthScreen.Main>
      <AuthScreen.Header>
        <Suspense fallback={<Skeleton className="h-8 w-40" />}>
          <ConfirmPasswordHeader />
        </Suspense>
      </AuthScreen.Header>

      <Suspense fallback={<ConfirmPasswordFormSkeleton />}>
        <ConfirmPasswordFormContent searchParams={searchParams} />
      </Suspense>
    </AuthScreen.Main>

    <SignInPanel />
  </AuthScreen.Root>
);

export default ConfirmPasswordPage;
