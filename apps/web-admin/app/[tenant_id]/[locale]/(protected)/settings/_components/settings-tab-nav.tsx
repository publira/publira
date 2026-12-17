import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import * as GroupNav from "#components/group-nav";
import { Message } from "#components/message";
import { getMessages } from "#lib/get-messages";

interface SettingsTabNavProps {
  current: "basic" | "policy" | "reader-icons";
}

export const SettingsTabNav = async ({ current }: SettingsTabNavProps) => {
  const t = await getMessages();

  return (
    <GroupNav.Root aria-label={t("admin.settings.tabs_aria")}>
      <GroupNav.Link current={current === "basic"} href="/settings" size="md">
        <Suspense fallback={<SkeletonLine className="h-5 w-16" />}>
          <Message message="admin.settings.tabs.basic" />
        </Suspense>
      </GroupNav.Link>
      <GroupNav.Link
        current={current === "policy"}
        href="/settings/policy"
        size="md"
      >
        <Suspense fallback={<SkeletonLine className="h-5 w-32" />}>
          <Message message="admin.settings.tabs.policy" />
        </Suspense>
      </GroupNav.Link>
      <GroupNav.Link
        current={current === "reader-icons"}
        href="/settings/reader-icons"
        size="md"
      >
        <Suspense fallback={<SkeletonLine className="h-5 w-24" />}>
          <Message message="admin.settings.tabs.reader_icons" />
        </Suspense>
      </GroupNav.Link>
    </GroupNav.Root>
  );
};
