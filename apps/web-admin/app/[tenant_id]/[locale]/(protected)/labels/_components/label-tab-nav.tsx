import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import * as GroupNav from "#components/group-nav";
import { Message } from "#components/message";
import { getMessages } from "#lib/get-messages";

interface LabelTabNavProps {
  current: "basic" | "eye-catch";
  labelId: string;
}

export const LabelTabNav = async ({ current, labelId }: LabelTabNavProps) => {
  const t = await getMessages();

  return (
    <GroupNav.Root aria-label={t("admin.labels.tabs_aria")}>
      <GroupNav.Link
        current={current === "basic"}
        href={`/labels/${labelId}`}
        size="md"
      >
        <Suspense fallback={<SkeletonLine className="h-5 w-28" />}>
          <Message message="admin.labels.basic_tab" />
        </Suspense>
      </GroupNav.Link>
      <GroupNav.Link
        current={current === "eye-catch"}
        href={`/labels/${labelId}?tab=eye-catch`}
        size="md"
      >
        <Suspense fallback={<SkeletonLine className="h-5 w-24" />}>
          <Message message="admin.labels.eye_catch_tab" />
        </Suspense>
      </GroupNav.Link>
    </GroupNav.Root>
  );
};
