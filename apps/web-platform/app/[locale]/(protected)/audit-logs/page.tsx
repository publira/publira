import { smtpTestFailureMessage } from "@publira/api-client/error-messages";
import type { Locale } from "@publira/i18n";
import { CloseIcon } from "@publira/icons";
import * as ConsolePage from "@publira/layouts/admin/console-page";
import { Badge } from "@publira/ui-components/badge";
import { Button, LinkButton } from "@publira/ui-components/button";
import { FormMessage } from "@publira/ui-components/form-message";
import { Input } from "@publira/ui-components/input";
import * as SectionError from "@publira/ui-components/section-error";
import { Select } from "@publira/ui-components/select";
import { Skeleton, SkeletonLine } from "@publira/ui-components/skeleton";
import * as Table from "@publira/ui-components/table";
import { formatDateTime } from "@publira/utils";
import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { Suspense } from "react";

import { Message } from "#components/message";
import { PaginationControls } from "#components/pagination-controls";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import {
  getActorRoleLabel,
  getAuditActionOptions,
} from "#lib/audit-log-labels";
import {
  buildAuditLogCsvPath,
  buildAuditLogsPath,
  listPlatformAuditLogs,
} from "#lib/audit-logs";
import type {
  AuditLogsPathInput,
  ListPlatformAuditLogsInput,
  ListPlatformAuditLogsResult,
  PlatformAuditLogSummary,
} from "#lib/audit-logs";
import { redirectToLoginIfSessionRejected } from "#lib/auth-session";
import {
  EXPORT_TOO_LARGE_PARAM,
  parseExportTooLarge,
} from "#lib/export-too-large";
import { getMessages } from "#lib/get-messages";
import { DEFAULT_LIST_PAGE_SIZE } from "#lib/list-pagination";
import { getLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import { listAllPlatformOperators } from "#lib/operators";
import { getPlatformDisplayTimeZone } from "#lib/platform-settings";
import { searchTestFailureMessage } from "#lib/search-settings";
import { storageTestFailureMessage } from "#lib/storage-settings";
import { getPlatformTenant } from "#lib/tenants";

import { ActorFilterSelect } from "./_components/actor-filter-select";
import { AuditActionName } from "./_components/audit-action-name";
import { AuditLogTarget } from "./_components/audit-log-target";
import {
  resolveAuditLogExportPeriod,
  resolveAuditLogListPeriod,
} from "./_lib/period";
import {
  parseAuditLogFilters,
  toAllowedActionValues,
} from "./_lib/search-params";
import { resolveAuditLogTenantFilter } from "./_lib/tenant-filter";
import type { AuditLogTenantFilter } from "./_lib/tenant-filter";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("platform.audit.title") };
};

type AuditLogsPageProps = PageProps<"/[locale]/audit-logs">;

const pageSize = DEFAULT_LIST_PAGE_SIZE;

const AuditLogsSkeleton = () => (
  <div className="grid gap-4">
    <div className="flex gap-3">
      <Skeleton className="h-10 w-48" />
      <Skeleton className="h-10 w-56" />
      <Skeleton className="h-10 w-24" />
    </div>
    <Table.Skeleton rows={4} />
  </div>
);

const AuditLogsFiltersSkeleton = () => (
  <div className="flex gap-3">
    <SkeletonLine className="h-10 w-48" />
    <SkeletonLine className="h-10 w-56" />
    <SkeletonLine className="h-10 w-24" />
  </div>
);

const getOutcomeTone = (
  outcome: string
): "destructive" | "info" | "muted" | "success" | "warning" => {
  switch (outcome) {
    case "success": {
      return "success";
    }

    case "failure":
    case "failed": {
      return "destructive";
    }

    case "pending": {
      return "warning";
    }

    case "": {
      return "muted";
    }

    default: {
      return "info";
    }
  }
};

const buildEmptyMessage = async (
  hasFilter: boolean,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  return hasFilter
    ? t("platform.audit.empty_filtered")
    : t("platform.audit.empty");
};

const getSummaryText = async (
  result: ListPlatformAuditLogsResult,
  locale: Locale
): Promise<string> => {
  if (!result.ok) {
    return "-";
  }

  const t = await getMessagesFor(locale);

  return t("platform.audit.showing", { count: result.auditLogs.length });
};

/**
 * The tenant the list is narrowed to, with a way to drop that filter alone.
 * The tenant has no field in the form, so this is the only place the screen
 * says it is applied.
 */
const AuditLogsTenantFilter = async ({
  removeHref,
  tenantFilter,
}: {
  removeHref: string;
  tenantFilter: Exclude<AuditLogTenantFilter, { kind: "none" }>;
}) => {
  const t = await getMessages();

  return (
    <p className="flex h-10 max-w-full items-center gap-1 rounded-control bg-muted px-3 text-sm">
      <span className="truncate">
        {t("platform.audit.tenant_filter", { name: tenantFilter.label })}
      </span>
      <Link
        className="rounded-control p-0.5 transition-colors duration-state ease-state hover:bg-card focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        href={removeHref}
      >
        <CloseIcon aria-hidden className="h-4 w-4" />
        <span className="sr-only">
          {t("platform.audit.tenant_filter_remove")}
        </span>
      </Link>
    </p>
  );
};

const AuditLogsFilters = async ({
  filters,
  hasFilter,
  tenantFilter,
}: {
  filters: AuditLogsPathInput;
  hasFilter: boolean;
  tenantFilter: AuditLogTenantFilter;
}) => {
  const locale = await getLocale();

  const [t, actionItems, operators] = await Promise.all([
    getMessagesFor(locale),
    getAuditActionOptions(locale),
    listAllPlatformOperators(),
  ]);

  // A link made before the filter names the operator by public ID alone; the
  // filter shows that operator, and writes the key once it is submitted.
  const defaultActorId =
    filters.actorUserId ||
    operators.operators.find(
      ({ publicId }) => publicId === filters.actorUserPublicId
    )?.id ||
    "";

  return (
    <Form
      action="/audit-logs"
      className="flex flex-wrap items-center gap-3"
      key={`${filters.tenantPublicId}::${filters.actorUserId}::${filters.actorUserPublicId}::${filters.action}::${filters.createdFrom}::${filters.createdTo}`}
    >
      {tenantFilter.kind === "none" ? null : (
        <>
          <input
            name="tenant_id"
            type="hidden"
            value={filters.tenantPublicId}
          />
          <AuditLogsTenantFilter
            removeHref={buildAuditLogsPath({
              ...filters,
              tenantPublicId: "",
            })}
            tenantFilter={tenantFilter}
          />
        </>
      )}
      <label className="flex items-center gap-2 text-sm text-muted-foreground">
        {t("platform.audit.period_from")}
        <Input
          className="w-44"
          defaultValue={filters.createdFrom}
          name="created_from"
          type="date"
        />
      </label>
      <label className="flex items-center gap-2 text-sm text-muted-foreground">
        {t("platform.audit.period_to")}
        <Input
          className="w-44"
          defaultValue={filters.createdTo}
          name="created_to"
          type="date"
        />
      </label>
      <ActorFilterSelect
        allActorsLabel={t("platform.audit.all_actors")}
        defaultActorId={defaultActorId}
        operators={operators.operators.map((operator) => ({
          id: operator.id,
          label: t("platform.audit.actor_option", {
            email: operator.email,
            name: operator.name,
          }),
          publicId: operator.publicId,
        }))}
      />
      {/* An action's name runs from two words to a sentence, so the trigger
          takes the width of the one chosen rather than wrapping it. */}
      <Select
        className="w-auto max-w-full min-w-56"
        defaultValue={filters.action || undefined}
        items={actionItems}
        name="action"
        placeholder={t("platform.audit.all_events")}
      />
      <Button type="submit">
        <Message message="platform.common.filter" />
      </Button>
      {/* The list does not depend on the operators: without them, every
          actor is the one choice left. */}
      {operators.ok ? null : (
        <FormMessage variant="destructive">{operators.message}</FormMessage>
      )}
      {hasFilter ? (
        <Link
          className="flex h-10 items-center rounded-control px-3 py-2 text-sm text-muted-foreground underline-offset-4 hover:underline"
          href="/audit-logs"
        >
          <Message message="platform.common.clear" />
        </Link>
      ) : null}
    </Form>
  );
};

const AuditLogsPagination = async ({
  nextHref,
  previousHref,
  result,
}: {
  nextHref?: string;
  previousHref?: string;
  result: ListPlatformAuditLogsResult;
}) => {
  const locale = await getLocale();

  const [t, summaryText] = await Promise.all([
    getMessagesFor(locale),
    getSummaryText(result, locale),
  ]);

  return (
    <div className="flex items-center justify-between gap-3">
      <p className="text-xs text-muted-foreground">{summaryText}</p>
      <PaginationControls
        aria-label={t("platform.audit.pagination_aria")}
        nextHref={nextHref}
        previousHref={previousHref}
      />
    </div>
  );
};

const auditLogReason = async (
  log: PlatformAuditLogSummary,
  locale: Locale
): Promise<string> => {
  if (log.action === "platform_smtp_test_email_sent") {
    return smtpTestFailureMessage(log.reason, locale) ?? log.reason;
  }

  if (log.action === "platform_search_connection_tested") {
    return (await searchTestFailureMessage(log.reason, locale)) ?? log.reason;
  }

  if (log.action === "platform_storage_connection_tested") {
    return (await storageTestFailureMessage(log.reason, locale)) ?? log.reason;
  }

  return log.reason;
};

/**
 * The recorded reason, worded where the console knows it. An async component
 * for the same reason as the cells below: a row rendered inside `.map()`
 * cannot await.
 */
const AuditLogReason = async ({
  locale,
  log,
}: {
  locale: Locale;
  log: PlatformAuditLogSummary;
}) => {
  const reason = await auditLogReason(log, locale);

  return reason ? (
    <p className="text-xs text-muted-foreground">{reason}</p>
  ) : null;
};

/**
 * The page of entries the filters allow. Only a tenant filter that resolved
 * reaches the API; why the others list nothing is on `AuditLogTenantFilter`.
 */
const readAuditLogs = async (
  tenantFilter: AuditLogTenantFilter,
  input: Omit<ListPlatformAuditLogsInput, "tenantId">
): Promise<ListPlatformAuditLogsResult> => {
  if (tenantFilter.kind === "unknown") {
    return { auditLogs: [], nextToken: "", ok: true, previousToken: "" };
  }

  if (tenantFilter.kind === "failed") {
    return {
      auditLogs: [],
      message: tenantFilter.message,
      nextToken: "",
      ok: false,
      previousToken: "",
      requiresSignIn: false,
    };
  }

  return await listPlatformAuditLogs({
    ...input,
    tenantId:
      tenantFilter.kind === "resolved" ? tenantFilter.tenantId : undefined,
  });
};

/**
 * The actor's role and the action name, each as its own async component: both
 * are strings the catalog resolves, and a row rendered inside `.map()` cannot
 * await.
 */
const ActorRoleCell = async ({
  locale,
  role,
}: {
  locale: Locale;
  role: string;
}) => await getActorRoleLabel(role, locale);

const AuditLogsTableBody = async ({
  hasFilter,
  locale,
  result,
  timeZone,
}: {
  hasFilter: boolean;
  locale: Locale;
  result: ListPlatformAuditLogsResult;
  timeZone: string;
}) => {
  if (!result.ok) {
    return <Table.Body />;
  }

  const emptyMessage = await buildEmptyMessage(hasFilter, locale);

  if (result.auditLogs.length === 0) {
    return (
      <Table.Body>
        <Table.Row>
          <Table.Cell className="text-muted-foreground" colSpan={4}>
            {emptyMessage}
          </Table.Cell>
        </Table.Row>
      </Table.Body>
    );
  }

  return (
    <Table.Body>
      {result.auditLogs.map((log) => (
        <Table.Row
          key={`${log.createdAt}-${log.actorUserPublicId}-${log.action}-${log.targetType}-${log.targetId}`}
        >
          <Table.Cell>
            {formatDateTime(log.createdAt, {
              fallback: "-",
              locale,
              timeZone,
            })}
          </Table.Cell>
          <Table.Cell>
            <div className="grid gap-1">
              {log.actorUserPublicId ? (
                <Link
                  className="text-sm font-medium text-primary underline-offset-4 hover:underline"
                  href={`/operators/${log.actorUserPublicId}`}
                >
                  {log.actorName || log.actorUserPublicId}
                </Link>
              ) : (
                <p className="text-sm">-</p>
              )}
              <p>
                <Badge tone="info">
                  <ActorRoleCell locale={locale} role={log.actorRole} />
                </Badge>
              </p>
            </div>
          </Table.Cell>
          <Table.Cell>
            <div className="grid gap-1">
              <p className="font-medium">
                <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
                  <AuditActionName action={log.action} />
                </Suspense>
              </p>
              <p>
                <Badge tone={getOutcomeTone(log.outcome)}>
                  {log.outcome || "unknown"}
                </Badge>
              </p>
            </div>
          </Table.Cell>
          <Table.Cell>
            <div className="grid gap-1">
              <AuditLogTarget log={log} />
              <AuditLogReason locale={locale} log={log} />
            </div>
          </Table.Cell>
        </Table.Row>
      ))}
    </Table.Body>
  );
};

const AuditLogsContent = async ({
  searchParams,
}: Pick<AuditLogsPageProps, "searchParams">) => {
  const [search, locale] = await Promise.all([searchParams, getLocale()]);

  const actionItems = await getAuditActionOptions(locale);

  const { token, ...filters } = parseAuditLogFilters(
    search,
    toAllowedActionValues(actionItems)
  );

  const hasFilter = Boolean(
    filters.actorUserId ||
    filters.actorUserPublicId ||
    filters.action ||
    filters.createdFrom ||
    filters.createdTo ||
    filters.tenantPublicId
  );

  // Timestamps and the period's days follow the platform default time zone,
  // not the host's or the browser's, so every operator reads the same wall
  // clock.
  const [tenant, timeZone] = await Promise.all([
    filters.tenantPublicId
      ? getPlatformTenant(filters.tenantPublicId)
      : ({ ok: true, tenant: null } as const),
    getPlatformDisplayTimeZone(),
  ]);

  const tenantFilter = resolveAuditLogTenantFilter(
    filters.tenantPublicId,
    tenant
  );

  const result = await readAuditLogs(tenantFilter, {
    ...resolveAuditLogListPeriod(filters, timeZone),
    action: filters.action || undefined,
    actorUserId: filters.actorUserId || undefined,
    actorUserPublicId: filters.actorUserPublicId || undefined,
    limit: pageSize,
    locale,
    token: token || undefined,
  });

  await redirectToLoginIfSessionRejected(result);

  const exportPeriod = resolveAuditLogExportPeriod(filters, timeZone);
  const exportTooLarge = parseExportTooLarge(search[EXPORT_TOO_LARGE_PARAM]);

  const previousHref = result.previousToken
    ? buildAuditLogsPath(filters, result.previousToken)
    : undefined;

  const nextHref = result.nextToken
    ? buildAuditLogsPath(filters, result.nextToken)
    : undefined;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <Suspense fallback={<AuditLogsFiltersSkeleton />}>
          <AuditLogsFilters
            filters={filters}
            hasFilter={hasFilter}
            tenantFilter={tenantFilter}
          />
        </Suspense>
        {exportPeriod.ok ? (
          <LinkButton
            href={buildAuditLogCsvPath({
              ...filters,
              createdFrom: exportPeriod.start,
              createdTo: exportPeriod.end,
            })}
            variant="outline"
          >
            <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
              <Message message="platform.audit.export.button" />
            </Suspense>
          </LinkButton>
        ) : (
          <p className="max-w-xs text-sm text-muted-foreground">
            <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
              <Message message="platform.audit.export.period_invalid" />
            </Suspense>
          </p>
        )}
      </div>

      {exportTooLarge ? (
        <FormMessage variant="destructive">
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message
              message="platform.audit.export.too_large"
              values={{ max_rows: exportTooLarge }}
            />
          </Suspense>
        </FormMessage>
      ) : null}

      {result.ok ? null : (
        <SectionError.Root>
          <SectionError.Heading>
            <SectionError.Title>
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="platform.audit.load_failed" />
              </Suspense>
            </SectionError.Title>
            <SectionError.Description>
              {result.message}
            </SectionError.Description>
          </SectionError.Heading>
        </SectionError.Root>
      )}

      <Table.Root>
        <Table.Header>
          <Table.Row>
            <Table.Head>
              <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
                <Message message="platform.audit.columns.at" />
              </Suspense>
            </Table.Head>
            <Table.Head>
              <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
                <Message message="platform.audit.columns.actor" />
              </Suspense>
            </Table.Head>
            <Table.Head>
              <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
                <Message message="platform.audit.columns.action" />
              </Suspense>
            </Table.Head>
            <Table.Head>
              <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
                <Message message="platform.audit.columns.target" />
              </Suspense>
            </Table.Head>
          </Table.Row>
        </Table.Header>
        <AuditLogsTableBody
          hasFilter={hasFilter}
          locale={locale}
          result={result}
          timeZone={timeZone}
        />
      </Table.Root>

      <Suspense fallback={<SkeletonLine className="ml-auto h-8 w-40" />}>
        <AuditLogsPagination
          nextHref={nextHref}
          previousHref={previousHref}
          result={result}
        />
      </Suspense>
    </div>
  );
};

const AuditLogsPage = ({ searchParams }: AuditLogsPageProps) => (
  <ConsolePage.Root>
    <ConsolePage.Header>
      <ConsolePage.Heading>
        <ConsolePage.Title>
          <Suspense fallback={<SkeletonLine className="h-8 w-24" />}>
            <Message message="platform.audit.heading" />
          </Suspense>
        </ConsolePage.Title>
        <ConsolePage.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-96" />}>
            <Message message="platform.audit.page_description" />
          </Suspense>
        </ConsolePage.Description>
      </ConsolePage.Heading>
    </ConsolePage.Header>
    <ConsolePage.Content>
      <SectionErrorBoundary
        title={
          <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
            <Message message="platform.audit.load_failed" />
          </Suspense>
        }
      >
        <Suspense fallback={<AuditLogsSkeleton />}>
          <AuditLogsContent searchParams={searchParams} />
        </Suspense>
      </SectionErrorBoundary>
    </ConsolePage.Content>
  </ConsolePage.Root>
);

export default AuditLogsPage;
