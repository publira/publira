import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { Button } from "@publira/ui-components/button";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { formatDate } from "@publira/utils";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { Message } from "#components/message";
import { getMessages } from "#lib/get-messages";
import type { LinkedIdentity } from "#lib/identities";
import { getLocale } from "#lib/locale";
import { SIGN_IN_PROVIDER_NAMES } from "#lib/sign-in-provider";
import type { ConsoleSignInProvider } from "#lib/sign-in-provider";
import { getTenantDisplayTimeZone } from "#lib/tenant-timezone";

import { startLinkAction } from "../_lib/identity-actions";

const LinkedAt = async ({
  linkedAt,
  tenantId,
}: {
  linkedAt: string;
  tenantId: string;
}) => {
  const [locale, timeZone] = await Promise.all([
    getLocale(),
    getTenantDisplayTimeZone(tenantId),
  ]);

  return (
    <Message
      message="admin.settings.linked.linked_at"
      values={{ date: formatDate(linkedAt, { locale, timeZone }) }}
    />
  );
};

const LinkState = ({
  identity,
  tenantId,
}: {
  identity: LinkedIdentity | undefined;
  tenantId: string;
}) => {
  if (!identity) {
    return <Message message="admin.settings.linked.not_linked" />;
  }

  return identity.consoleLinkedAt ? (
    <LinkedAt linkedAt={identity.consoleLinkedAt} tenantId={tenantId} />
  ) : (
    <Message message="admin.settings.linked.site_only" />
  );
};

const LinkButton = async ({
  provider,
}: {
  provider: ConsoleSignInProvider;
}) => {
  const t = await getMessages();

  return (
    <Button
      aria-label={t("admin.settings.linked.link_aria", {
        provider: SIGN_IN_PROVIDER_NAMES[provider],
      })}
      type="submit"
      variant="outline"
    >
      <Message message="admin.settings.linked.link" />
    </Button>
  );
};

/**
 * One provider: the operator's account of it, and the way to link one while
 * none signs them in to the console. An account linked on the site alone does
 * not, so it keeps the button.
 */
export const LinkedAccountRow = ({
  identity,
  provider,
  tenantId,
}: {
  identity: LinkedIdentity | undefined;
  provider: ConsoleSignInProvider;
  tenantId: string;
}) => (
  <li className="flex flex-wrap items-center justify-between gap-3 py-3">
    <div className="grid min-w-0 gap-1">
      <p className="text-sm font-medium text-foreground">
        {SIGN_IN_PROVIDER_NAMES[provider]}
      </p>
      {identity?.email ? (
        <p className="text-sm break-all text-foreground">{identity.email}</p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
          <LinkState identity={identity} tenantId={tenantId} />
        </Suspense>
      </p>
    </div>
    {identity?.consoleLinkedAt ? null : (
      <form action={startLinkAction}>
        <input name="tenant_id" type="hidden" value={tenantId} />
        <input name="provider" type="hidden" value={provider} />
        <Suspense fallback={<SkeletonButton className="w-20" />}>
          <LinkButton provider={provider} />
        </Suspense>
      </form>
    )}
  </li>
);

/** The section and its heading, around the provider accounts of the operator. */
export const LinkedAccountsCard = ({ children }: { children: ReactNode }) => (
  <ConsoleSection.Root>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
            <Message message="admin.settings.linked.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="admin.settings.linked.description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    {children}
  </ConsoleSection.Root>
);
