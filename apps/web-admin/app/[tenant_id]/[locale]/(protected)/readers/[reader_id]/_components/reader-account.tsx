import type { Locale } from "@publira/i18n";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { Badge, StatusChip } from "@publira/ui-components/badge";
import * as Identifier from "@publira/ui-components/identifier";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import {
  cn,
  formatDate,
  formatDateTime,
  formatPlainDate,
  MISSING_VALUE,
} from "@publira/utils";
import { Suspense } from "react";

import { Message } from "#components/message";
import { ReaderIcon } from "#components/reader-icon";
import { getMessagesFor } from "#lib/messages";
import type { ReaderDetail } from "#lib/reader-shared";
import { getTenantRoleLabel } from "#lib/role-labels";

import {
  ReaderStatusMessage,
  readerStatusTone,
} from "../../_components/reader-status-label";
import { ChangeBirthDateButton } from "./change-birth-date-button";
import { DeleteReaderButton } from "./delete-reader-button";
import { RemoveReaderIconButton } from "./remove-reader-icon-button";
import { RemoveReaderMfaButton } from "./remove-reader-mfa-button";
import { SuspendReaderButton } from "./suspend-reader-button";
import { UnsuspendReaderButton } from "./unsuspend-reader-button";

interface ReaderAccountProps {
  locale: Locale;
  /**
   * The account the signed-in administrator is using, which the API refuses
   * to suspend, delete, or strip of its multi-factor authentication.
   */
  ownAccount: boolean;
  reader: ReaderDetail;
  tenantId: string;
  timeZone: string;
}

const labelClassName = cn("text-sm text-muted-foreground");
const valueClassName = cn("min-w-0 text-sm");

/**
 * Whether the account has multi-factor authentication on, with the removal beside
 * it on an account other than the administrator's own, which they turn off
 * from their own account settings.
 */
const ReaderMfa = ({
  ownAccount,
  reader,
  tenantId,
}: Pick<ReaderAccountProps, "ownAccount" | "reader" | "tenantId">) => {
  if (!reader.mfaEnabled) {
    return (
      <span className="text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
          <Message message="admin.readers.mfa_off" />
        </Suspense>
      </span>
    );
  }

  return (
    <>
      <span>
        <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
          <Message message="admin.readers.mfa_on" />
        </Suspense>
      </span>
      {ownAccount ? null : (
        <RemoveReaderMfaButton
          name={reader.name || reader.email}
          publicId={reader.publicId}
          readerId={reader.id}
          tenantId={tenantId}
        />
      )}
    </>
  );
};

export const ReaderAccount = async ({
  locale,
  ownAccount,
  reader,
  tenantId,
  timeZone,
}: ReaderAccountProps) => {
  const t = await getMessagesFor(locale);

  return (
    <ConsoleSection.Root>
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
              <Message message="admin.readers.account_title" />
            </Suspense>
          </ConsoleSection.Title>
          {ownAccount ? (
            <ConsoleSection.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-96" />}>
                <Message message="admin.readers.errors.own_account" />
              </Suspense>
            </ConsoleSection.Description>
          ) : null}
        </ConsoleSection.Heading>
        <ConsoleSection.Actions>
          {reader.status === "suspended" ? (
            <UnsuspendReaderButton
              publicId={reader.publicId}
              readerId={reader.id}
              tenantId={tenantId}
            />
          ) : null}
          {reader.status !== "suspended" && !ownAccount ? (
            <SuspendReaderButton
              name={reader.name || reader.email}
              publicId={reader.publicId}
              readerId={reader.id}
              tenantId={tenantId}
            />
          ) : null}
          {ownAccount ? null : (
            <DeleteReaderButton
              name={reader.name || reader.email}
              publicId={reader.publicId}
              readerId={reader.id}
              tenantId={tenantId}
            />
          )}
        </ConsoleSection.Actions>
      </ConsoleSection.Header>
      <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-[12rem_minmax(0,1fr)]">
        <dt className={labelClassName}>
          <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
            <Message message="admin.readers.icon" />
          </Suspense>
        </dt>
        <dd className={cn(valueClassName, "flex flex-wrap items-center gap-3")}>
          <ReaderIcon
            alt={t("admin.readers.icon_alt", {
              name: reader.name || reader.email,
            })}
            icon={reader.icon}
            size={64}
          />
          {reader.icon ? (
            <RemoveReaderIconButton
              name={reader.name || reader.email}
              publicId={reader.publicId}
              readerId={reader.id}
              tenantId={tenantId}
            />
          ) : (
            <span className="text-muted-foreground">
              <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
                <Message message="admin.readers.icon_unset" />
              </Suspense>
            </span>
          )}
        </dd>

        <dt className={labelClassName}>
          <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
            <Message message="admin.readers.columns.name" />
          </Suspense>
        </dt>
        <dd className={valueClassName}>
          {reader.name || (
            <span className="text-muted-foreground">
              <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
                <Message message="admin.readers.name_unset" />
              </Suspense>
            </span>
          )}
        </dd>

        <dt className={labelClassName}>
          <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
            <Message message="admin.readers.public_id" />
          </Suspense>
        </dt>
        <dd className={valueClassName}>
          <Identifier.Root>
            <Identifier.Value>{reader.publicId}</Identifier.Value>
            <Identifier.Copy
              aria-label={t("admin.readers.copy_public_id")}
              value={reader.publicId}
            />
          </Identifier.Root>
        </dd>

        <dt className={labelClassName}>
          <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
            <Message message="admin.readers.columns.email" />
          </Suspense>
        </dt>
        <dd className={valueClassName}>{reader.email}</dd>

        <dt className={labelClassName}>
          <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
            <Message message="admin.readers.columns.status" />
          </Suspense>
        </dt>
        <dd className={cn(valueClassName, "flex flex-wrap items-center gap-2")}>
          <StatusChip status={readerStatusTone(reader.status)}>
            <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
              <ReaderStatusMessage status={reader.status} />
            </Suspense>
          </StatusChip>
          {reader.role ? (
            <Badge tone="info">
              {await getTenantRoleLabel(reader.role, locale)}
            </Badge>
          ) : null}
        </dd>

        <dt className={labelClassName}>
          <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
            <Message message="admin.readers.columns.created_at" />
          </Suspense>
        </dt>
        <dd className={cn(valueClassName, "tabular-nums")}>
          {formatDate(reader.createdAt, {
            fallback: MISSING_VALUE,
            locale,
            timeZone,
          })}
        </dd>

        <dt className={labelClassName}>
          <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
            <Message message="admin.readers.email_verified" />
          </Suspense>
        </dt>
        <dd className={valueClassName}>
          <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
            {reader.emailVerifiedAt ? (
              <Message
                message="admin.readers.email_verified_at"
                values={{
                  at: formatDateTime(reader.emailVerifiedAt, {
                    locale,
                    timeZone,
                  }),
                }}
              />
            ) : (
              <Message message="admin.readers.email_unverified" />
            )}
          </Suspense>
        </dd>

        <dt className={labelClassName}>
          <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
            <Message message="admin.readers.birth_date" />
          </Suspense>
        </dt>
        <dd className={cn(valueClassName, "flex flex-wrap items-center gap-3")}>
          {reader.birthDate ? (
            <span className="tabular-nums">
              {formatPlainDate(reader.birthDate, { locale })}
            </span>
          ) : (
            <span className="text-muted-foreground">
              <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
                <Message message="admin.readers.birth_date_not_recorded" />
              </Suspense>
            </span>
          )}
          <ChangeBirthDateButton
            birthDate={reader.birthDate}
            name={reader.name || reader.email}
            publicId={reader.publicId}
            readerId={reader.id}
            tenantId={tenantId}
          />
        </dd>

        <dt className={labelClassName}>
          <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
            <Message message="admin.readers.mfa" />
          </Suspense>
        </dt>
        <dd className={cn(valueClassName, "flex flex-wrap items-center gap-3")}>
          <ReaderMfa
            ownAccount={ownAccount}
            reader={reader}
            tenantId={tenantId}
          />
        </dd>
      </dl>
    </ConsoleSection.Root>
  );
};
