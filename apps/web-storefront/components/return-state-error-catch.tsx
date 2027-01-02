"use client";

import { catchError } from "next/error";
import type { ReactNode } from "react";

/**
 * Stands `fallback` in for what a return notice says of the payment when the
 * read behind it throws: the notice then says the payment is being confirmed,
 * which holds whether or not it is recorded, and the page around it stays.
 */
export const ReturnStateErrorCatch = catchError(
  ({ fallback }: { fallback: ReactNode }) => fallback
);
