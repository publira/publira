import { SkeletonButton } from "@publira/ui-components/skeleton";
import { encodePath } from "@publira/utils";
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
  const episodePath = encodePath("series", seriesId, "episodes", episodeId);

  return (
    <GroupNav.Root aria-label={t("admin.series.episodes.tabs_aria")}>
      <Suspense fallback={<SkeletonButton className="w-36" />}>
        <GroupNav.Link
          current={current === "basic"}
          href={episodePath}
          size="md"
        >
          <Message message="admin.series.episodes.basic_tab" />
        </GroupNav.Link>
      </Suspense>
      <Suspense fallback={<SkeletonButton className="w-32" />}>
        <GroupNav.Link
          current={current === "eye-catch"}
          href={`${episodePath}?tab=eye-catch`}
          size="md"
        >
          <Message message="admin.series.episodes.eye_catch_tab" />
        </GroupNav.Link>
      </Suspense>
    </GroupNav.Root>
  );
};
