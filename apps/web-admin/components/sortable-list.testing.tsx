import type { DragEndEvent } from "@dnd-kit/react";
import { act } from "@testing-library/react";
import { useLayoutEffect } from "react";
import type { ReactNode } from "react";
import { vi } from "vitest";

/** The drop handler of the list on screen. */
let handleDrop: ((event: DragEndEvent) => void) | null = null;

/**
 * Stands in for `@dnd-kit/react`'s own. dnd-kit measures the rows it sorts,
 * which jsdom cannot do, so the list's drop handler is left for
 * {@link dropOver} to call. Dragging itself is covered by the e2e suite.
 */
export const DragDropProvider = ({
  children,
  onDragEnd,
}: {
  children: ReactNode;
  onDragEnd: (event: DragEndEvent) => void;
}) => {
  useLayoutEffect(() => {
    handleDrop = onDragEnd;

    return () => {
      handleDrop = null;
    };
  }, [onDragEnd]);

  return children;
};

/** Stands in for `@dnd-kit/react/sortable`'s own, beside {@link DragDropProvider}. */
export const useSortable = vi.fn(() => ({
  handleRef: vi.fn(),
  isDragging: false,
  ref: vi.fn(),
}));

/** The end of a drag that let the row `sourceId` go over the row `targetId`. */
export const dropEvent = (
  sourceId: string,
  targetId: string,
  { canceled = false }: { canceled?: boolean } = {}
): DragEndEvent =>
  // SAFETY: a list hands the event to `move` alone, which reads nothing else of
  // it for rows that carry no index of their own.
  ({
    operation: {
      canceled,
      source: { id: sourceId },
      target: { id: targetId },
    },
  }) as DragEndEvent;

/** Drops the row `sourceId` names over the one `targetId` names. */
export const dropOver = async (sourceId: string, targetId: string) => {
  const drop = handleDrop;

  if (!drop) {
    throw new Error("No reorderable list is on screen.");
  }

  await act(() => {
    drop(dropEvent(sourceId, targetId));
  });
};
