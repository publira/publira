import type { Locale } from "@publira/i18n";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { LinkButton } from "@publira/ui-components/button";
import * as ConfirmDialog from "@publira/ui-components/confirm-dialog";
import * as EmptyState from "@publira/ui-components/empty-state";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import {
  formatDateTime,
  formatPlainDate,
  formatPlainYearMonth,
} from "@publira/utils";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { Message } from "#components/message";
import { formatTenantAmount } from "#lib/price";
import type { RoyaltyTotals } from "#lib/royalties";
import type { RoyaltyCreatorSubtotal, RoyaltyLine } from "#lib/royalty-lines";
import { royaltyPreviewCsvPath } from "#lib/royalty-period";
import type { RoyaltyCloseState } from "#lib/royalty-period";

import { CloseStatementButton } from "./close-statement-button";
import { RoyaltyFigures } from "./royalty-figures";
import { RoyaltyLinesTable } from "./royalty-lines-table";
import { RoyaltySubtotals } from "./royalty-subtotals";

interface OpenMonthProps {
  /** Why the provisional CSV last asked for was not downloaded, if it was not. */
  children?: ReactNode;
  closeState: RoyaltyCloseState;
  /** What each Author would be paid, in the order of their first line. */
  creatorSubtotals: RoyaltyCreatorSubtotal[];
  /**
   * The currency every amount is in, the statement's or the preview's.
   * `null` when the API answered none, and each amount is then a dash.
   */
  currency: string | null;
  /** RFC 3339 instant the month stops counting sales at, exclusive. */
  endsAt: string;
  lines: RoyaltyLine[];
  locale: Locale;
  period: string;
  /** RFC 3339 instant the month starts counting sales at. */
  startsAt: string;
  tenantId: string;
  timeZone: string;
  totals: RoyaltyTotals;
  /** The rate closing the month now would withhold at, `null` for none. */
  withholdingRateBps: number | null;
}

/** What happens to the month next, and the close button when it is a person's. */
const CloseStatus = ({
  closeState,
  currency,
  locale,
  period,
  tenantId,
  totals,
}: Pick<
  OpenMonthProps,
  "closeState" | "currency" | "locale" | "period" | "tenantId" | "totals"
>) => {
  switch (closeState.kind) {
    case "automatic": {
      return (
        <p className="text-sm">
          <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
            <Message
              message="admin.royalties.open.auto_scheduled"
              values={{
                date: formatPlainDate(closeState.closeDate, { locale }),
              }}
            />
          </Suspense>
        </p>
      );
    }

    case "in-progress": {
      return (
        <p className="text-sm">
          <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
            <Message
              message="admin.royalties.open.in_progress"
              values={{ date: formatPlainDate(closeState.lastDay, { locale }) }}
            />
          </Suspense>
        </p>
      );
    }

    case "ready": {
      const periodLabel = formatPlainYearMonth(period, { locale });

      return (
        <div className="grid gap-3">
          <p className="text-sm">
            <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
              <Message message="admin.royalties.open.ready" />
            </Suspense>
          </p>
          <CloseStatementButton
            payout={totals.payout}
            period={period}
            tenantId={tenantId}
          >
            <ConfirmDialog.Title>
              <Suspense fallback={<SkeletonLine className="h-5 w-40" />}>
                <Message
                  message="admin.royalties.close.confirm_title"
                  values={{ period: periodLabel }}
                />
              </Suspense>
            </ConfirmDialog.Title>
            <ConfirmDialog.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                <Message
                  message="admin.royalties.close.confirm_description"
                  values={{
                    payout: formatTenantAmount(totals.payout, {
                      currency,
                      locale,
                    }),
                  }}
                />
              </Suspense>
            </ConfirmDialog.Description>
          </CloseStatementButton>
        </div>
      );
    }

    default: {
      return null;
    }
  }
};

/**
 * A month that is not closed, as closing it now would record it: the instants
 * it counts sales between, its totals, its lines grouped by author, and what
 * happens to it next. The instants are stated rather than derived from the
 * period: a month beside a closed one starts or ends where that statement
 * does, which is not its own midnight once the tenant's zone has changed.
 */
export const OpenMonth = ({
  children,
  closeState,
  creatorSubtotals,
  currency,
  endsAt,
  lines,
  locale,
  period,
  startsAt,
  tenantId,
  timeZone,
  totals,
  withholdingRateBps,
}: OpenMonthProps) => (
  <ConsoleSection.Stack>
    <ConsoleSection.Root>
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
              <Message
                message="admin.royalties.open.title"
                values={{ period: formatPlainYearMonth(period, { locale }) }}
              />
            </Suspense>
          </ConsoleSection.Title>
          <ConsoleSection.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-96" />}>
              <Message
                message="admin.royalties.open.period_note"
                values={{
                  end: formatDateTime(endsAt, { locale, timeZone }),
                  start: formatDateTime(startsAt, { locale, timeZone }),
                  time_zone: timeZone,
                }}
              />
            </Suspense>
          </ConsoleSection.Description>
        </ConsoleSection.Heading>
        <ConsoleSection.Actions>
          <p className="text-sm text-muted-foreground">
            <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
              <Message message="admin.royalties.export.provisional_note" />
            </Suspense>
          </p>
          <Suspense fallback={<SkeletonButton className="w-32" />}>
            <LinkButton href={royaltyPreviewCsvPath(period)} variant="outline">
              <Message message="admin.royalties.export.provisional_button" />
            </LinkButton>
          </Suspense>
        </ConsoleSection.Actions>
      </ConsoleSection.Header>
      {children}
      <RoyaltyFigures currency={currency} locale={locale} totals={totals} />
      <CloseStatus
        closeState={closeState}
        currency={currency}
        locale={locale}
        period={period}
        tenantId={tenantId}
        totals={totals}
      />
    </ConsoleSection.Root>

    <RoyaltySubtotals
      currency={currency}
      locale={locale}
      subtotals={creatorSubtotals}
      withholdingRateBps={withholdingRateBps}
    />

    <ConsoleSection.Root>
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-32" />}>
              <Message message="admin.royalties.lines.title" />
            </Suspense>
          </ConsoleSection.Title>
          <ConsoleSection.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-96" />}>
              <Message message="admin.royalties.lines.description" />
            </Suspense>
          </ConsoleSection.Description>
        </ConsoleSection.Heading>
      </ConsoleSection.Header>
      {lines.length === 0 ? (
        <EmptyState.Root>
          <EmptyState.Heading>
            <EmptyState.Title>
              <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
                <Message message="admin.royalties.lines.empty_title" />
              </Suspense>
            </EmptyState.Title>
            <EmptyState.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
                <Message message="admin.royalties.lines.empty_description" />
              </Suspense>
            </EmptyState.Description>
          </EmptyState.Heading>
        </EmptyState.Root>
      ) : (
        <RoyaltyLinesTable currency={currency} lines={lines} locale={locale} />
      )}
    </ConsoleSection.Root>
  </ConsoleSection.Stack>
);
