import type { Locale } from "@publira/i18n";
import * as ConsolePage from "@publira/layouts/admin/console-page";
import { StatusChip } from "@publira/ui-components/badge";
import { LinkButton } from "@publira/ui-components/button";
import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import * as Table from "@publira/ui-components/table";
import { encodePath } from "@publira/utils";
import type { Metadata } from "next";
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
import {
  getOperatorRoleLabel,
  getOperatorStatusLabel,
} from "#lib/operator-labels";
import { listPlatformOperators } from "#lib/operators";
import { isPlatformSuperAdmin } from "#lib/roles";

import {
  buildOperatorsPath,
  parseOperatorsSearchParams,
} from "./_lib/search-params";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("platform.operators.title") };
};

const pageSize = 20;

type OperatorsPageProps = PageProps<"/[locale]/operators">;

/**
 * One operator's role and status, each as its own async component: the label
 * is a string the catalog resolves, and a row rendered inside `.map()` cannot
 * await.
 */
const OperatorRoleCell = async ({
  locale,
  role,
}: {
  locale: Locale;
  role: string;
}) => await getOperatorRoleLabel(role, locale);

const OperatorStatusCell = async ({
  locale,
  status,
}: {
  locale: Locale;
  status: string;
}) => await getOperatorStatusLabel(status, locale);

const OperatorsContent = async ({
  searchParams,
}: Pick<OperatorsPageProps, "searchParams">) => {
  const [locale, rawSearchParams] = await Promise.all([
    getLocale(),
    searchParams,
  ]);

  const { token } = parseOperatorsSearchParams(rawSearchParams);

  const [t, result] = await Promise.all([
    getMessagesFor(locale),
    listPlatformOperators({
      limit: pageSize,
      token,
    }),
  ]);

  const previousHref = result.previousToken
    ? buildOperatorsPath({ token: result.previousToken })
    : undefined;

  const nextHref = result.nextToken
    ? buildOperatorsPath({ token: result.nextToken })
    : undefined;

  return (
    <div className="grid gap-4">
      {result.ok ? (
        <>
          <Table.Root>
            <Table.Header>
              <Table.Row>
                <Table.Head>
                  <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                    <Message message="platform.operators.columns_name" />
                  </Suspense>
                </Table.Head>
                <Table.Head>
                  <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                    <Message message="platform.operators.columns_email" />
                  </Suspense>
                </Table.Head>
                <Table.Head className="w-48">
                  <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                    <Message message="platform.operators.columns_role" />
                  </Suspense>
                </Table.Head>
                <Table.Head className="w-36">
                  <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                    <Message message="platform.operators.columns_status" />
                  </Suspense>
                </Table.Head>
                <Table.Head className="w-24" />
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {result.operators.length === 0 ? (
                <Table.Row>
                  <Table.Cell className="text-muted-foreground" colSpan={5}>
                    <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                      <Message message="platform.operators.empty" />
                    </Suspense>
                  </Table.Cell>
                </Table.Row>
              ) : null}
              {result.operators.map((operator) => (
                <Table.Row key={operator.publicId || operator.email}>
                  <Table.Cell className="font-medium">
                    {operator.name}
                  </Table.Cell>
                  <Table.Cell>{operator.email}</Table.Cell>
                  <Table.Cell>
                    <OperatorRoleCell locale={locale} role={operator.role} />
                  </Table.Cell>
                  <Table.Cell>
                    <StatusChip
                      status={
                        operator.status === "active" ? "success" : "warning"
                      }
                      variant="outline"
                    >
                      <OperatorStatusCell
                        locale={locale}
                        status={operator.status}
                      />
                    </StatusChip>
                  </Table.Cell>
                  <Table.Cell>
                    <Suspense
                      fallback={<SkeletonButton className="w-38" size="sm" />}
                    >
                      <LinkButton
                        render={
                          <Link
                            href={encodePath("operators", operator.publicId)}
                          />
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
            aria-label={t("platform.operators.pagination_aria")}
            nextHref={nextHref}
            previousHref={previousHref}
          />
        </>
      ) : (
        <SectionError.Root>
          <SectionError.Heading>
            <SectionError.Title>
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="platform.operators.load_failed" />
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

const AddOperatorLink = async () => {
  const { role } = await verifyPlatformSession();

  if (!isPlatformSuperAdmin(role)) {
    return null;
  }

  return (
    <LinkButton render={<Link href="/operators/new" />}>
      <Message message="platform.operators.add" />
    </LinkButton>
  );
};

const OperatorsPage = ({ searchParams }: OperatorsPageProps) => (
  <ConsolePage.Root>
    <ConsolePage.Header>
      <ConsolePage.Heading>
        <ConsolePage.TitleRow>
          <ConsolePage.Title>
            <Suspense fallback={<SkeletonLine className="h-8 w-40" />}>
              <Message message="platform.operators.title" />
            </Suspense>
          </ConsolePage.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/operations/platform-console#managing-operators">
              <Message message="platform.operators.title" />
            </ConsoleHelpLink>
          </Suspense>
        </ConsolePage.TitleRow>
        <ConsolePage.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-96" />}>
            <Message message="platform.operators.page_description" />
          </Suspense>
        </ConsolePage.Description>
      </ConsolePage.Heading>
      <ConsolePage.Actions>
        <Suspense fallback={<SkeletonButton className="w-44" />}>
          <AddOperatorLink />
        </Suspense>
      </ConsolePage.Actions>
    </ConsolePage.Header>
    <ConsolePage.Content>
      <SectionErrorBoundary
        title={
          <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
            <Message message="platform.operators.load_failed" />
          </Suspense>
        }
      >
        <Suspense fallback={<Table.Skeleton />}>
          <OperatorsContent searchParams={searchParams} />
        </Suspense>
      </SectionErrorBoundary>
    </ConsolePage.Content>
  </ConsolePage.Root>
);

export default OperatorsPage;
