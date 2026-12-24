import * as ConsolePage from "@publira/layouts/admin/console-page";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { LinkButton } from "@publira/ui-components/button";
import * as SectionError from "@publira/ui-components/section-error";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import * as Table from "@publira/ui-components/table";
import {
  parseRouteParams,
  routeParamString,
} from "@publira/utils/route-params";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";

import { ConsoleHelpLink } from "#components/console-help-link";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import { verifyPlatformSession } from "#lib/auth-session";
import { getMessages } from "#lib/get-messages";
import { getLocale } from "#lib/locale";
import { getPlatformDisplayTimeZone } from "#lib/platform-settings";
import { hasPlatformWriteRole } from "#lib/roles";
import {
  getPlatformTenant,
  listPlatformTenantAdminInvitations,
  listPlatformTenantMembers,
} from "#lib/tenants";

import { TenantSectionNav } from "../_components/tenant-section-nav";
import { readTenantTitleName } from "../_lib/tenant-title-name";
import { TenantMembersManager } from "./_components/tenant-members-manager";
import { tenantConsoleOrigin } from "./_lib/console-origin";
import {
  buildMemberInvitationsPath,
  buildMembersPath,
  parseMemberInvitationFilters,
} from "./_lib/search-params";

const invitationPageSize = 20;

type TenantMembersPageProps =
  PageProps<"/[locale]/tenants/[tenant_id]/members">;

const tenantMembersParamsSchema = z.object({
  tenant_id: routeParamString(),
});

export const generateMetadata = async ({
  params,
}: TenantMembersPageProps): Promise<Metadata> => {
  const t = await getMessages();

  const parsedParams = parseRouteParams(
    tenantMembersParamsSchema,
    await params
  );

  if (!parsedParams) {
    return { title: t("platform.tenants.members_heading") };
  }

  const name = await readTenantTitleName(parsedParams.tenant_id);

  return {
    title: name
      ? t("platform.tenants.members_title", { name })
      : t("platform.tenants.members_heading"),
  };
};

const TenantMembersSkeleton = () => (
  <ConsolePage.Content>
    <div className="grid gap-6">
      <Skeleton className="h-10 w-64" />
      <ConsoleSection.Root>
        <SkeletonLine className="h-5 w-40" />
        <Table.Skeleton />
      </ConsoleSection.Root>
    </div>
  </ConsolePage.Content>
);

/**
 * A read that failed is not a tenant that is missing. Collapsing the two into
 * `notFound()` would tell the operator to stop looking for a tenant that is
 * still there, so an outage keeps the console's own wording and a way back.
 */
const TenantMembersLoadError = ({ message }: { message: string }) => (
  <SectionError.Root>
    <SectionError.Heading>
      <SectionError.Title>
        <Suspense fallback="…">
          <Message message="platform.tenants.members_load_failed" />
        </Suspense>
      </SectionError.Title>
      <SectionError.Description>{message}</SectionError.Description>
    </SectionError.Heading>
    <SectionError.Actions>
      <Suspense fallback={<SkeletonButton className="w-32" />}>
        <LinkButton render={<Link href="/tenants" />} variant="outline">
          <Message message="platform.common.back_to_list" />
        </LinkButton>
      </Suspense>
    </SectionError.Actions>
  </SectionError.Root>
);

const TenantMembersContent = async ({
  params,
  searchParams,
}: Pick<TenantMembersPageProps, "params" | "searchParams">) => {
  const parsedParams = parseRouteParams(
    tenantMembersParamsSchema,
    await params
  );

  if (!parsedParams) {
    notFound();
  }

  const { tenant_id: tenantId } = parsedParams;
  const pageFilters = parseMemberInvitationFilters(await searchParams);

  const [locale, tenantResult, timeZone, currentOperator] = await Promise.all([
    getLocale(),
    getPlatformTenant(tenantId),
    getPlatformDisplayTimeZone(),
    verifyPlatformSession(),
  ]);

  if (!tenantResult.ok) {
    return <TenantMembersLoadError message={tenantResult.message} />;
  }

  const { tenant } = tenantResult;

  if (!tenant) {
    notFound();
  }

  const [membersResult, invitationsResult] = await Promise.all([
    listPlatformTenantMembers({
      tenantId: tenant.id,
      token: pageFilters.membersToken || undefined,
    }),
    listPlatformTenantAdminInvitations({
      limit: invitationPageSize,
      tenantId: tenant.id,
      token: pageFilters.token || undefined,
    }),
  ]);

  const previousHref = invitationsResult.previousToken
    ? buildMemberInvitationsPath(tenant.publicId, {
        membersToken: pageFilters.membersToken,
        token: invitationsResult.previousToken,
      })
    : undefined;

  const nextHref = invitationsResult.nextToken
    ? buildMemberInvitationsPath(tenant.publicId, {
        membersToken: pageFilters.membersToken,
        token: invitationsResult.nextToken,
      })
    : undefined;

  const membersPreviousHref = membersResult.previousToken
    ? buildMembersPath(tenant.publicId, {
        membersToken: membersResult.previousToken,
        token: pageFilters.token,
      })
    : undefined;

  const membersNextHref = membersResult.nextToken
    ? buildMembersPath(tenant.publicId, {
        membersToken: membersResult.nextToken,
        token: pageFilters.token,
      })
    : undefined;

  return (
    <>
      <ConsolePage.Header>
        <ConsolePage.Heading>
          <ConsolePage.TitleRow>
            <ConsolePage.Title>
              <Suspense fallback={<SkeletonLine className="h-7 w-48" />}>
                <Message
                  message="platform.tenants.members_title"
                  values={{ name: tenant.name }}
                />
              </Suspense>
            </ConsolePage.Title>
            <Suspense fallback={<SkeletonButton size="icon" />}>
              <ConsoleHelpLink href="/operations/tenant-staff">
                <Message
                  message="platform.tenants.members_title"
                  values={{ name: tenant.name }}
                />
              </ConsoleHelpLink>
            </Suspense>
          </ConsolePage.TitleRow>
          <ConsolePage.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
              <Message message="platform.tenants.members_description" />
            </Suspense>
          </ConsolePage.Description>
        </ConsolePage.Heading>
        <ConsolePage.Actions>
          <Suspense fallback={<SkeletonButton className="w-32" />}>
            <LinkButton render={<Link href="/tenants" />} variant="outline">
              <Message message="platform.common.back_to_list" />
            </LinkButton>
          </Suspense>
        </ConsolePage.Actions>
      </ConsolePage.Header>
      <ConsolePage.Content>
        <div className="grid gap-6">
          <TenantSectionNav current="members" tenantId={tenant.publicId} />

          <TenantMembersManager
            canWrite={hasPlatformWriteRole(currentOperator.role)}
            consoleOrigin={tenantConsoleOrigin(tenant)}
            invitationErrorMessage={
              invitationsResult.ok ? undefined : invitationsResult.message
            }
            invitations={invitationsResult.invitations}
            invitationsNextHref={nextHref}
            invitationsPreviousHref={previousHref}
            locale={locale}
            members={membersResult.members}
            membersErrorMessage={
              membersResult.ok ? undefined : membersResult.message
            }
            membersNextHref={membersNextHref}
            membersPreviousHref={membersPreviousHref}
            tenantId={tenant.id}
            timeZone={timeZone}
          />
        </div>
      </ConsolePage.Content>
    </>
  );
};

// `ConsolePage.Root` stays in the static shell so the max width and padding are
// painted before `params` resolves; only the header and body stream in.
const TenantMembersPage = ({
  params,
  searchParams,
}: TenantMembersPageProps) => (
  <ConsolePage.Root>
    <SectionErrorBoundary
      title={
        <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
          <Message message="platform.tenants.members_load_failed" />
        </Suspense>
      }
    >
      <Suspense fallback={<TenantMembersSkeleton />}>
        <TenantMembersContent params={params} searchParams={searchParams} />
      </Suspense>
    </SectionErrorBoundary>
  </ConsolePage.Root>
);

export default TenantMembersPage;
