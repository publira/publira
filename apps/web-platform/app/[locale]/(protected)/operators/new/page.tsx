import * as ConsolePage from "@publira/layouts/admin/console-page";
import { LinkButton } from "@publira/ui-components/button";
import { FormMessage } from "@publira/ui-components/form-message";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { ConsoleHelpLink } from "#components/console-help-link";
import { Message } from "#components/message";
import { verifyPlatformSession } from "#lib/auth-session";
import { getMessages } from "#lib/get-messages";
import { isPlatformSuperAdmin } from "#lib/roles";

import { CreateOperatorForm } from "./_components/create-operator-form";

export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getMessages();

  return { title: t("platform.operators.add_title") };
};

const OperatorNewContent = async () => {
  const { role } = await verifyPlatformSession();

  if (!isPlatformSuperAdmin(role)) {
    return (
      <FormMessage variant="info">
        <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
          <Message message="platform.operators.add_super_admin_only" />
        </Suspense>
      </FormMessage>
    );
  }

  return <CreateOperatorForm />;
};

const OperatorNewPage = () => (
  <ConsolePage.Root>
    <ConsolePage.Header>
      <ConsolePage.Heading>
        <ConsolePage.TitleRow>
          <ConsolePage.Title>
            <Suspense fallback={<SkeletonLine className="h-8 w-44" />}>
              <Message message="platform.operators.add_title" />
            </Suspense>
          </ConsolePage.Title>
          <Suspense fallback={<SkeletonButton size="icon" />}>
            <ConsoleHelpLink href="/operations/platform-console#adding-an-operator">
              <Message message="platform.operators.add_title" />
            </ConsoleHelpLink>
          </Suspense>
        </ConsolePage.TitleRow>
        <ConsolePage.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-96" />}>
            <Message message="platform.operators.add_description" />
          </Suspense>
        </ConsolePage.Description>
      </ConsolePage.Heading>
      <ConsolePage.Actions>
        <Suspense fallback={<SkeletonButton className="w-32" />}>
          <LinkButton render={<Link href="/operators" />} variant="outline">
            <Message message="platform.common.back_to_list" />
          </LinkButton>
        </Suspense>
      </ConsolePage.Actions>
    </ConsolePage.Header>
    <ConsolePage.Content>
      <Suspense fallback={<Skeleton className="h-48 w-full" />}>
        <OperatorNewContent />
      </Suspense>
    </ConsolePage.Content>
  </ConsolePage.Root>
);

export default OperatorNewPage;
