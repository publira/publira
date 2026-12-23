"use client";

import { useRouter } from "next/navigation";
import {
  useEffect,
  useState,
  useSyncExternalStore,
  useTransition,
} from "react";
import type { JSX, ReactNode } from "react";

import { Button } from "../button/button";

/** Refreshes asked for at `intervalMs` before the wait starts doubling. */
const STEADY_REFRESHES = 12;

/** Refreshes after those, each waiting twice as long as the one before it. */
const BACKED_OFF_REFRESHES = 5;

const REFRESH_LIMIT = STEADY_REFRESHES + BACKED_OFF_REFRESHES;

/** How long to wait for the next refresh once `count` have been made. */
const refreshDelay = (count: number, intervalMs: number): number =>
  intervalMs * 2 ** Math.max(0, count + 1 - STEADY_REFRESHES);

export interface AutoRefreshProps {
  /** Shown once the refreshing has stopped: what says so, and the button. */
  children: ReactNode;
  /** The wait between refreshes until they back off, in milliseconds. */
  intervalMs: number;
}

const isTabVisible = (): boolean => document.visibilityState === "visible";

const isTabVisibleOnServer = (): boolean => false;

const subscribeToVisibility = (onChange: () => void) => {
  document.addEventListener("visibilitychange", onChange);

  return () => {
    document.removeEventListener("visibilitychange", onChange);
  };
};

/**
 * Re-renders the route while the tab is visible and work the screen shows is
 * unfinished, and stops after a while: work that is not finished by then may
 * be stuck behind something no refresh will change, and every refresh repeats
 * the route's uncached reads.
 */
export const AutoRefresh = ({
  children,
  intervalMs,
}: AutoRefreshProps): ReactNode => {
  const router = useRouter();

  const [count, setCount] = useState(0);

  const isVisible = useSyncExternalStore(
    subscribeToVisibility,
    isTabVisible,
    isTabVisibleOnServer
  );

  const isStopped = count === REFRESH_LIMIT;

  useEffect(() => {
    if (!isVisible || isStopped) {
      return;
    }

    const timer = setTimeout(
      () => {
        router.refresh();
        setCount((current) => current + 1);
      },
      refreshDelay(count, intervalMs)
    );

    return () => {
      clearTimeout(timer);
    };
  }, [count, intervalMs, isStopped, isVisible, router]);

  // What a hidden tab holds is as old as the moment it was hidden, so it is
  // refreshed as soon as it is shown rather than an interval later.
  useEffect(
    () =>
      subscribeToVisibility(() => {
        if (isTabVisible()) {
          router.refresh();
        }
      }),
    [router]
  );

  return isStopped ? children : null;
};

/** Refreshes the route once. Its children are its label. */
export const AutoRefreshButton = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  return (
    <Button
      disabled={isPending}
      focusableWhenDisabled
      onClick={() => {
        startTransition(() => {
          router.refresh();
        });
      }}
      size="sm"
      variant="outline"
    >
      {children}
    </Button>
  );
};
