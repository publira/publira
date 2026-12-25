import { SkeletonButton } from "@publira/ui-components/skeleton";
import { encodePath } from "@publira/utils";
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
      <Suspense fallback={<SkeletonButton className="w-36" />}>
        <GroupNav.Link
          current={current === "basic"}
          href={encodePath("genres", genreId)}
          size="md"
        >
          <Message message="admin.genres.basic_tab" />
        </GroupNav.Link>
      </Suspense>
      <Suspense fallback={<SkeletonButton className="w-32" />}>
        <GroupNav.Link
          current={current === "eye-catch"}
          href={`${encodePath("genres", genreId)}?tab=eye-catch`}
          size="md"
        >
          <Message message="admin.genres.eye_catch_tab" />
        </GroupNav.Link>
      </Suspense>
    </GroupNav.Root>
  );
};
