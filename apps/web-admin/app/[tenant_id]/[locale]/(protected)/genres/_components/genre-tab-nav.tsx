import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import * as GroupNav from "#components/group-nav";
import { Message } from "#components/message";
import { getMessages } from "#lib/get-messages";

interface GenreTabNavProps {
  current: "basic" | "eye-catch";
  genreId: string;
}

export const GenreTabNav = async ({ current, genreId }: GenreTabNavProps) => {
  const t = await getMessages();

  return (
    <GroupNav.Root aria-label={t("admin.genres.tabs_aria")}>
      <GroupNav.Link
        current={current === "basic"}
        href={`/genres/${genreId}`}
        size="md"
      >
        <Suspense fallback={<SkeletonLine className="h-5 w-28" />}>
          <Message message="admin.genres.basic_tab" />
        </Suspense>
      </GroupNav.Link>
      <GroupNav.Link
        current={current === "eye-catch"}
        href={`/genres/${genreId}?tab=eye-catch`}
        size="md"
      >
        <Suspense fallback={<SkeletonLine className="h-5 w-24" />}>
          <Message message="admin.genres.eye_catch_tab" />
        </Suspense>
      </GroupNav.Link>
    </GroupNav.Root>
  );
};
