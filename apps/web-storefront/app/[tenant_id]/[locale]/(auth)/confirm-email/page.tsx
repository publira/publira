import * as AuthScreen from "@publira/layouts/auth-screen";
import * as ActionForm from "@publira/ui-components/action-form";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import { cn } from "@publira/utils";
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
import { confirmEmailAction } from "./_lib/actions";
import type { ConfirmEmailStatus } from "./_lib/search-params";
import { parseConfirmEmailSearchParams } from "./_lib/search-params";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("storefront.auth.confirm_email.title") };
};

const CONFIRM_EMAIL_LINK_CLASS_NAME = cn(
  "text-primary underline underline-offset-4"
);

/**
 * What the confirmation link turned out to be. The branch is a decision about
 * what happened; the copy for each outcome is written, key and all, in the two
 * components below.
 */
type ConfirmEmailOutcome = ConfirmEmailStatus | "invalid_link";

const ConfirmEmailSentence = ({
  outcome,
}: {
  outcome: ConfirmEmailOutcome;
}) => {
  switch (outcome) {
    case "changed": {
      return <Message message="storefront.auth.confirm_email.changed" />;
    }

    case "invalid_link": {
      return <Message message="storefront.auth.fields.invalid_token" />;
    }

    case "pending_current_email": {
      return (
        <Message message="storefront.auth.confirm_email.pending_current_email" />
      );
    }

    case "pending_new_email": {
      return (
        <Message message="storefront.auth.confirm_email.pending_new_email" />
      );
    }

    default: {
      return <Message message="storefront.auth.confirm_email.failed" />;
    }
  }
};

/**
 * Where the outcome leaves the reader: the address really changed, so their
 * own page is the useful next screen; anything else sends them back to the
 * settings screen the change was started from.
 */
const ConfirmEmailLink = ({ outcome }: { outcome: ConfirmEmailOutcome }) =>
  outcome === "changed" ? (
    <LocaleLink className={CONFIRM_EMAIL_LINK_CLASS_NAME} href="/my">
      <Message message="storefront.auth.confirm_email.to_my" />
    </LocaleLink>
  ) : (
    <LocaleLink className={CONFIRM_EMAIL_LINK_CLASS_NAME} href="/settings">
      <Message message="storefront.auth.confirm_email.to_settings" />
    </LocaleLink>
  );

const ConfirmationOutcome = ({ outcome }: { outcome: ConfirmEmailOutcome }) => (
  <>
    <AuthScreen.Body>
      <AuthScreen.Text>
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <ConfirmEmailSentence outcome={outcome} />
        </Suspense>
      </AuthScreen.Text>
    </AuthScreen.Body>
    <AuthScreen.Footer>
      <p>
        <Suspense fallback={<SkeletonLine className="inline-block h-4 w-40" />}>
          <ConfirmEmailLink outcome={outcome} />
        </Suspense>
      </p>
    </AuthScreen.Footer>
  </>
);

/**
 * Opening the link only offers the confirmation: the token is spent by the
 * form's Action, so the change waits for the reader to submit it.
 */
const ConfirmationPrompt = ({ token }: { token: string }) => (
  <AuthScreen.Body>
    <AuthScreen.Note>
      <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
        <Message message="storefront.auth.confirm_email.description" />
      </Suspense>
    </AuthScreen.Note>

    <ActionForm.Root action={confirmEmailAction} className="grid gap-4">
      <LocaleField />
      <TenantIdField />
      <input name="token" type="hidden" value={token} />

      <Suspense fallback={<SkeletonButton className="w-44" />}>
        <ActionForm.Submit className="justify-self-start">
          <Message message="storefront.auth.confirm_email.submit" />
        </ActionForm.Submit>
      </Suspense>
    </ActionForm.Root>
  </AuthScreen.Body>
);

const ConfirmationFallback = () => (
  <>
    <AuthScreen.Body>
      <SkeletonLine className="h-4 w-full" />
      <SkeletonLine className="h-4 w-3/4" />
    </AuthScreen.Body>
    <AuthScreen.Footer>
      <SkeletonLine className="h-4 w-28" />
    </AuthScreen.Footer>
  </>
);

/** The tenant's own name and tagline, which only the site read can supply. */
const ConfirmEmailHeader = async () => {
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

/**
 * The query decides between the outcome the Action reported, the
 * confirmation the link offers, and a link that carried no usable token.
 */
const ConfirmationContent = async ({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string | string[];
    token?: string | string[];
  }>;
}) => {
  const { status, token } = parseConfirmEmailSearchParams(await searchParams);

  if (status) {
    return <ConfirmationOutcome outcome={status} />;
  }

  if (!token) {
    return <ConfirmationOutcome outcome="invalid_link" />;
  }

  return <ConfirmationPrompt token={token} />;
};

const ConfirmEmailPage = ({
  searchParams,
}: {
  params: Promise<{ tenant_id: string }>;
  searchParams: Promise<{
    status?: string | string[];
    token?: string | string[];
  }>;
}) => (
  <AuthScreen.Root>
    <AuthScreen.Main>
      <AuthScreen.Header>
        <Suspense fallback={<Skeleton className="h-8 w-40" />}>
          <ConfirmEmailHeader />
        </Suspense>
      </AuthScreen.Header>

      <Suspense fallback={<ConfirmationFallback />}>
        <ConfirmationContent searchParams={searchParams} />
      </Suspense>
    </AuthScreen.Main>

    <SignInPanel />
  </AuthScreen.Root>
);

export default ConfirmEmailPage;
