"use client";

import { catchError } from "next/error";
import type { ReactNode } from "react";

/**
 * Stands `fallback` in for one row's read mark or marker when the reader's
 * progress read throws, so the failure costs the decoration and leaves the
 * row, and the rest of the episode list, in place.
 */
export const EpisodeReadStateErrorCatch = catchError(
  ({ fallback }: { fallback: ReactNode }) => fallback
);
