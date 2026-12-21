"use client";

import type { DragEndEvent } from "@dnd-kit/react";
import { Badge } from "@publira/ui-components/badge";
import { LinkButton } from "@publira/ui-components/button";
import { Checkbox } from "@publira/ui-components/checkbox";
import * as Toast from "@publira/ui-components/toast";
import { cn, formatDateTime } from "@publira/utils";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useOptimistic, useTransition } from "react";
import type { ReactNode } from "react";

import { useAdminLocale } from "#components/admin-locale-context";
import { ClientMessage, useClientMessages } from "#components/client-message";
import * as Sortable from "#components/sortable-list";
import type { EpisodeItem } from "#lib/episode";
import { pendingEpisodeReviewState } from "#lib/episode-review-state";
import { DEFAULT_SURFACE_AVAILABILITY } from "#lib/surface-availability";
import type { SurfaceAvailabilityValue } from "#lib/surface-availability";
import { useTenantId } from "#lib/use-tenant-id";

import { EpisodeAvailabilityBadge } from "./episode-availability-badge";
import {
  selectionCheckboxProps,
  useEpisodeSelection,
} from "./episode-selection";
import { EpisodeStatusPrice } from "./episode-status-price";

interface EpisodesSortableListProps {
  /**
   * Whether the operator may write the episodes. Without it the list is the
   * episodes in their order, neither reordered nor picked for a bulk action,
   * and each row offers only to view its episode.
   */
  canEdit: boolean;
  /**
   * The currency each episode's price is shown in, the tenant's. `null` when
   * it could not be read, and no price is shown.
   */
  currency: string | null;
  /** The series the reorder is sent for. */
  seriesId: string;
  /** The series as the URL names it, for the links to each episode. */
  seriesPublicId: string;
  /**
   * What the series is shown on, which bounds every episode. Absent when that
   * read failed, and each row is then marked by its own value alone.
   */
  seriesAvailability?: SurfaceAvailabilityValue;
  episodes: EpisodeItem[];
  reorderAction: (
    formData: FormData
  ) => Promise<{ ok: boolean; message?: string }>;
  /** Whether the tenant requires review, which is when a row is marked by it. */
  reviewRequired: boolean;
  timeZone: string;
}

const episodeId = (episode: EpisodeItem): string => episode.id;

/** What a scheduled episode waits on in review, if anything. */
const EpisodeReviewStateBadge = ({
  state,
}: {
  state: "in_review" | "returned" | undefined;
}) => {
  if (state === "in_review") {
    return (
      <Badge tone="info" variant="outline">
        <ClientMessage message="admin.series.episodes.review.state_in_review" />
      </Badge>
    );
  }

  if (state === "returned") {
    return (
      <Badge tone="warning" variant="outline">
        <ClientMessage message="admin.series.episodes.review.state_returned" />
      </Badge>
    );
  }

  return null;
};

/** A row of either list, so a read-only list looks the same as a sortable one. */
const ROW_CLASS_NAME = cn(
  "flex items-center justify-between gap-3 border border-border bg-background px-4 py-3"
);

interface EpisodeSummaryProps {
  currency: string | null;
  episode: EpisodeItem;
  reviewRequired: boolean;
  seriesAvailability: SurfaceAvailabilityValue;
  timeZone: string;
}

/**
 * What a row says of its episode: its position and title, what it is shown
 * on, its status and price, and what it waits on.
 */
const EpisodeSummary = ({
  currency,
  episode,
  reviewRequired,
  seriesAvailability,
  timeZone,
}: EpisodeSummaryProps) => {
  const locale = useAdminLocale();

  return (
    <div className="grid flex-1 gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-medium">
          {episode.orderIndex}. {episode.title}
        </p>
        <EpisodeAvailabilityBadge
          override={episode.availability}
          seriesAvailability={seriesAvailability}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-xs text-muted-foreground">
          <EpisodeStatusPrice
            currency={currency}
            price={episode.price}
            status={episode.status}
          />
        </p>
        <EpisodeReviewStateBadge
          state={pendingEpisodeReviewState(episode, reviewRequired)}
        />
        {/* A free episode opens its whole body, whatever count it holds. */}
        {episode.price > 0 && episode.previewPageCount > 0 ? (
          <Badge tone="muted" variant="outline">
            <ClientMessage
              message="admin.series.episodes.preview_page_count_mark"
              values={{ count: episode.previewPageCount }}
            />
          </Badge>
        ) : null}
      </div>
      {episode.status === "scheduled" && episode.scheduledAt ? (
        <p className="text-xs text-yellow-600 dark:text-yellow-400">
          <ClientMessage
            message="admin.series.episodes.scheduled_at"
            values={{
              date: formatDateTime(episode.scheduledAt, {
                locale,
                timeZone,
              }),
            }}
          />
        </p>
      ) : null}
    </div>
  );
};

/** The link that opens the episode, named by what the operator may do there. */
const EpisodeLink = ({
  children,
  episode,
  seriesPublicId,
}: {
  children: ReactNode;
  episode: EpisodeItem;
  seriesPublicId: string;
}) => (
  <div className="flex items-center gap-2">
    <LinkButton
      render={
        <Link href={`/series/${seriesPublicId}/episodes/${episode.publicId}`} />
      }
      variant="outline"
    >
      {children}
    </LinkButton>
  </div>
);

export const EpisodesSortableList = ({
  canEdit,
  currency,
  seriesId,
  seriesPublicId,
  seriesAvailability = DEFAULT_SURFACE_AVAILABILITY,
  episodes,
  reorderAction,
  reviewRequired,
  timeZone,
}: EpisodesSortableListProps) => {
  const t = useClientMessages();
  const tenantId = useTenantId();
  const { selectedIds, selectMany, toggle } = useEpisodeSelection();
  const router = useRouter();
  const { add } = Toast.useManager();
  const [isPending, startTransition] = useTransition();

  const [optimisticItems, setOptimisticItems] = useOptimistic(
    episodes,
    (_currentItems, nextItems: EpisodeItem[]) => nextItems
  );

  const pageIds = optimisticItems.map(episodeId);
  const selectedOnPage = pageIds.filter((id) => selectedIds.has(id));

  const allOnPageSelected =
    pageIds.length > 0 && selectedOnPage.length === pageIds.length;

  const someOnPageSelected = selectedOnPage.length > 0 && !allOnPageSelected;

  const submitReorder = useCallback(
    async (currentItems: EpisodeItem[], nextItems: EpisodeItem[]) => {
      const formData = new FormData();
      formData.set("tenant_id", tenantId);
      formData.set("series_id", seriesId);
      // Both orders go up: the server merges the new one into the series, and
      // refuses when the series no longer matches the old one.
      formData.set(
        "current_episode_ids",
        JSON.stringify(currentItems.map(episodeId))
      );
      formData.set(
        "ordered_episode_ids",
        JSON.stringify(nextItems.map(episodeId))
      );

      try {
        const result = await reorderAction(formData);

        if (!result.ok) {
          add({
            title: result.message ?? t("admin.series.episodes.reorder_error"),
            type: "error",
          });
          router.refresh();

          return;
        }

        add({
          title: t("admin.series.episodes.reordered"),
          type: "success",
        });
        router.refresh();
      } catch {
        add({
          title: t("admin.series.episodes.reorder_error"),
          type: "error",
        });
        router.refresh();
      }
    },
    [add, t, reorderAction, router, seriesId, tenantId]
  );

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const currentItems = optimisticItems;
      const movedItems = Sortable.withItemMoved(currentItems, episodeId, event);

      if (movedItems === currentItems) {
        return;
      }

      // A drag permutes the rows of this page only, so the page's own order
      // indexes are handed back out in ascending slot order. Numbering from 1
      // would be wrong on every page but the first.
      const pageOrderIndexes = currentItems
        .map((item) => item.orderIndex)
        .toSorted((left, right) => left - right);

      const nextItems = movedItems.map((item, index) => ({
        ...item,
        orderIndex: pageOrderIndexes[index] ?? item.orderIndex,
      }));

      startTransition(async () => {
        setOptimisticItems(nextItems);
        // The pre-drag order goes up as well, so a stale page is refused
        // instead of merged.
        await submitReorder(currentItems, nextItems);
      });
    },
    [optimisticItems, setOptimisticItems, startTransition, submitReorder]
  );

  // A row is a draggable only where it can be moved: dnd-kit makes a row with
  // no handle its own activator, and a disabled one carries `aria-disabled`,
  // which closes the link inside it to assistive technology.
  if (!canEdit) {
    return (
      <ul
        aria-label={t("admin.series.episodes.list_title")}
        className="grid gap-3"
      >
        {episodes.map((episode) => (
          <li className={ROW_CLASS_NAME} key={episode.id}>
            <EpisodeSummary
              currency={currency}
              episode={episode}
              reviewRequired={reviewRequired}
              seriesAvailability={seriesAvailability}
              timeZone={timeZone}
            />
            <EpisodeLink episode={episode} seriesPublicId={seriesPublicId}>
              <ClientMessage message="admin.common.view_action" />
            </EpisodeLink>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="grid gap-3">
      <div className="flex items-center gap-2">
        <Checkbox
          {...selectionCheckboxProps(allOnPageSelected, someOnPageSelected)}
          id="episode-select-page"
          onCheckedChange={(checked) => {
            selectMany(pageIds, checked);
          }}
        />
        <label
          className="text-xs text-muted-foreground"
          htmlFor="episode-select-page"
        >
          {t("admin.series.episodes.select_page")}
        </label>
      </div>
      <Sortable.Root
        aria-label={t("admin.series.episodes.list_title")}
        className="grid gap-3"
        onDragEnd={handleDragEnd}
      >
        {optimisticItems.map((episode, index) => (
          <Sortable.Item
            className={ROW_CLASS_NAME}
            disabled={isPending}
            id={episode.id}
            index={index}
            key={episode.id}
            label={episode.title}
          >
            <Checkbox
              aria-label={t("admin.series.episodes.select_episode", {
                title: episode.title,
              })}
              checked={selectedIds.has(episode.id)}
              onCheckedChange={(checked) => {
                toggle(episode.id, checked);
              }}
            />
            <Sortable.ItemHandle>
              <ClientMessage
                message="admin.series.episodes.reorder_action"
                values={{ title: episode.title }}
              />
            </Sortable.ItemHandle>
            <EpisodeSummary
              currency={currency}
              episode={episode}
              reviewRequired={reviewRequired}
              seriesAvailability={seriesAvailability}
              timeZone={timeZone}
            />
            <EpisodeLink episode={episode} seriesPublicId={seriesPublicId}>
              <ClientMessage message="admin.series.episodes.edit_action" />
            </EpisodeLink>
          </Sortable.Item>
        ))}
      </Sortable.Root>
    </div>
  );
};
