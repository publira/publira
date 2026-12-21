import { SkeletonButton } from "@publira/ui-components/skeleton";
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
      <Suspense fallback={<SkeletonButton className="w-24" />}>
        <GroupNav.Link current={current === "basic"} href="/settings" size="md">
          <Message message="admin.settings.tabs.basic" />
        </GroupNav.Link>
      </Suspense>
      <Suspense fallback={<SkeletonButton className="w-40" />}>
        <GroupNav.Link
          current={current === "policy"}
          href="/settings/policy"
          size="md"
        >
          <Message message="admin.settings.tabs.policy" />
        </GroupNav.Link>
      </Suspense>
      <Suspense fallback={<SkeletonButton className="w-32" />}>
        <GroupNav.Link
          current={current === "reader-icons"}
          href="/settings/reader-icons"
          size="md"
        >
          <Message message="admin.settings.tabs.reader_icons" />
        </GroupNav.Link>
      </Suspense>
    </GroupNav.Root>
  );
};
