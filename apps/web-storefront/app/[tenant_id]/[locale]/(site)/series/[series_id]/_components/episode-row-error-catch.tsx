"use client";

import { catchError } from "next/error";
import type { ReactNode } from "react";

/**
 * Stands `fallback` in for what one row says about the reader — its read mark
 * or marker, or what opens the episode to them — when the read behind it
 * throws, so the failure costs that alone and leaves the row, and the rest of
 * the episode list, in place.
 */
export const EpisodeRowErrorCatch = catchError(
  ({ fallback }: { fallback: ReactNode }) => fallback
);
