import * as ConsolePage from "@publira/layouts/admin/console-page";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { Button, LinkButton } from "@publira/ui-components/button";
import * as Field from "@publira/ui-components/field";
import { FormMessage } from "@publira/ui-components/form-message";
import { Input } from "@publira/ui-components/input";
import * as SectionError from "@publira/ui-components/section-error";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import * as Table from "@publira/ui-components/table";
import { createPlaceholderStaticParams } from "@publira/utils/next-static-params";
import type { Metadata } from "next";
import { Suspense } from "react";

import { ConsoleHelpLink } from "#components/console-help-link";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import {
  TenantAdminRoute,
  TenantRoleRouteSkeleton,
} from "#components/tenant-role-gate";
import {
  auditActorKey,
  auditLogCsvPath,
  findAuditActor,
  listAuditActorCandidates,
  listAuditLogs,
} from "#lib/audit";
import type {
  AuditActorCandidate,
  AuditLogItem,
  ListAuditLogsResult,
} from "#lib/audit";
import {
  isSignedInTenantAdmin,
  redirectToLoginIfSessionRejected,
} from "#lib/auth-session";
import { resolveExportPeriod } from "#lib/export-period";
import {
  EXPORT_TOO_LARGE_PARAM,
  parseExportTooLarge,
} from "#lib/export-too-large";
import { listFilterIdentifiers } from "#lib/list-filter-target";
import type { ListFilterIdentifiers } from "#lib/list-filter-target";
import { getLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import { buildQueryString } from "#lib/query-string";
import { getTenantId } from "#lib/tenant-id";
import { getTenantDisplayTimeZone } from "#lib/tenant-timezone";

import { ActorFilterCombobox } from "./_components/actor-filter-combobox";
import { AuditActionSelect } from "./_components/audit-action-select";
import { AuditLogRows } from "./_components/audit-log-rows";
import { parseAuditLogFilters } from "./_lib/search-params";

const pageSize = 20;

type AuditLogsPageProps = PageProps<"/[tenant_id]/[locale]/audit-logs">;

export const generateMetadata = async (): Promise<Metadata> => {
  const tenantId = await getTenantId();

  const [locale, isAdmin] = await Promise.all([
    getLocale(),
    isSignedInTenantAdmin(tenantId),
  ]);

  const t = await getMessagesFor(locale);

  return {
    title: isAdmin ? t("admin.audit.title") : t("admin.not_found.title"),
  };
};

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id");

const AuditLogsSkeleton = () => (
  <ConsoleSection.Stack>
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
      <Skeleton className="h-16" />
      <Skeleton className="h-16" />
      <Skeleton className="h-16" />
      <Skeleton className="h-16" />
      <Skeleton className="h-16" />
    </div>

    <Table.Root>
      <Table.Header>
        <Table.Row>
          <Table.Head>
            <SkeletonLine className="h-4 w-16" />
          </Table.Head>
          <Table.Head>
            <SkeletonLine className="h-4 w-20" />
          </Table.Head>
          <Table.Head>
            <SkeletonLine className="h-4 w-24" />
          </Table.Head>
          <Table.Head>
            <SkeletonLine className="h-4 w-12" />
          </Table.Head>
        </Table.Row>
      </Table.Header>
      <Table.Body>
        <Table.LoadingRow colSpan={4} rows={6} />
      </Table.Body>
    </Table.Root>
  </ConsoleSection.Stack>
);

/**
 * The actor the applied filter names, as the filter shows it. An actor who is
 * no longer a member is still named by the entries the filter found, and by
 * what the address carries alone when it found none.
 */
const appliedAuditActor = (
  actor: ListFilterIdentifiers,
  addressActor: string,
  member: AuditActorCandidate | undefined,
  auditLogs: readonly AuditLogItem[]
): AuditActorCandidate => {
  if (member) {
    return member;
  }

  const entry = auditLogs.find((item) =>
    actor.id
      ? item.actorUserId === actor.id
      : item.actorUserPublicId === actor.publicId
  );

  return {
    id: actor.id,
    name: entry?.actorName ?? "",
    publicId: actor.publicId || entry?.actorUserPublicId || addressActor,
    role: "",
  };
};

/**
 * How the links the page writes name the actor: one read back from a
 * `public_id` by its key, with the `public_id` beside it, as the filter writes
 * them.
 */
const linkedActor = (
  { actor, actorPublicId }: { actor: string; actorPublicId: string },
  actorKey: string | null
) =>
  actorKey && actorKey !== actor
    ? { actor: actorKey, actorPublicId: actor }
    : { actor, actorPublicId };

/** The list of an actor who is nobody of the tenant, which the API is not asked. */
const noAuditLogs: ListAuditLogsResult = {
  auditLogs: [],
  nextToken: "",
  ok: true,
  previousToken: "",
};

const AuditLogsContent = async ({
  searchParams,
}: Pick<AuditLogsPageProps, "searchParams">) => {
  const [sp, tenantId] = await Promise.all([searchParams, getTenantId()]);
  const filters = parseAuditLogFilters(sp);
  const locale = await getLocale();

  // A key goes with the `public_id` the filter wrote beside it, which names
  // the actor when it is no longer a member.
  const actor = listFilterIdentifiers(
    filters.actor,
    undefined,
    filters.actorPublicId
  );

  const appliedActorRead = filters.actor
    ? findAuditActor(tenantId, locale, actor)
    : Promise.resolve(undefined);

  // Only an address that names the actor by `public_id` alone waits for the
  // actor to be read back to a key before the list is asked.
  const actorKey =
    actor.id || !actor.publicId
      ? actor.id
      : await auditActorKey(tenantId, locale, actor, await appliedActorRead);

  const [result, actorCandidatesResult, appliedActorResult, timeZone] =
    await Promise.all([
      actorKey === null
        ? noAuditLogs
        : listAuditLogs(tenantId, locale, {
            action: filters.action,
            actorUserId: actorKey,
            createdFrom: filters.from,
            createdTo: filters.to,
            limit: pageSize,
            token: filters.token,
          }),
      listAuditActorCandidates(tenantId, locale, { limit: 100 }),
      appliedActorRead,
      getTenantDisplayTimeZone(tenantId),
    ]);

  await redirectToLoginIfSessionRejected(
    result,
    actorCandidatesResult,
    ...(appliedActorResult ? [appliedActorResult] : [])
  );

  const exportPeriod = resolveExportPeriod(filters, timeZone);
  const exportTooLarge = parseExportTooLarge(sp[EXPORT_TOO_LARGE_PARAM]);

  const linkActor = linkedActor(filters, actorKey);

  const previousHref = result.previousToken
    ? buildQueryString({
        action: filters.action,
        actor: linkActor.actor,
        actor_public_id: linkActor.actorPublicId,
        from: filters.from,
        to: filters.to,
        token: result.previousToken,
      })
    : "";

  const nextHref = result.nextToken
    ? buildQueryString({
        action: filters.action,
        actor: linkActor.actor,
        actor_public_id: linkActor.actorPublicId,
        from: filters.from,
        to: filters.to,
        token: result.nextToken,
      })
    : "";

  const appliedActor = filters.actor
    ? appliedAuditActor(
        actor,
        filters.actor,
        appliedActorResult?.actor,
        result.auditLogs
      )
    : undefined;

  let actorLoadErrorMessage: string | undefined;

  if (!actorCandidatesResult.ok) {
    actorLoadErrorMessage = actorCandidatesResult.message;
  } else if (appliedActorResult && !appliedActorResult.ok) {
    actorLoadErrorMessage = appliedActorResult.message;
  }

  return (
    <ConsoleSection.Stack>
      <section className="grid gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="max-w-3xl text-sm text-muted-foreground">
            <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
              <Message
                message="admin.audit.filter.description"
                values={{
                  time_zone: timeZone,
                }}
              />
            </Suspense>
          </p>
          {exportPeriod.ok ? (
            <Suspense fallback={<SkeletonButton className="w-30" size="sm" />}>
              <LinkButton
                href={auditLogCsvPath({
                  action: filters.action,
                  actor: linkActor.actor,
                  actorPublicId: linkActor.actorPublicId,
                  end: exportPeriod.end,
                  start: exportPeriod.start,
                })}
                size="sm"
                variant="outline"
              >
                <Message message="admin.audit.export.button" />
              </LinkButton>
            </Suspense>
          ) : (
            <p className="max-w-xs text-sm text-muted-foreground">
              <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
                <Message message="admin.audit.export.period_invalid" />
              </Suspense>
            </p>
          )}
        </div>
        {exportTooLarge ? (
          <FormMessage variant="destructive">
            <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
              <Message
                message="admin.audit.export.too_large"
                values={{ max_rows: exportTooLarge }}
              />
            </Suspense>
          </FormMessage>
        ) : null}
        <form className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
          <Field.Root>
            <Field.Label>
              <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                <Message message="admin.audit.filter.from" />
              </Suspense>
            </Field.Label>
            <Field.Content>
              <Input defaultValue={filters.from} name="from" type="date" />
            </Field.Content>
          </Field.Root>

          <Field.Root>
            <Field.Label>
              <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                <Message message="admin.audit.filter.to" />
              </Suspense>
            </Field.Label>
            <Field.Content>
              <Input defaultValue={filters.to} name="to" type="date" />
            </Field.Content>
          </Field.Root>

          <AuditActionSelect defaultValue={filters.action} />

          <Field.Root>
            <Field.Label>
              <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                <Message message="admin.audit.filter.actor" />
              </Suspense>
            </Field.Label>
            <Field.Content>
              <ActorFilterCombobox
                candidates={actorCandidatesResult.actors}
                defaultActor={appliedActor}
                key={filters.actor}
                loadErrorMessage={actorLoadErrorMessage}
              />
            </Field.Content>
          </Field.Root>

          <div className="flex items-end gap-2">
            <Suspense fallback={<SkeletonButton className="w-40" />}>
              <Button type="submit">
                <Message message="admin.audit.filter.apply" />
              </Button>
            </Suspense>
            <Suspense fallback={<SkeletonButton className="w-40" />}>
              <LinkButton href="/audit-logs" variant="outline">
                <Message message="admin.audit.filter.reset" />
              </LinkButton>
            </Suspense>
          </div>
        </form>
      </section>

      <div className="grid gap-4">
        {result.ok ? (
          <>
            <Table.Root>
              <Table.Header>
                <Table.Row>
                  <Table.Head className="w-44">
                    <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                      <Message message="admin.audit.columns.created_at" />
                    </Suspense>
                  </Table.Head>
                  <Table.Head className="w-56">
                    <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                      <Message message="admin.audit.columns.actor" />
                    </Suspense>
                  </Table.Head>
                  <Table.Head>
                    <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                      <Message message="admin.audit.columns.action" />
                    </Suspense>
                  </Table.Head>
                  <Table.Head className="w-32">
                    <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                      <Message message="admin.audit.columns.outcome" />
                    </Suspense>
                  </Table.Head>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {result.auditLogs.length === 0 ? (
                  <Table.EmptyRow colSpan={4}>
                    <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                      <Message message="admin.audit.empty" />
                    </Suspense>
                  </Table.EmptyRow>
                ) : (
                  <AuditLogRows
                    auditLogs={result.auditLogs}
                    locale={locale}
                    timeZone={timeZone}
                  />
                )}
              </Table.Body>
            </Table.Root>

            <div className="flex items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground">
                <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
                  <Message
                    message="admin.audit.pagination_description"
                    values={{
                      count: pageSize,
                    }}
                  />
                </Suspense>
              </p>
              <div className="flex gap-2">
                {previousHref ? (
                  <Suspense fallback={<SkeletonButton className="w-40" />}>
                    <LinkButton href={previousHref} variant="outline">
                      <Message message="admin.common.previous" />
                    </LinkButton>
                  </Suspense>
                ) : null}
                {nextHref ? (
                  <Suspense fallback={<SkeletonButton className="w-40" />}>
                    <LinkButton href={nextHref} variant="outline">
                      <Message message="admin.common.next" />
                    </LinkButton>
                  </Suspense>
                ) : null}
              </div>
            </div>
          </>
        ) : (
          <SectionError.Root>
            <SectionError.Heading>
              <SectionError.Title>
                <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                  <Message message="admin.audit.section_error" />
                </Suspense>
              </SectionError.Title>
              <SectionError.Description>
                {result.message}
              </SectionError.Description>
            </SectionError.Heading>
          </SectionError.Root>
        )}
      </div>
    </ConsoleSection.Stack>
  );
};

const AuditLogsPage = ({ searchParams }: AuditLogsPageProps) => (
  <ConsolePage.Root>
    <Suspense fallback={<TenantRoleRouteSkeleton />}>
      <TenantAdminRoute>
        <ConsolePage.Header>
          <ConsolePage.Heading>
            <ConsolePage.TitleRow>
              <ConsolePage.Title>
                <Suspense fallback={<SkeletonLine className="h-7 w-32" />}>
                  <Message message="admin.audit.title" />
                </Suspense>
              </ConsolePage.Title>
              <Suspense fallback={<SkeletonButton size="icon" />}>
                <ConsoleHelpLink href="/console/setup/audit-log">
                  <Message message="admin.audit.title" />
                </ConsoleHelpLink>
              </Suspense>
            </ConsolePage.TitleRow>
            <ConsolePage.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-96" />}>
                <Message message="admin.audit.page_description" />
              </Suspense>
            </ConsolePage.Description>
          </ConsolePage.Heading>
        </ConsolePage.Header>
        <ConsolePage.Content>
          <SectionErrorBoundary
            title={
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="admin.audit.section_error" />
              </Suspense>
            }
          >
            <Suspense fallback={<AuditLogsSkeleton />}>
              <AuditLogsContent searchParams={searchParams} />
            </Suspense>
          </SectionErrorBoundary>
        </ConsolePage.Content>
      </TenantAdminRoute>
    </Suspense>
  </ConsolePage.Root>
);

export default AuditLogsPage;
