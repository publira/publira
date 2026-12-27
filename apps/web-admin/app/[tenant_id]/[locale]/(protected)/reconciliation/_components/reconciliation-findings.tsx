import type { Locale } from "@publira/i18n";
import { StatusChip } from "@publira/ui-components/badge";
import * as EmptyState from "@publira/ui-components/empty-state";
import * as Identifier from "@publira/ui-components/identifier";
import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { formatDateTime, formatPlainDate, MISSING_VALUE } from "@publira/utils";
import Link from "next/link";
import { Suspense } from "react";

import * as GroupNav from "#components/group-nav";
import { Message } from "#components/message";
import * as PaginationFooter from "#components/pagination-controls";
import { redirectToLoginIfSessionRejected } from "#lib/auth-session";
import { DEFAULT_PAGE_SIZE } from "#lib/cursor-page";
import { getMessages } from "#lib/get-messages";
import { getMessagesFor } from "#lib/messages";
import {
  isReconciliationUnfinished,
  listPaymentReconciliationFindings,
} from "#lib/payment-reconciliation";
import type {
  PaymentReconciliationFindingItem,
  PaymentReconciliationItem,
} from "#lib/payment-reconciliation";
import { formatTenantAmount, readCurrency } from "#lib/price";

import type { ReconciliationSearchParams } from "../_lib/search-params";
import { reconciliationQuery } from "../_lib/search-params";
import {
  FindingKindLabel,
  ReconciliationFailure,
  ReconciliationSource,
  ReconciliationStatusChip,
} from "./reconciliation-labels";

interface ReconciliationFindingsProps {
  locale: Locale;
  providerNames: ReadonlyMap<string, string>;
  /**
   * The run as the list behind the drawer has it, or `undefined` when the
   * link named a run that is not on the list's page: its lines are still
   * listed, without the summary the list would have given.
   */
  run: PaymentReconciliationItem | undefined;
  searchParams: ReconciliationSearchParams;
  tenantId: string;
  timeZone: string;
}

const labelClassName = "text-sm text-muted-foreground";
const valueClassName = "min-w-0 text-sm tabular-nums";

/**
 * What one side of a line came to: the amount, and what of it was refunded,
 * or a dash where that side has nothing to say.
 */
const SideAmount = ({
  amount,
  currency,
  locale,
  refunded,
}: {
  amount: bigint;
  currency: string;
  locale: Locale;
  refunded: bigint;
}) => {
  const code = readCurrency(currency);

  if (!code) {
    return MISSING_VALUE;
  }

  const paid = formatTenantAmount(amount, { currency: code, locale });

  if (refunded <= 0) {
    return paid;
  }

  return (
    <Message
      message="admin.reconciliation.findings.amount_refunded"
      values={{
        amount: paid,
        refunded: formatTenantAmount(refunded, { currency: code, locale }),
      }}
    />
  );
};

/** Copies the provider's ID of a payment. */
const PaymentIdCopy = async ({ value }: { value: string }) => {
  const t = await getMessages();

  return (
    <Identifier.Copy
      aria-label={t("admin.reconciliation.findings.copy_payment_id")}
      value={value}
    />
  );
};

const FindingItem = ({
  finding,
  locale,
  timeZone,
}: {
  finding: PaymentReconciliationFindingItem;
  locale: Locale;
  timeZone: string;
}) => (
  <li className="grid gap-3 border-b border-border py-4 last:border-b-0">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="flex flex-wrap items-center gap-2 font-medium">
        <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
          <FindingKindLabel kind={finding.kind} />
        </Suspense>
        {finding.test ? (
          <StatusChip status="muted">
            <Suspense fallback={<SkeletonLine className="h-4 w-10" />}>
              <Message message="admin.reconciliation.findings.test" />
            </Suspense>
          </StatusChip>
        ) : null}
      </span>
      <span className="text-sm text-muted-foreground tabular-nums">
        {formatDateTime(finding.occurredAt, { locale, timeZone })}
      </span>
    </div>
    <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[10rem_minmax(0,1fr)]">
      <dt className={labelClassName}>
        <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
          <Message message="admin.reconciliation.findings.payment_id" />
        </Suspense>
      </dt>
      <dd className={valueClassName}>
        {finding.providerPaymentId ? (
          <Identifier.Root>
            <Identifier.Value>{finding.providerPaymentId}</Identifier.Value>
            <Suspense
              fallback={<SkeletonButton className="size-7" size="icon" />}
            >
              <PaymentIdCopy value={finding.providerPaymentId} />
            </Suspense>
          </Identifier.Root>
        ) : (
          MISSING_VALUE
        )}
      </dd>

      <dt className={labelClassName}>
        <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
          <Message message="admin.reconciliation.findings.purchase_amount" />
        </Suspense>
      </dt>
      <dd className={valueClassName}>
        <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
          <SideAmount
            amount={finding.purchaseAmount}
            currency={finding.purchaseCurrency}
            locale={locale}
            refunded={finding.purchaseRefundedAmount}
          />
        </Suspense>
      </dd>

      <dt className={labelClassName}>
        <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
          <Message message="admin.reconciliation.findings.record_amount" />
        </Suspense>
      </dt>
      <dd className={valueClassName}>
        <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
          <SideAmount
            amount={finding.recordAmount}
            currency={finding.recordCurrency}
            locale={locale}
            refunded={finding.recordRefundedAmount}
          />
        </Suspense>
      </dd>

      {finding.purchaseId ? (
        <>
          <dt className={labelClassName}>
            <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
              <Message message="admin.reconciliation.findings.purchase" />
            </Suspense>
          </dt>
          <dd className={valueClassName}>
            <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
              <Link
                className="font-medium underline-offset-4 hover:underline"
                href={`/purchases?purchase=${finding.purchaseId}`}
              >
                <Message message="admin.reconciliation.findings.open_purchase" />
              </Link>
            </Suspense>
          </dd>
        </>
      ) : null}
    </dl>
  </li>
);

/** The run as the list has it: where it read, which days, and how it ended. */
const RunSummary = ({
  locale,
  providerNames,
  run,
}: {
  locale: Locale;
  providerNames: ReadonlyMap<string, string>;
  run: PaymentReconciliationItem;
}) => (
  <div className="grid gap-2">
    <p className="flex flex-wrap items-center gap-2 text-sm">
      <span className="font-medium">
        <ReconciliationSource providerNames={providerNames} run={run} />
      </span>
      <span className="text-muted-foreground tabular-nums">
        <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
          <Message
            message="admin.reconciliation.period_range"
            values={{
              end: formatPlainDate(run.endDate, { locale }),
              start: formatPlainDate(run.startDate, { locale }),
            }}
          />
        </Suspense>
      </span>
      <ReconciliationStatusChip status={run.status} />
    </p>
    {run.status === "succeeded" ? (
      <p className="text-sm text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
          <Message
            message="admin.reconciliation.findings.summary"
            values={{
              findings: run.findingCount,
              matched: run.matchedCount,
              purchases: run.purchaseCount,
              records: run.recordCount,
            }}
          />
        </Suspense>
      </p>
    ) : null}
    {run.status === "failed" ? (
      <p className="text-sm text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
          <ReconciliationFailure run={run} />
        </Suspense>
      </p>
    ) : null}
  </div>
);

/**
 * The lines of the run the URL names, narrowed by kind and by mode. Each
 * filter is a link, so the choice is in the URL with the run, and changing
 * one starts its lines from the first page, as the API asks.
 */
export const ReconciliationFindings = async ({
  locale,
  providerNames,
  run,
  searchParams,
  tenantId,
  timeZone,
}: ReconciliationFindingsProps) => {
  const [t, result] = await Promise.all([
    getMessagesFor(locale),
    listPaymentReconciliationFindings(tenantId, locale, {
      kind: searchParams.kind,
      mode: searchParams.mode,
      reconciliationId: searchParams.run,
      token: searchParams.findingsToken,
    }),
  ]);

  await redirectToLoginIfSessionRejected(result);

  const filterHref = (
    filter: Pick<ReconciliationSearchParams, "kind" | "mode">
  ) =>
    reconciliationQuery({
      ...searchParams,
      ...filter,
      findingsToken: "",
    });

  const pageHref = (findingsToken: string) =>
    findingsToken
      ? reconciliationQuery({ ...searchParams, findingsToken })
      : undefined;

  const summary = run ? (
    <RunSummary locale={locale} providerNames={providerNames} run={run} />
  ) : null;

  if (!result.ok) {
    return (
      <div className="grid gap-5">
        {summary}
        <SectionError.Root>
          <SectionError.Heading>
            <SectionError.Title>
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="admin.reconciliation.findings.list_error" />
              </Suspense>
            </SectionError.Title>
            <SectionError.Description>
              {result.message}
            </SectionError.Description>
          </SectionError.Heading>
        </SectionError.Root>
      </div>
    );
  }

  const { kind, mode } = searchParams;

  return (
    <div className="grid gap-5">
      {summary}

      <div className="grid gap-3">
        <GroupNav.Root
          aria-label={t("admin.reconciliation.findings.kind_aria")}
        >
          <Suspense fallback={<SkeletonButton className="w-16" size="sm" />}>
            <GroupNav.Link
              current={kind === ""}
              href={filterHref({ kind: "", mode })}
            >
              <Message message="admin.reconciliation.findings.every_kind" />
            </GroupNav.Link>
          </Suspense>
          <Suspense fallback={<SkeletonButton className="w-30" size="sm" />}>
            <GroupNav.Link
              current={kind === "record_unmatched"}
              href={filterHref({ kind: "record_unmatched", mode })}
            >
              <Message message="admin.reconciliation.kind.record_unmatched" />
            </GroupNav.Link>
          </Suspense>
          <Suspense fallback={<SkeletonButton className="w-30" size="sm" />}>
            <GroupNav.Link
              current={kind === "purchase_unmatched"}
              href={filterHref({ kind: "purchase_unmatched", mode })}
            >
              <Message message="admin.reconciliation.kind.purchase_unmatched" />
            </GroupNav.Link>
          </Suspense>
          <Suspense fallback={<SkeletonButton className="w-30" size="sm" />}>
            <GroupNav.Link
              current={kind === "amount_mismatch"}
              href={filterHref({ kind: "amount_mismatch", mode })}
            >
              <Message message="admin.reconciliation.kind.amount_mismatch" />
            </GroupNav.Link>
          </Suspense>
          <Suspense fallback={<SkeletonButton className="w-30" size="sm" />}>
            <GroupNav.Link
              current={kind === "held_refund"}
              href={filterHref({ kind: "held_refund", mode })}
            >
              <Message message="admin.reconciliation.kind.held_refund" />
            </GroupNav.Link>
          </Suspense>
          <Suspense fallback={<SkeletonButton className="w-30" size="sm" />}>
            <GroupNav.Link
              current={kind === "held_dispute"}
              href={filterHref({ kind: "held_dispute", mode })}
            >
              <Message message="admin.reconciliation.kind.held_dispute" />
            </GroupNav.Link>
          </Suspense>
        </GroupNav.Root>
        <GroupNav.Root
          aria-label={t("admin.reconciliation.findings.mode_aria")}
        >
          <Suspense fallback={<SkeletonButton className="w-22" size="sm" />}>
            <GroupNav.Link
              current={mode === ""}
              href={filterHref({ kind, mode: "" })}
            >
              <Message message="admin.reconciliation.findings.every_mode" />
            </GroupNav.Link>
          </Suspense>
          <Suspense fallback={<SkeletonButton className="w-18" size="sm" />}>
            <GroupNav.Link
              current={mode === "live"}
              href={filterHref({ kind, mode: "live" })}
            >
              <Message message="admin.reconciliation.findings.live" />
            </GroupNav.Link>
          </Suspense>
          <Suspense fallback={<SkeletonButton className="w-18" size="sm" />}>
            <GroupNav.Link
              current={mode === "test"}
              href={filterHref({ kind, mode: "test" })}
            >
              <Message message="admin.reconciliation.findings.test" />
            </GroupNav.Link>
          </Suspense>
        </GroupNav.Root>
      </div>

      {result.findings.length === 0 ? (
        <EmptyState.Root>
          <EmptyState.Heading>
            <EmptyState.Title>
              <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
                {run && isReconciliationUnfinished(run) ? (
                  <Message message="admin.reconciliation.findings.unfinished" />
                ) : (
                  <Message message="admin.reconciliation.findings.empty" />
                )}
              </Suspense>
            </EmptyState.Title>
          </EmptyState.Heading>
        </EmptyState.Root>
      ) : (
        <ul className="grid">
          {result.findings.map((finding) => (
            <FindingItem
              finding={finding}
              key={finding.id}
              locale={locale}
              timeZone={timeZone}
            />
          ))}
        </ul>
      )}

      {result.previousToken || result.nextToken ? (
        <PaginationFooter.Root>
          <PaginationFooter.Description>
            {t("admin.reconciliation.findings.pagination_description", {
              count: DEFAULT_PAGE_SIZE,
            })}
          </PaginationFooter.Description>
          <PaginationFooter.Controls
            aria-label={t("admin.reconciliation.findings.pagination_aria")}
            nextHref={pageHref(result.nextToken)}
            previousHref={pageHref(result.previousToken)}
          />
        </PaginationFooter.Root>
      ) : null}
    </div>
  );
};
