import * as ConsolePage from "@publira/layouts/admin/console-page";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { Skeleton, SkeletonLine } from "@publira/ui-components/skeleton";
import type { Metadata } from "next";
import { Suspense } from "react";

import { Message } from "#components/message";
import { getMessages } from "#lib/get-messages";
import { getPlatformPolicy } from "#lib/platform-policy";
import type { PlatformSecurityPolicy } from "#lib/platform-policy";

import { MIN_ANONYMOUS_READS } from "../_lib/form-schemas";
import { SecurityPolicyForm } from "./_components/security-policy-form";

const NO_REVISION = 0n;

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("platform.policy.security.page_title") };
};

const emptyValues: PlatformSecurityPolicy = {
  anonymousReadLimits: MIN_ANONYMOUS_READS,
  apiKeyRequest: { perDay: 1, perMinute: 1 },
  coinPayment: { perDay: 1, perMinute: 1 },
  commentWithdrawal: { perDay: 1, perMinute: 1 },
  contentViewPerClient: { perDay: 1, perMinute: 1 },
  dataExport: { perDay: 1, perHour: 1 },
  disposableEmailDomainsUrl: "",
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
  mfaRequiredForPlatformOperator: false,
  mfaRequiredForTenantAdmin: false,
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
  tenantCoinsAllowed: false,
  waitFreeTicketUse: { perDay: 1, perMinute: 1 },
};

const FormSkeleton = () => (
  <ConsoleSection.Root>
    <SkeletonLine className="h-6 w-32" />
    <Skeleton className="h-9 w-full" />
    <Skeleton className="h-9 w-full" />
  </ConsoleSection.Root>
);

const Content = async () => {
  const result = await getPlatformPolicy();

  return (
    <SecurityPolicyForm
      loadErrorMessage={result.ok ? undefined : result.message}
      revision={result.ok ? result.revision : NO_REVISION}
      values={result.ok ? result.values.security : emptyValues}
    />
  );
};

const SecurityPage = () => (
  <ConsolePage.Root>
    <ConsolePage.Header>
      <ConsolePage.Heading>
        <ConsolePage.Title>
          <Suspense fallback={<SkeletonLine className="h-8 w-24" />}>
            <Message message="platform.policy.security.heading" />
          </Suspense>
        </ConsolePage.Title>
        <ConsolePage.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="platform.policy.security.page_description" />
          </Suspense>
        </ConsolePage.Description>
      </ConsolePage.Heading>
    </ConsolePage.Header>
    <ConsolePage.Content>
      <Suspense fallback={<FormSkeleton />}>
        <Content />
      </Suspense>
    </ConsolePage.Content>
  </ConsolePage.Root>
);

export default SecurityPage;
