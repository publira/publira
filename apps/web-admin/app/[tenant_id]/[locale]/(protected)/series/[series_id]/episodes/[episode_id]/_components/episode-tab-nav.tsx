import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import * as GroupNav from "#components/group-nav";
import { Message } from "#components/message";
import { getMessages } from "#lib/get-messages";

interface EpisodeTabNavProps {
  current: "basic" | "eye-catch";
  episodeId: string;
  seriesId: string;
}

export const EpisodeTabNav = async ({
  current,
  episodeId,
  seriesId,
}: EpisodeTabNavProps) => {
  const t = await getMessages();
  const episodePath = `/series/${seriesId}/episodes/${episodeId}`;

  return (
    <GroupNav.Root aria-label={t("admin.series.episodes.tabs_aria")}>
      <GroupNav.Link current={current === "basic"} href={episodePath} size="md">
        <Suspense fallback={<SkeletonLine className="h-5 w-28" />}>
          <Message message="admin.series.episodes.basic_tab" />
        </Suspense>
      </GroupNav.Link>
      <GroupNav.Link
        current={current === "eye-catch"}
        href={`${episodePath}?tab=eye-catch`}
        size="md"
      >
        <Suspense fallback={<SkeletonLine className="h-5 w-24" />}>
          <Message message="admin.series.episodes.eye_catch_tab" />
        </Suspense>
      </GroupNav.Link>
    </GroupNav.Root>
  );
};
