import * as ConsolePage from "@publira/layouts/admin/console-page";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import { LinkButton } from "@publira/ui-components/button";
import { FormMessage } from "@publira/ui-components/form-message";
import { Skeleton, SkeletonLine } from "@publira/ui-components/skeleton";
import type { Metadata } from "next";
import { Fragment, Suspense } from "react";

import { Message } from "#components/message";
import * as Reauthentication from "#components/reauthentication";
import { getMessages } from "#lib/get-messages";
import { getPlatformPolicy } from "#lib/platform-policy";
import type { PlatformRateLimits } from "#lib/platform-policy";

import { PolicyLimitField } from "../_components/policy-limit-field";
import { MIN_ANONYMOUS_READS } from "../_lib/form-schemas";
import * as RateLimit from "./_components/rate-limit";
import * as RateLimitsForm from "./_components/rate-limits-form";
import { RATE_LIMIT_GROUPS } from "./_lib/rate-limit-groups";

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
      {RATE_LIMIT_GROUPS.map((group) => (
        <li key={group.id}>
          <LinkButton href={`#${group.id}`} size="sm" variant="outline">
            <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
              <Message message={group.title} />
            </Suspense>
          </LinkButton>
        </li>
      ))}
    </ul>
  </nav>
);

const Content = async () => {
  const result = await getPlatformPolicy();
  const values = result.ok ? result.values.security : emptyValues;
  const revision = result.ok ? result.revision : NO_REVISION;
  const disabled = !result.ok;

  return (
    <RateLimitsForm.Root>
      <Reauthentication.Request />
      <input name="revision" type="hidden" value={String(revision)} />
      <GroupLinks />
      {/* A save refreshes the policy; the new revision remounts the fields
          instead of changing a mounted field's default. */}
      <Fragment key={revision}>
        {RATE_LIMIT_GROUPS.map((group) => (
          <div className="scroll-mt-20" id={group.id} key={group.id}>
            <ConsoleSection.Root>
              <ConsoleSection.Header>
                <ConsoleSection.Heading>
                  <ConsoleSection.Title>
                    <Suspense fallback={<SkeletonLine className="h-5 w-40" />}>
                      <Message message={group.title} />
                    </Suspense>
                  </ConsoleSection.Title>
                  <ConsoleSection.Description>
                    <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
                      <Message message={group.description} />
                    </Suspense>
                  </ConsoleSection.Description>
                </ConsoleSection.Heading>
              </ConsoleSection.Header>
              <RateLimit.List>
                {group.rows.map((row) => (
                  <RateLimit.Root key={row.title}>
                    <RateLimit.Heading>
                      <RateLimit.Title>
                        <Suspense
                          fallback={<SkeletonLine className="h-4 w-40" />}
                        >
                          <Message message={row.title} />
                        </Suspense>
                      </RateLimit.Title>
                      <RateLimit.Scope>
                        <Suspense
                          fallback={<SkeletonLine className="h-3 w-28" />}
                        >
                          <Message message={row.scope} />
                        </Suspense>
                      </RateLimit.Scope>
                    </RateLimit.Heading>
                    {row.inputs.map((input) => (
                      <PolicyLimitField
                        defaultValue={input.value(values)}
                        disabled={disabled}
                        key={input.name}
                        min={input.min}
                        name={input.name}
                      >
                        <Suspense
                          fallback={<SkeletonLine className="h-4 w-16" />}
                        >
                          <Message message={input.window} />
                        </Suspense>
                      </PolicyLimitField>
                    ))}
                  </RateLimit.Root>
                ))}
              </RateLimit.List>
            </ConsoleSection.Root>
          </div>
        ))}
      </Fragment>
      {result.ok ? null : (
        <FormMessage variant="destructive">{result.message}</FormMessage>
      )}
      <RateLimitsForm.SaveBar>
        <ActionForm.Submit disabled={disabled}>
          <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
            <Message message="platform.policy.rate_limits.save" />
          </Suspense>
        </ActionForm.Submit>
      </RateLimitsForm.SaveBar>
    </RateLimitsForm.Root>
  );
};

const RateLimitsPage = () => (
  <ConsolePage.Root>
    <ConsolePage.Header>
      <ConsolePage.Heading>
        <ConsolePage.Title>
          <Suspense fallback={<SkeletonLine className="h-8 w-32" />}>
            <Message message="platform.policy.rate_limits.heading" />
          </Suspense>
        </ConsolePage.Title>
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
      <Suspense fallback={<FormSkeleton />}>
        <Content />
      </Suspense>
    </ConsolePage.Content>
  </ConsolePage.Root>
);

export default RateLimitsPage;
