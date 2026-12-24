import * as Identifier from "@publira/ui-components/identifier";
import { Skeleton, SkeletonLine } from "@publira/ui-components/skeleton";
import type { Metadata } from "next";
import { Suspense } from "react";

import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";
import { CONTACT_SENT_PATH } from "#lib/contact-paths";
import { getMessages } from "#lib/get-messages";
import { getLocale } from "#lib/locale";
import { pageOpenGraphMetadata } from "#lib/open-graph";
import { getPageAlternates } from "#lib/page-alternates";
import { getSiteOpenGraphCard } from "#lib/site-open-graph-card";
import { getTenantSiteLabel } from "#lib/tenant";
import { getTenantId } from "#lib/tenant-id";

import { parseContactSentSearchParams } from "./_lib/search-params";
import type { ContactSentPageSearchParams } from "./_lib/search-params";

export const generateMetadata = async (): Promise<Metadata> => {
  const [t, alternates, site] = await Promise.all([
    getMessages(),
    getPageAlternates(CONTACT_SENT_PATH),
    getSiteOpenGraphCard(),
  ]);

  const title = t("storefront.contact.sent_title");

  const description = t("storefront.contact.sent_description", {
    site: site.siteName,
  });

  return {
    ...pageOpenGraphMetadata({ alternates, description, site, title }),
    alternates,
    description,
    title,
  };
};

/**
 * The site's name sits inside the sentence, and the locales put it in different
 * places, so the whole line resolves at once.
 */
const ContactSentDescription = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);
  const siteLabel = await getTenantSiteLabel(tenantId, locale);

  return (
    <Message
      message="storefront.contact.sent_description"
      values={{ site: siteLabel }}
    />
  );
};

/**
 * The reference the reader quotes to say which message they mean, which a
 * server of a release before references gives none of.
 */
const ContactReference = async ({
  searchParams,
}: {
  searchParams: Promise<ContactSentPageSearchParams>;
}) => {
  const [t, { reference }] = await Promise.all([
    getMessages(),
    searchParams.then(parseContactSentSearchParams),
  ]);

  return reference ? (
    <section className="grid gap-1 border border-border bg-muted/40 px-4 py-3">
      <h2 className="text-sm font-medium">
        <Message message="storefront.contact.sent_reference_label" />
      </h2>
      <Identifier.Root>
        <Identifier.Value>{reference}</Identifier.Value>
        <Identifier.Copy
          aria-label={t("storefront.contact.sent_reference_copy")}
          value={reference}
        />
      </Identifier.Root>
      <p className="text-xs text-muted-foreground">
        <Message message="storefront.contact.sent_reference_help" />
      </p>
    </section>
  ) : null;
};

/** Where the contact form lands once the API has accepted the message. */
const ContactSentPage = ({
  searchParams,
}: {
  searchParams: Promise<ContactSentPageSearchParams>;
}) => (
  <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-6 py-10">
    <header className="space-y-2 border-b border-border/50 pb-6">
      <h1 className="text-2xl font-semibold">
        <Suspense fallback={<SkeletonLine className="h-7 w-48" />}>
          <Message message="storefront.contact.sent_heading" />
        </Suspense>
      </h1>
    </header>
    <p className="text-sm">
      <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
        <ContactSentDescription />
      </Suspense>
    </p>
    <Suspense fallback={<Skeleton className="h-24 w-full" />}>
      <ContactReference searchParams={searchParams} />
    </Suspense>
    <p className="text-sm">
      <Suspense fallback={<SkeletonLine className="inline-block h-4 w-32" />}>
        <LocaleLink
          className="text-primary underline underline-offset-4"
          href="/"
        >
          <Message message="storefront.contact.back_to_top" />
        </LocaleLink>
      </Suspense>
    </p>
  </div>
);

export default ContactSentPage;
