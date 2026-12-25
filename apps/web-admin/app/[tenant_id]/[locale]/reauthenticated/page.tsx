import * as AuthScreen from "@publira/layouts/auth-screen";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import type { Metadata } from "next";
import { Suspense } from "react";

import { AuthScreenTenantName } from "#components/auth-screen-tenant-name";
import { ConsoleHelpLink } from "#components/console-help-link";
import { Message } from "#components/message";
import { getMessages } from "#lib/get-messages";
import { reauthenticationReportSchema } from "#lib/reauthentication-channel";

import { ReportOutcome } from "./_components/report-outcome";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("admin.reauthentication.title") };
};

const Outcome = async ({
  searchParams,
}: {
  searchParams: PageProps<"/[tenant_id]/[locale]/reauthenticated">["searchParams"];
}) => {
  const report = reauthenticationReportSchema.safeParse(await searchParams);

  const confirmed = report.success && report.data.outcome === "confirmed";

  return (
    <AuthScreen.Text>
      {report.success ? <ReportOutcome {...report.data} /> : null}
      <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
        {confirmed ? (
          <Message message="admin.reauthentication.window.confirmed" />
        ) : (
          <Message message="admin.reauthentication.window.unconfirmed" />
        )}
      </Suspense>
    </AuthScreen.Text>
  );
};

/** Where a sign-in made to confirm the operator ends, in the window it was made in. */
const ReauthenticatedPage = ({
  searchParams,
}: PageProps<"/[tenant_id]/[locale]/reauthenticated">) => (
  <AuthScreen.Root>
    <AuthScreen.Main>
      <AuthScreen.Header>
        <AuthScreen.TitleRow>
          <AuthScreen.Title>
            <Suspense fallback={<SkeletonLine className="h-7 w-40" />}>
              <AuthScreenTenantName />
            </Suspense>
          </AuthScreen.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/console/setup/your-account#confirming-its-you">
              <Message message="admin.reauthentication.title" />
            </ConsoleHelpLink>
          </Suspense>
        </AuthScreen.TitleRow>
        <AuthScreen.Tagline>
          <Suspense fallback={<SkeletonLine className="h-4 w-44" />}>
            <Message message="admin.reauthentication.title" />
          </Suspense>
        </AuthScreen.Tagline>
      </AuthScreen.Header>
      <AuthScreen.Body>
        <Suspense fallback={<Skeleton className="h-5 w-full" />}>
          <Outcome searchParams={searchParams} />
        </Suspense>
      </AuthScreen.Body>
    </AuthScreen.Main>
  </AuthScreen.Root>
);

export default ReauthenticatedPage;
