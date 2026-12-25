import { SkeletonButton } from "@publira/ui-components/skeleton";
import { encodePath } from "@publira/utils";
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
      <Suspense fallback={<SkeletonButton className="w-36" />}>
        <GroupNav.Link
          current={current === "basic"}
          href={encodePath("series", seriesId)}
          size="md"
        >
          <Message message="admin.series.basic_tab" />
        </GroupNav.Link>
      </Suspense>
      <Suspense fallback={<SkeletonButton className="w-32" />}>
        <GroupNav.Link
          current={current === "eye-catch"}
          href={`${encodePath("series", seriesId)}?tab=eye-catch`}
          size="md"
        >
          <Message message="admin.series.eye_catch_tab" />
        </GroupNav.Link>
      </Suspense>
      <Suspense fallback={<SkeletonButton className="w-24" />}>
        <GroupNav.Link
          current={current === "volumes"}
          href={encodePath("series", seriesId, "volumes")}
          size="md"
        >
          <Message message="admin.series.volumes_tab" />
        </GroupNav.Link>
      </Suspense>
    </GroupNav.Root>
  );
};
