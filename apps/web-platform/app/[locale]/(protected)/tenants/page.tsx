import type { Locale } from "@publira/i18n";
import * as ConsolePage from "@publira/layouts/admin/console-page";
import { Badge } from "@publira/ui-components/badge";
import { Button, LinkButton } from "@publira/ui-components/button";
import { Input } from "@publira/ui-components/input";
import * as SectionError from "@publira/ui-components/section-error";
import { Select } from "@publira/ui-components/select";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import * as Table from "@publira/ui-components/table";
import { encodePath, formatDateTime, MISSING_VALUE } from "@publira/utils";
import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { Suspense } from "react";

import { ConsoleHelpLink } from "#components/console-help-link";
import { Message } from "#components/message";
import { PaginationControls } from "#components/pagination-controls";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import { verifyPlatformSession } from "#lib/auth-session";
import { getMessages } from "#lib/get-messages";
import { getLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import { getPlatformDisplayTimeZone } from "#lib/platform-settings";
import { hasPlatformWriteRole } from "#lib/roles";
import { getTenantStatusLabel, getTenantStatusTone } from "#lib/tenant-labels";
import { listPlatformTenants } from "#lib/tenants";

import { buildTenantsPath, parseTenantFilters } from "./_lib/search-params";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("platform.tenants.title") };
};

/**
 * One tenant's status, as its own async component: the label is a string the
 * catalog resolves, and a row rendered inside `.map()` cannot await.
 */
const TenantStatusCell = async ({
  locale,
  status,
}: {
  locale: Locale;
  status: string;
}) => await getTenantStatusLabel(status, locale);

/**
 * The statuses `ListTenants` answers and filters by: the two the
 * `tenants.status` check constraint allows, and `deleting`, which the API
 * reports for a suspended tenant an operator asked to delete.
 */
const statusFilterValues = ["active", "suspended", "deleting"] as const;
const allowedStatusValues = new Set<string>(statusFilterValues);
const pageSize = 20;

const TenantsTableSkeleton = () => (
  <div className="grid gap-4">
    <div className="flex gap-3">
      <Skeleton className="h-10 w-64" />
      <Skeleton className="h-10 w-44" />
      <Skeleton className="h-10 w-24" />
    </div>
    <Table.Skeleton />
  </div>
);

type TenantsPageProps = PageProps<"/[locale]/tenants">;

const TenantsContent = async ({
  searchParams,
}: Pick<TenantsPageProps, "searchParams">) => {
  const locale = await getLocale();
  const filters = parseTenantFilters(await searchParams, allowedStatusValues);

  const [t, result, timeZone] = await Promise.all([
    getMessagesFor(locale),
    listPlatformTenants({
      limit: pageSize,
      name: filters.name || undefined,
      status: filters.status || undefined,
      token: filters.token || undefined,
    }),
    getPlatformDisplayTimeZone(),
  ]);

  const previousHref = result.previousToken
    ? buildTenantsPath({
        ...filters,
        token: result.previousToken,
      })
    : undefined;

  const nextHref = result.nextToken
    ? buildTenantsPath({
        ...filters,
        token: result.nextToken,
      })
    : undefined;

  const statusSelectItems = await Promise.all(
    statusFilterValues.map(async (value) => ({
      label: await getTenantStatusLabel(value, locale),
      value,
    }))
  );

  return (
    <div className="grid gap-4">
      <Form
        action="/tenants"
        className="flex flex-wrap gap-3"
        key={`${filters.name}::${filters.status}`}
      >
        <Input
          aria-label={t("platform.tenants.search")}
          className="w-64"
          defaultValue={filters.name}
          name="name"
          placeholder={t("platform.tenants.search_placeholder")}
          type="search"
        />
        <Select
          aria-label={t("platform.common.status")}
          className="w-44"
          defaultValue={filters.status || undefined}
          items={statusSelectItems}
          name="status"
          placeholder={t("platform.tenants.all_statuses")}
        />
        <Suspense fallback={<SkeletonButton className="w-40" />}>
          <Button type="submit">
            <Message message="platform.common.filter" />
          </Button>
        </Suspense>
        {filters.name || filters.status ? (
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Link
              className="flex h-10 items-center rounded-control px-3 py-2 text-sm text-muted-foreground underline-offset-4 hover:underline"
              href="/tenants"
            >
              <Message message="platform.common.clear" />
            </Link>
          </Suspense>
        ) : null}
      </Form>

      {result.ok ? (
        <>
          <Table.Root>
            <Table.Header>
              <Table.Row>
                <Table.Head>
                  <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                    <Message message="platform.tenants.columns_tenant" />
                  </Suspense>
                </Table.Head>
                <Table.Head className="w-40">
                  <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                    <Message message="platform.tenants.columns_status" />
                  </Suspense>
                </Table.Head>
                <Table.Head className="w-52">
                  <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                    <Message message="platform.tenants.columns_created" />
                  </Suspense>
                </Table.Head>
                <Table.Head className="w-40" />
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {result.tenants.length === 0 ? (
                <Table.Row>
                  <Table.Cell className="text-muted-foreground" colSpan={4}>
                    {filters.name || filters.status
                      ? t("platform.tenants.empty_filtered")
                      : t("platform.tenants.empty")}
                  </Table.Cell>
                </Table.Row>
              ) : null}
              {result.tenants.map((tenant) => (
                <Table.Row key={tenant.publicId}>
                  <Table.Cell className="font-medium">{tenant.name}</Table.Cell>
                  <Table.Cell>
                    <Badge
                      tone={getTenantStatusTone(tenant.status)}
                      variant="outline"
                    >
                      <TenantStatusCell
                        locale={locale}
                        status={tenant.status}
                      />
                    </Badge>
                  </Table.Cell>
                  <Table.Cell>
                    {formatDateTime(tenant.createdAt, {
                      fallback: MISSING_VALUE,
                      locale,
                      timeZone,
                    })}
                  </Table.Cell>
                  <Table.Cell>
                    <Suspense
                      fallback={<SkeletonButton className="w-38" size="sm" />}
                    >
                      <LinkButton
                        render={
                          <Link href={encodePath("tenants", tenant.publicId)} />
                        }
                        size="sm"
                        variant="outline"
                      >
                        <Message message="platform.common.detail" />
                      </LinkButton>
                    </Suspense>
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Root>

          <PaginationControls
            aria-label={t("platform.tenants.pagination_aria")}
            nextHref={nextHref}
            previousHref={previousHref}
          />
        </>
      ) : (
        <SectionError.Root>
          <SectionError.Heading>
            <SectionError.Title>
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="platform.tenants.load_failed" />
              </Suspense>
            </SectionError.Title>
            <SectionError.Description>
              {result.message}
            </SectionError.Description>
          </SectionError.Heading>
        </SectionError.Root>
      )}
    </div>
  );
};

const CreateTenantLink = async () => {
  const { role } = await verifyPlatformSession();

  if (!hasPlatformWriteRole(role)) {
    return null;
  }

  return (
    <LinkButton render={<Link href="/tenants/new" />}>
      <Message message="platform.tenants.new_tenant" />
    </LinkButton>
  );
};

const TenantsPage = ({ searchParams }: TenantsPageProps) => (
  <ConsolePage.Root>
    <ConsolePage.Header>
      <ConsolePage.Heading>
        <ConsolePage.TitleRow>
          <ConsolePage.Title>
            <Suspense fallback={<SkeletonLine className="h-8 w-40" />}>
              <Message message="platform.tenants.heading" />
            </Suspense>
          </ConsolePage.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/operations/tenants">
              <Message message="platform.tenants.heading" />
            </ConsoleHelpLink>
          </Suspense>
        </ConsolePage.TitleRow>
        <ConsolePage.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
            <Message message="platform.tenants.page_description" />
          </Suspense>
        </ConsolePage.Description>
      </ConsolePage.Heading>
      <ConsolePage.Actions>
        <Suspense fallback={<SkeletonButton className="w-40" />}>
          <CreateTenantLink />
        </Suspense>
      </ConsolePage.Actions>
    </ConsolePage.Header>
    <ConsolePage.Content>
      <SectionErrorBoundary
        title={
          <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
            <Message message="platform.tenants.load_failed" />
          </Suspense>
        }
      >
        <Suspense fallback={<TenantsTableSkeleton />}>
          <TenantsContent searchParams={searchParams} />
        </Suspense>
      </SectionErrorBoundary>
    </ConsolePage.Content>
  </ConsolePage.Root>
);

export default TenantsPage;
