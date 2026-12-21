import * as AuthScreen from "@publira/layouts/auth-screen";
import * as ActionForm from "@publira/ui-components/action-form";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import { cn } from "@publira/utils";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Suspense } from "react";

import { LocaleField } from "#components/locale-field";
import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";
import { TenantIdField } from "#components/tenant-id-field";
import type { UnsubscribedCategory } from "#lib/email-unsubscribe";
import { getMessages } from "#lib/get-messages";
import { getLocale } from "#lib/locale";
import { getTenantSiteCopy, getTenantSiteLabel } from "#lib/tenant";
import { getTenantId } from "#lib/tenant-id";

import { SignInPanel } from "../../../_components/sign-in-panel";
import { unsubscribeNotificationEmailAction } from "./_lib/actions";
import { parseUnsubscribeSearchParams } from "./_lib/search-params";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("storefront.unsubscribe.title") };
};

const UNSUBSCRIBE_LINK_CLASS_NAME = cn(
  "text-primary underline underline-offset-4"
);

/**
 * The shape every outcome takes: what the link did, and the one screen it
 * leaves the reader at. The sentence and the link are nodes rather than
 * catalog keys, so each branch below writes its own key where it is rendered.
 */
const UnsubscribeOutcome = ({
  children,
  link,
}: {
  children: ReactNode;
  link: ReactNode;
}) => (
  <>
    <AuthScreen.Body>
      <AuthScreen.Text>
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          {children}
        </Suspense>
      </AuthScreen.Text>
    </AuthScreen.Body>
    <AuthScreen.Footer>
      <p>{link}</p>
    </AuthScreen.Footer>
  </>
);

const NotificationSettingsLink = () => (
  <Suspense fallback={<SkeletonLine className="inline-block h-4 w-40" />}>
    <LocaleLink
      className={UNSUBSCRIBE_LINK_CLASS_NAME}
      href="/settings/notifications"
    >
      <Message message="storefront.unsubscribe.to_notification_settings" />
    </LocaleLink>
  </Suspense>
);

/** Which mail is now off, named by the category the API reported. */
const UnsubscribedMessage = ({
  category,
}: {
  category: UnsubscribedCategory | "";
}) => {
  switch (category) {
    case "announcements": {
      return (
        <Message message="storefront.unsubscribe.unsubscribed_announcements" />
      );
    }

    case "comments": {
      return <Message message="storefront.unsubscribe.unsubscribed_comments" />;
    }

    case "followed_creators": {
      return (
        <Message message="storefront.unsubscribe.unsubscribed_followed_creators" />
      );
    }

    case "followed_episodes": {
      return (
        <Message message="storefront.unsubscribe.unsubscribed_followed_episodes" />
      );
    }

    default: {
      return <Message message="storefront.unsubscribe.unsubscribed" />;
    }
  }
};

/**
 * Opening the link only offers to turn the mail off: the token is spent by
 * the form's Action, so nothing changes until the reader submits it.
 */
const UnsubscribePrompt = ({ token }: { token: string }) => (
  <AuthScreen.Body>
    <AuthScreen.Note>
      <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
        <Message message="storefront.unsubscribe.description" />
      </Suspense>
    </AuthScreen.Note>

    <ActionForm.Root
      action={unsubscribeNotificationEmailAction}
      className="grid gap-4"
    >
      <LocaleField />
      <TenantIdField />
      <input name="token" type="hidden" value={token} />

      <Suspense fallback={<SkeletonButton className="w-40" />}>
        <ActionForm.Submit className="justify-self-start">
          <Message message="storefront.unsubscribe.submit" />
        </ActionForm.Submit>
      </Suspense>
    </ActionForm.Root>
  </AuthScreen.Body>
);

const UnsubscribeFallback = () => (
  <>
    <AuthScreen.Body>
      <SkeletonLine className="h-4 w-full" />
      <SkeletonLine className="h-4 w-3/4" />
    </AuthScreen.Body>
    <AuthScreen.Footer>
      <SkeletonLine className="h-4 w-40" />
    </AuthScreen.Footer>
  </>
);

/** The tenant's own name and tagline, which only the site read can supply. */
const UnsubscribeHeader = async () => {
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
 *
 * A link that does not work, and a mail that is now off, both point at the
 * notification preferences, where every mail can still be turned off or back
 * on after signing in.
 */
const UnsubscribeContent = async ({
  searchParams,
}: {
  searchParams: PageProps<"/[tenant_id]/[locale]/settings/notifications/unsubscribe">["searchParams"];
}) => {
  const { category, status, token } = parseUnsubscribeSearchParams(
    await searchParams
  );

  if (status === "unsubscribed") {
    return (
      <UnsubscribeOutcome link={<NotificationSettingsLink />}>
        <UnsubscribedMessage category={category} />
      </UnsubscribeOutcome>
    );
  }

  if (status === "account_gone") {
    return (
      <UnsubscribeOutcome
        link={
          <Suspense
            fallback={<SkeletonLine className="inline-block h-4 w-32" />}
          >
            <LocaleLink className={UNSUBSCRIBE_LINK_CLASS_NAME} href="/">
              <Message message="storefront.unsubscribe.to_top" />
            </LocaleLink>
          </Suspense>
        }
      >
        <Message message="storefront.unsubscribe.account_gone" />
      </UnsubscribeOutcome>
    );
  }

  if (status === "invalid_link" || !token) {
    return (
      <UnsubscribeOutcome link={<NotificationSettingsLink />}>
        <Message message="storefront.unsubscribe.invalid_link" />
      </UnsubscribeOutcome>
    );
  }

  return <UnsubscribePrompt token={token} />;
};

const UnsubscribePage = ({
  searchParams,
}: PageProps<"/[tenant_id]/[locale]/settings/notifications/unsubscribe">) => (
  <AuthScreen.Root>
    <AuthScreen.Main>
      <AuthScreen.Header>
        <Suspense fallback={<Skeleton className="h-8 w-40" />}>
          <UnsubscribeHeader />
        </Suspense>
      </AuthScreen.Header>

      <Suspense fallback={<UnsubscribeFallback />}>
        <UnsubscribeContent searchParams={searchParams} />
      </Suspense>
    </AuthScreen.Main>

    <SignInPanel />
  </AuthScreen.Root>
);

export default UnsubscribePage;
