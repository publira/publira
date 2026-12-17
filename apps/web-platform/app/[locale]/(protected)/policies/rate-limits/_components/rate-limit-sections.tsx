import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { Message } from "#components/message";
import type { PlatformRateLimits } from "#lib/platform-policy";

import {
  MIN_ANONYMOUS_READS,
  rateLimitsFormFields,
} from "../../_lib/form-schemas";
import * as RateLimit from "./rate-limit";
import * as RateLimitCount from "./rate-limit-count";

/** The fragment each group is linked to from the top of the page. */
export const RATE_LIMIT_GROUP_IDS = {
  signIn: "sign-in",
  readerActivity: "reader-activity",
  purchases: "purchases",
  email: "email",
  api: "api",
  anonymousReads: "anonymous-reads",
} as const;

interface RateLimitSectionProps {
  disabled: boolean;
  limits: PlatformRateLimits;
}

const RateLimitSection = ({
  children,
  id,
}: {
  children: ReactNode;
  id: string;
}) => (
  // Clear of the console's sticky bar when a group's link scrolls to it.
  <div className="scroll-mt-20" id={id}>
    <ConsoleSection.Root>{children}</ConsoleSection.Root>
  </div>
);

/*
 * The groups of the **Rate limits** page, each for what an operator is
 * looking after when they come to change one of its limits. A limit added to
 * the policy is added to the group it serves, as a row like the others.
 */

export const SignInLimits = ({ disabled, limits }: RateLimitSectionProps) => (
  <RateLimitSection id={RATE_LIMIT_GROUP_IDS.signIn}>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-40" />}>
            <Message message="platform.policy.rate_limits.group.sign_in.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="platform.policy.rate_limits.group.sign_in.description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    <RateLimit.List>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.login_attempts_per_account" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.email_address" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.PerMinute
          defaultValue={limits.loginAttemptsPerAccount.perMinute}
          disabled={disabled}
          name={rateLimitsFormFields.loginAttemptsPerAccountPerMinute.name}
        />
        <RateLimitCount.PerDay
          defaultValue={limits.loginAttemptsPerAccount.perDay}
          disabled={disabled}
          name={rateLimitsFormFields.loginAttemptsPerAccountPerDay.name}
        />
      </RateLimit.Root>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.login_attempts_per_source" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.client" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.PerHour
          defaultValue={limits.loginAttemptsPerSource.perHour}
          disabled={disabled}
          name={rateLimitsFormFields.loginAttemptsPerSourcePerHour.name}
        />
        <RateLimitCount.PerDay
          defaultValue={limits.loginAttemptsPerSource.perDay}
          disabled={disabled}
          name={rateLimitsFormFields.loginAttemptsPerSourcePerDay.name}
        />
      </RateLimit.Root>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.password_verification" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.account" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.PerMinute
          defaultValue={limits.passwordVerification.perMinute}
          disabled={disabled}
          name={rateLimitsFormFields.passwordVerificationPerMinute.name}
        />
        <RateLimitCount.PerDay
          defaultValue={limits.passwordVerification.perDay}
          disabled={disabled}
          name={rateLimitsFormFields.passwordVerificationPerDay.name}
        />
      </RateLimit.Root>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.passkey" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.reader" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.PerMinute
          defaultValue={limits.passkey.perMinute}
          disabled={disabled}
          name={rateLimitsFormFields.passkeyPerMinute.name}
        />
        <RateLimitCount.PerDay
          defaultValue={limits.passkey.perDay}
          disabled={disabled}
          name={rateLimitsFormFields.passkeyPerDay.name}
        />
      </RateLimit.Root>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.identity_link" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.reader" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.PerMinute
          defaultValue={limits.identityLink.perMinute}
          disabled={disabled}
          name={rateLimitsFormFields.identityLinkPerMinute.name}
        />
        <RateLimitCount.PerDay
          defaultValue={limits.identityLink.perDay}
          disabled={disabled}
          name={rateLimitsFormFields.identityLinkPerDay.name}
        />
      </RateLimit.Root>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.data_export" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.reader" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.PerHour
          defaultValue={limits.dataExport.perHour}
          disabled={disabled}
          name={rateLimitsFormFields.dataExportPerHour.name}
        />
        <RateLimitCount.PerDay
          defaultValue={limits.dataExport.perDay}
          disabled={disabled}
          name={rateLimitsFormFields.dataExportPerDay.name}
        />
      </RateLimit.Root>
    </RateLimit.List>
  </RateLimitSection>
);

export const ReaderActivityLimits = ({
  disabled,
  limits,
}: RateLimitSectionProps) => (
  <RateLimitSection id={RATE_LIMIT_GROUP_IDS.readerActivity}>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-40" />}>
            <Message message="platform.policy.rate_limits.group.reader_activity.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="platform.policy.rate_limits.group.reader_activity.description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    <RateLimit.List>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.follow" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.reader" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.PerMinute
          defaultValue={limits.follow.perMinute}
          disabled={disabled}
          name={rateLimitsFormFields.followPerMinute.name}
        />
        <RateLimitCount.PerDay
          defaultValue={limits.follow.perDay}
          disabled={disabled}
          name={rateLimitsFormFields.followPerDay.name}
        />
      </RateLimit.Root>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.profile_update" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.reader" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.PerMinute
          defaultValue={limits.profileUpdate.perMinute}
          disabled={disabled}
          name={rateLimitsFormFields.profileUpdatePerMinute.name}
        />
        <RateLimitCount.PerDay
          defaultValue={limits.profileUpdate.perDay}
          disabled={disabled}
          name={rateLimitsFormFields.profileUpdatePerDay.name}
        />
      </RateLimit.Root>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.icon_change" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.reader" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.PerMinute
          defaultValue={limits.iconChange.perMinute}
          disabled={disabled}
          name={rateLimitsFormFields.iconChangePerMinute.name}
        />
        <RateLimitCount.PerDay
          defaultValue={limits.iconChange.perDay}
          disabled={disabled}
          name={rateLimitsFormFields.iconChangePerDay.name}
        />
      </RateLimit.Root>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.mark_as_read" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.reader" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.PerMinute
          defaultValue={limits.markAsRead.perMinute}
          disabled={disabled}
          name={rateLimitsFormFields.markAsReadPerMinute.name}
        />
        <RateLimitCount.PerDay
          defaultValue={limits.markAsRead.perDay}
          disabled={disabled}
          name={rateLimitsFormFields.markAsReadPerDay.name}
        />
      </RateLimit.Root>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.reading_progress" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.reader" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.PerMinute
          defaultValue={limits.readingProgress.perMinute}
          disabled={disabled}
          name={rateLimitsFormFields.readingProgressPerMinute.name}
        />
        <RateLimitCount.PerDay
          defaultValue={limits.readingProgress.perDay}
          disabled={disabled}
          name={rateLimitsFormFields.readingProgressPerDay.name}
        />
      </RateLimit.Root>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.comment_withdrawal" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.reader" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.PerMinute
          defaultValue={limits.commentWithdrawal.perMinute}
          disabled={disabled}
          name={rateLimitsFormFields.commentWithdrawalPerMinute.name}
        />
        <RateLimitCount.PerDay
          defaultValue={limits.commentWithdrawal.perDay}
          disabled={disabled}
          name={rateLimitsFormFields.commentWithdrawalPerDay.name}
        />
      </RateLimit.Root>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.legal_page_agreement" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.reader" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.PerMinute
          defaultValue={limits.legalPageAgreement.perMinute}
          disabled={disabled}
          name={rateLimitsFormFields.legalPageAgreementPerMinute.name}
        />
        <RateLimitCount.PerDay
          defaultValue={limits.legalPageAgreement.perDay}
          disabled={disabled}
          name={rateLimitsFormFields.legalPageAgreementPerDay.name}
        />
      </RateLimit.Root>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.push_device" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.reader" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.PerMinute
          defaultValue={limits.pushDevice.perMinute}
          disabled={disabled}
          name={rateLimitsFormFields.pushDevicePerMinute.name}
        />
        <RateLimitCount.PerDay
          defaultValue={limits.pushDevice.perDay}
          disabled={disabled}
          name={rateLimitsFormFields.pushDevicePerDay.name}
        />
      </RateLimit.Root>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.wait_free_ticket_use" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.reader" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.PerMinute
          defaultValue={limits.waitFreeTicketUse.perMinute}
          disabled={disabled}
          name={rateLimitsFormFields.waitFreeTicketUsePerMinute.name}
        />
        <RateLimitCount.PerDay
          defaultValue={limits.waitFreeTicketUse.perDay}
          disabled={disabled}
          name={rateLimitsFormFields.waitFreeTicketUsePerDay.name}
        />
      </RateLimit.Root>
    </RateLimit.List>
  </RateLimitSection>
);

export const PurchaseLimits = ({ disabled, limits }: RateLimitSectionProps) => (
  <RateLimitSection id={RATE_LIMIT_GROUP_IDS.purchases}>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-40" />}>
            <Message message="platform.policy.rate_limits.group.purchases.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="platform.policy.rate_limits.group.purchases.description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    <RateLimit.List>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.purchase_checkout" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.reader" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.PerMinute
          defaultValue={limits.purchaseCheckout.perMinute}
          disabled={disabled}
          name={rateLimitsFormFields.purchaseCheckoutPerMinute.name}
        />
        <RateLimitCount.PerDay
          defaultValue={limits.purchaseCheckout.perDay}
          disabled={disabled}
          name={rateLimitsFormFields.purchaseCheckoutPerDay.name}
        />
      </RateLimit.Root>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.series_remainder_checkout" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.reader" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.PerMinute
          defaultValue={limits.seriesRemainderCheckout.perMinute}
          disabled={disabled}
          name={rateLimitsFormFields.seriesRemainderCheckoutPerMinute.name}
        />
        <RateLimitCount.PerDay
          defaultValue={limits.seriesRemainderCheckout.perDay}
          disabled={disabled}
          name={rateLimitsFormFields.seriesRemainderCheckoutPerDay.name}
        />
      </RateLimit.Root>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.subscription_checkout" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.reader" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.PerMinute
          defaultValue={limits.subscriptionCheckout.perMinute}
          disabled={disabled}
          name={rateLimitsFormFields.subscriptionCheckoutPerMinute.name}
        />
        <RateLimitCount.PerDay
          defaultValue={limits.subscriptionCheckout.perDay}
          disabled={disabled}
          name={rateLimitsFormFields.subscriptionCheckoutPerDay.name}
        />
      </RateLimit.Root>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.coin_payment" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.reader" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.PerMinute
          defaultValue={limits.coinPayment.perMinute}
          disabled={disabled}
          name={rateLimitsFormFields.coinPaymentPerMinute.name}
        />
        <RateLimitCount.PerDay
          defaultValue={limits.coinPayment.perDay}
          disabled={disabled}
          name={rateLimitsFormFields.coinPaymentPerDay.name}
        />
      </RateLimit.Root>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.promotion_code_attempt" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.reader" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.PerMinute
          defaultValue={limits.promotionCodeAttempt.perMinute}
          disabled={disabled}
          name={rateLimitsFormFields.promotionCodeAttemptPerMinute.name}
        />
        <RateLimitCount.PerDay
          defaultValue={limits.promotionCodeAttempt.perDay}
          disabled={disabled}
          name={rateLimitsFormFields.promotionCodeAttemptPerDay.name}
        />
      </RateLimit.Root>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.store_purchase_confirmation" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.reader" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.PerMinute
          defaultValue={limits.storePurchaseConfirmation.perMinute}
          disabled={disabled}
          name={rateLimitsFormFields.storePurchaseConfirmationPerMinute.name}
        />
        <RateLimitCount.PerDay
          defaultValue={limits.storePurchaseConfirmation.perDay}
          disabled={disabled}
          name={rateLimitsFormFields.storePurchaseConfirmationPerDay.name}
        />
      </RateLimit.Root>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.payment_webhook_per_client" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.client_per_tenant" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.PerMinute
          defaultValue={limits.paymentWebhookPerClient.perMinute}
          disabled={disabled}
          name={rateLimitsFormFields.paymentWebhookPerClientPerMinute.name}
        />
        <RateLimitCount.PerDay
          defaultValue={limits.paymentWebhookPerClient.perDay}
          disabled={disabled}
          name={rateLimitsFormFields.paymentWebhookPerClientPerDay.name}
        />
      </RateLimit.Root>
    </RateLimit.List>
  </RateLimitSection>
);

export const EmailLimits = ({ disabled, limits }: RateLimitSectionProps) => (
  <RateLimitSection id={RATE_LIMIT_GROUP_IDS.email}>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-40" />}>
            <Message message="platform.policy.rate_limits.group.email.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="platform.policy.rate_limits.group.email.description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    <RateLimit.List>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.mail_requests_per_address" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.email_address" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.PerHour
          defaultValue={limits.mailRequestsPerAddress.perHour}
          disabled={disabled}
          name={rateLimitsFormFields.mailPerAddressPerHour.name}
        />
        <RateLimitCount.PerDay
          defaultValue={limits.mailRequestsPerAddress.perDay}
          disabled={disabled}
          name={rateLimitsFormFields.mailPerAddressPerDay.name}
        />
      </RateLimit.Root>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.mail_requests_per_source" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.client" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.PerHour
          defaultValue={limits.mailRequestsPerSource.perHour}
          disabled={disabled}
          name={rateLimitsFormFields.mailPerSourcePerHour.name}
        />
        <RateLimitCount.PerDay
          defaultValue={limits.mailRequestsPerSource.perDay}
          disabled={disabled}
          name={rateLimitsFormFields.mailPerSourcePerDay.name}
        />
      </RateLimit.Root>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.inbound_email_replies_per_message" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.contact_message" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.PerHour
          defaultValue={limits.inboundEmailRepliesPerMessage.perHour}
          disabled={disabled}
          name={rateLimitsFormFields.inboundEmailRepliesPerMessagePerHour.name}
        />
        <RateLimitCount.PerDay
          defaultValue={limits.inboundEmailRepliesPerMessage.perDay}
          disabled={disabled}
          name={rateLimitsFormFields.inboundEmailRepliesPerMessagePerDay.name}
        />
      </RateLimit.Root>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.inbound_email_replies_per_tenant" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.tenant" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.PerHour
          defaultValue={limits.inboundEmailRepliesPerTenant.perHour}
          disabled={disabled}
          name={rateLimitsFormFields.inboundEmailRepliesPerTenantPerHour.name}
        />
        <RateLimitCount.PerDay
          defaultValue={limits.inboundEmailRepliesPerTenant.perDay}
          disabled={disabled}
          name={rateLimitsFormFields.inboundEmailRepliesPerTenantPerDay.name}
        />
      </RateLimit.Root>
    </RateLimit.List>
  </RateLimitSection>
);

export const ApiLimits = ({ disabled, limits }: RateLimitSectionProps) => (
  <RateLimitSection id={RATE_LIMIT_GROUP_IDS.api}>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-40" />}>
            <Message message="platform.policy.rate_limits.group.api.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="platform.policy.rate_limits.group.api.description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    <RateLimit.List>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.api_key_request" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.api_key" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.PerMinute
          defaultValue={limits.apiKeyRequest.perMinute}
          disabled={disabled}
          name={rateLimitsFormFields.apiKeyRequestPerMinute.name}
        />
        <RateLimitCount.PerDay
          defaultValue={limits.apiKeyRequest.perDay}
          disabled={disabled}
          name={rateLimitsFormFields.apiKeyRequestPerDay.name}
        />
      </RateLimit.Root>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.content_view_per_client" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.client" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.PerMinute
          defaultValue={limits.contentViewPerClient.perMinute}
          disabled={disabled}
          name={rateLimitsFormFields.contentViewPerClientPerMinute.name}
        />
        <RateLimitCount.PerDay
          defaultValue={limits.contentViewPerClient.perDay}
          disabled={disabled}
          name={rateLimitsFormFields.contentViewPerClientPerDay.name}
        />
      </RateLimit.Root>
    </RateLimit.List>
  </RateLimitSection>
);

export const AnonymousReadLimits = ({
  disabled,
  limits,
}: RateLimitSectionProps) => (
  <RateLimitSection id={RATE_LIMIT_GROUP_IDS.anonymousReads}>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-40" />}>
            <Message message="platform.policy.rate_limits.group.anonymous.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="platform.policy.rate_limits.group.anonymous.description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    <RateLimit.List>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.anonymous_read_public_api" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.client" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.Per10Seconds
          defaultValue={limits.anonymousReadLimits.publicApi}
          disabled={disabled}
          min={MIN_ANONYMOUS_READS.publicApi}
          name={rateLimitsFormFields.anonymousReadPublicApi.name}
        />
      </RateLimit.Root>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.anonymous_read_search" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.client" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.Per10Seconds
          defaultValue={limits.anonymousReadLimits.search}
          disabled={disabled}
          min={MIN_ANONYMOUS_READS.search}
          name={rateLimitsFormFields.anonymousReadSearch.name}
        />
      </RateLimit.Root>
      <RateLimit.Root>
        <RateLimit.Heading>
          <RateLimit.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.policy.rate_limits.limit.anonymous_read_images" />
            </Suspense>
          </RateLimit.Title>
          <RateLimit.Scope>
            <Suspense fallback={<SkeletonLine className="h-3 w-28" />}>
              <Message message="platform.policy.rate_limits.scope.client" />
            </Suspense>
          </RateLimit.Scope>
        </RateLimit.Heading>
        <RateLimitCount.Per10Seconds
          defaultValue={limits.anonymousReadLimits.images}
          disabled={disabled}
          min={MIN_ANONYMOUS_READS.images}
          name={rateLimitsFormFields.anonymousReadImages.name}
        />
      </RateLimit.Root>
    </RateLimit.List>
  </RateLimitSection>
);
