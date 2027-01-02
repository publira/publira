"use client";

import { catchError } from "next/error";
import type { ReactNode } from "react";

/**
 * Stands `fallback` in for what an episode's row, or the line under its title,
 * says about the reader — its read mark or marker, or what opens the episode to
 * them — when the read behind it throws, so the failure costs that alone and
 * leaves the rest of the page in place.
 */
export const EpisodeRowErrorCatch = catchError(
  ({ fallback }: { fallback: ReactNode }) => fallback
);
