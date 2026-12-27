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
import type { OperatorProofOptions } from "#lib/operator-proof";
import { getPlatformDisplayTimeZone } from "#lib/platform-settings";
import { SIGN_IN_PROVIDER_NAMES } from "#lib/sign-in-provider";
import type { SignInProvider } from "#lib/sign-in-provider";

import { startLinkAction } from "../_lib/identity-actions";
import { UnlinkAccountDialog } from "./unlink-account-dialog";

const LinkedAt = async ({ linkedAt }: { linkedAt: string }) => {
  const [locale, timeZone] = await Promise.all([
    getLocale(),
    getPlatformDisplayTimeZone(),
  ]);

  return (
    <Message
      message="platform.settings.linked.linked_at"
      values={{ date: formatDate(linkedAt, { locale, timeZone }) }}
    />
  );
};

const LinkButton = async ({ provider }: { provider: SignInProvider }) => {
  const t = await getMessages();

  return (
    <Button
      aria-label={t("platform.settings.linked.link_aria", {
        provider: SIGN_IN_PROVIDER_NAMES[provider],
      })}
      type="submit"
      variant="outline"
    >
      <Message message="platform.settings.linked.link" />
    </Button>
  );
};

/** One provider: the operator's account of it, or the way to link one. */
export const LinkedAccountRow = ({
  identity,
  isOnlySignInMethod,
  proof,
  provider,
}: {
  identity: LinkedIdentity | undefined;
  /** Whether the operator has nothing else to sign in with. */
  isOnlySignInMethod: boolean;
  proof: OperatorProofOptions;
  provider: SignInProvider;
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
          {identity?.linkedAt ? (
            <LinkedAt linkedAt={identity.linkedAt} />
          ) : null}
          {identity ? null : (
            <Message message="platform.settings.linked.not_linked" />
          )}
        </Suspense>
      </p>
      {identity && isOnlySignInMethod ? (
        <p className="text-xs text-muted-foreground">
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="platform.settings.linked.errors.last_method" />
          </Suspense>
        </p>
      ) : null}
    </div>
    {identity ? null : (
      <form action={startLinkAction}>
        <input name="provider" type="hidden" value={provider} />
        <Suspense fallback={<SkeletonButton className="w-20" />}>
          <LinkButton provider={provider} />
        </Suspense>
      </form>
    )}
    {identity && !isOnlySignInMethod ? (
      <UnlinkAccountDialog proof={proof} target={provider} />
    ) : null}
  </li>
);

/** The section and its heading, around the provider accounts the operator can sign in with. */
export const LinkedAccountsCard = ({ children }: { children: ReactNode }) => (
  <ConsoleSection.Root>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
            <Message message="platform.settings.linked.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="platform.settings.linked.description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    {children}
  </ConsoleSection.Root>
);
