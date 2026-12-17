import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import * as GroupNav from "#components/group-nav";
import { Message } from "#components/message";
import { getMessages } from "#lib/get-messages";

interface SeriesTabNavProps {
  current: "basic" | "eye-catch" | "volumes";
  seriesId: string;
}

export const SeriesTabNav = async ({
  current,
  seriesId,
}: SeriesTabNavProps) => {
  const t = await getMessages();

  return (
    <GroupNav.Root aria-label={t("admin.series.tabs_aria")}>
      <GroupNav.Link
        current={current === "basic"}
        href={`/series/${seriesId}`}
        size="md"
      >
        <Suspense fallback={<SkeletonLine className="h-5 w-28" />}>
          <Message message="admin.series.basic_tab" />
        </Suspense>
      </GroupNav.Link>
      <GroupNav.Link
        current={current === "eye-catch"}
        href={`/series/${seriesId}?tab=eye-catch`}
        size="md"
      >
        <Suspense fallback={<SkeletonLine className="h-5 w-24" />}>
          <Message message="admin.series.eye_catch_tab" />
        </Suspense>
      </GroupNav.Link>
      <GroupNav.Link
        current={current === "volumes"}
        href={`/series/${seriesId}/volumes`}
        size="md"
      >
        <Suspense fallback={<SkeletonLine className="h-5 w-16" />}>
          <Message message="admin.series.volumes_tab" />
        </Suspense>
      </GroupNav.Link>
    </GroupNav.Root>
  );
};
