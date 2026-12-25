import { SkeletonButton } from "@publira/ui-components/skeleton";
import { encodePath } from "@publira/utils";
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
      <Suspense fallback={<SkeletonButton className="w-36" />}>
        <GroupNav.Link
          current={current === "basic"}
          href={encodePath("labels", labelId)}
          size="md"
        >
          <Message message="admin.labels.basic_tab" />
        </GroupNav.Link>
      </Suspense>
      <Suspense fallback={<SkeletonButton className="w-32" />}>
        <GroupNav.Link
          current={current === "eye-catch"}
          href={`${encodePath("labels", labelId)}?tab=eye-catch`}
          size="md"
        >
          <Message message="admin.labels.eye_catch_tab" />
        </GroupNav.Link>
      </Suspense>
    </GroupNav.Root>
  );
};
