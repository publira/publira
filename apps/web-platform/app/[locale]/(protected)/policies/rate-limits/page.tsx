import * as ConsolePage from "@publira/layouts/admin/console-page";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import { LinkButton } from "@publira/ui-components/button";
import { FormMessage } from "@publira/ui-components/form-message";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import type { Metadata } from "next";
import { Fragment, Suspense } from "react";

import { ConsoleHelpLink } from "#components/console-help-link";
import { Message } from "#components/message";
import { PlatformOperatorFieldset } from "#components/platform-operator-fieldset";
import * as Reauthentication from "#components/reauthentication";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import { getMessages } from "#lib/get-messages";
import { getPlatformPolicy } from "#lib/platform-policy";
import type { PlatformRateLimits } from "#lib/platform-policy";

import { MIN_ANONYMOUS_READS } from "../_lib/form-schemas";
import {
  AnonymousReadLimits,
  ApiLimits,
  EmailLimits,
  PurchaseLimits,
  RATE_LIMIT_GROUP_IDS,
  ReaderActivityLimits,
  SignInLimits,
} from "./_components/rate-limit-sections";
import * as RateLimitsForm from "./_components/rate-limits-form";

const NO_REVISION = 0n;

const CONTENTS_LABEL_ID = "rate-limit-groups";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("platform.policy.rate_limits.page_title") };
};

const emptyValues: PlatformRateLimits = {
  anonymousReadLimits: MIN_ANONYMOUS_READS,
  apiKeyRequest: { perDay: 1, perMinute: 1 },
  coinPayment: { perDay: 1, perMinute: 1 },
  commentWithdrawal: { perDay: 1, perMinute: 1 },
  contentViewPerClient: { perDay: 1, perMinute: 1 },
  dataExport: { perDay: 1, perHour: 1 },
  follow: { perDay: 1, perMinute: 1 },
  iconChange: { perDay: 1, perMinute: 1 },
  identityLink: { perDay: 1, perMinute: 1 },
  inboundEmailRepliesPerMessage: { perDay: 1, perHour: 1 },
  inboundEmailRepliesPerTenant: { perDay: 1, perHour: 1 },
  legalPageAgreement: { perDay: 1, perMinute: 1 },
  loginAttemptsPerAccount: { perDay: 1, perMinute: 1 },
  loginAttemptsPerSource: { perDay: 1, perHour: 1 },
  mailRequestsPerAddress: { perDay: 1, perHour: 1 },
  mailRequestsPerSource: { perDay: 1, perHour: 1 },
  markAsRead: { perDay: 1, perMinute: 1 },
  passkey: { perDay: 1, perMinute: 1 },
  passwordVerification: { perDay: 1, perMinute: 1 },
  paymentWebhookPerClient: { perDay: 1, perMinute: 1 },
  profileUpdate: { perDay: 1, perMinute: 1 },
  promotionCodeAttempt: { perDay: 1, perMinute: 1 },
  purchaseCheckout: { perDay: 1, perMinute: 1 },
  pushDevice: { perDay: 1, perMinute: 1 },
  readingProgress: { perDay: 1, perMinute: 1 },
  seriesRemainderCheckout: { perDay: 1, perMinute: 1 },
  storePurchaseConfirmation: { perDay: 1, perMinute: 1 },
  subscriptionCheckout: { perDay: 1, perMinute: 1 },
  waitFreeTicketUse: { perDay: 1, perMinute: 1 },
};

const FormSkeleton = () => (
  <ConsoleSection.Root>
    <SkeletonLine className="h-6 w-32" />
    <Skeleton className="h-9 w-full" />
    <Skeleton className="h-9 w-full" />
  </ConsoleSection.Root>
);

/** Links to each group, for an operator who knows which one they are after. */
const GroupLinks = () => (
  <nav aria-labelledby={CONTENTS_LABEL_ID}>
    <span className="sr-only" id={CONTENTS_LABEL_ID}>
      <Suspense fallback={null}>
        <Message message="platform.policy.rate_limits.contents_label" />
      </Suspense>
    </span>
    <ul className="flex flex-wrap gap-2">
      <li>
        <Suspense fallback={<SkeletonButton className="w-30" size="sm" />}>
          <LinkButton
            href={`#${RATE_LIMIT_GROUP_IDS.signIn}`}
            size="sm"
            variant="outline"
          >
            <Message message="platform.policy.rate_limits.group.sign_in.title" />
          </LinkButton>
        </Suspense>
      </li>
      <li>
        <Suspense fallback={<SkeletonButton className="w-30" size="sm" />}>
          <LinkButton
            href={`#${RATE_LIMIT_GROUP_IDS.readerActivity}`}
            size="sm"
            variant="outline"
          >
            <Message message="platform.policy.rate_limits.group.reader_activity.title" />
          </LinkButton>
        </Suspense>
      </li>
      <li>
        <Suspense fallback={<SkeletonButton className="w-30" size="sm" />}>
          <LinkButton
            href={`#${RATE_LIMIT_GROUP_IDS.purchases}`}
            size="sm"
            variant="outline"
          >
            <Message message="platform.policy.rate_limits.group.purchases.title" />
          </LinkButton>
        </Suspense>
      </li>
      <li>
        <Suspense fallback={<SkeletonButton className="w-30" size="sm" />}>
          <LinkButton
            href={`#${RATE_LIMIT_GROUP_IDS.email}`}
            size="sm"
            variant="outline"
          >
            <Message message="platform.policy.rate_limits.group.email.title" />
          </LinkButton>
        </Suspense>
      </li>
      <li>
        <Suspense fallback={<SkeletonButton className="w-30" size="sm" />}>
          <LinkButton
            href={`#${RATE_LIMIT_GROUP_IDS.api}`}
            size="sm"
            variant="outline"
          >
            <Message message="platform.policy.rate_limits.group.api.title" />
          </LinkButton>
        </Suspense>
      </li>
      <li>
        <Suspense fallback={<SkeletonButton className="w-30" size="sm" />}>
          <LinkButton
            href={`#${RATE_LIMIT_GROUP_IDS.anonymousReads}`}
            size="sm"
            variant="outline"
          >
            <Message message="platform.policy.rate_limits.group.anonymous.title" />
          </LinkButton>
        </Suspense>
      </li>
    </ul>
  </nav>
);

const Content = async () => {
  const result = await getPlatformPolicy();
  const limits = result.ok ? result.values.security : emptyValues;
  const revision = result.ok ? result.revision : NO_REVISION;
  const disabled = !result.ok;

  return (
    <PlatformOperatorFieldset>
      <RateLimitsForm.Root>
        <Reauthentication.Request />
        <input name="revision" type="hidden" value={String(revision)} />
        <GroupLinks />
        {/* A save refreshes the policy; the new revision remounts the fields
            instead of changing a mounted field's default. */}
        <Fragment key={revision}>
          <SignInLimits disabled={disabled} limits={limits} />
          <ReaderActivityLimits disabled={disabled} limits={limits} />
          <PurchaseLimits disabled={disabled} limits={limits} />
          <EmailLimits disabled={disabled} limits={limits} />
          <ApiLimits disabled={disabled} limits={limits} />
          <AnonymousReadLimits disabled={disabled} limits={limits} />
        </Fragment>
        {result.ok ? null : (
          <FormMessage variant="destructive">{result.message}</FormMessage>
        )}
        <RateLimitsForm.SaveBar>
          <Suspense fallback={<SkeletonButton className="w-32" />}>
            <ActionForm.Submit disabled={disabled}>
              <Message message="platform.policy.rate_limits.save" />
            </ActionForm.Submit>
          </Suspense>
        </RateLimitsForm.SaveBar>
      </RateLimitsForm.Root>
    </PlatformOperatorFieldset>
  );
};

const RateLimitsPage = () => (
  <ConsolePage.Root>
    <ConsolePage.Header>
      <ConsolePage.Heading>
        <ConsolePage.TitleRow>
          <ConsolePage.Title>
            <Suspense fallback={<SkeletonLine className="h-8 w-32" />}>
              <Message message="platform.policy.rate_limits.heading" />
            </Suspense>
          </ConsolePage.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/operations/platform-policies#rate-limits">
              <Message message="platform.policy.rate_limits.heading" />
            </ConsoleHelpLink>
          </Suspense>
        </ConsolePage.TitleRow>
        <ConsolePage.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="platform.policy.rate_limits.page_description" />
          </Suspense>
        </ConsolePage.Description>
        <ConsolePage.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="platform.policy.rate_limits.windows_help" />
          </Suspense>
        </ConsolePage.Description>
      </ConsolePage.Heading>
    </ConsolePage.Header>
    <ConsolePage.Content>
      <SectionErrorBoundary
        title={
          <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
            <Message message="platform.settings.section_error" />
          </Suspense>
        }
      >
        <Suspense fallback={<FormSkeleton />}>
          <Content />
        </Suspense>
      </SectionErrorBoundary>
    </ConsolePage.Content>
  </ConsolePage.Root>
);

export default RateLimitsPage;
