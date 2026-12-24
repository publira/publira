"use client";

import { useEffect } from "react";

import { REAUTHENTICATION_CHANNEL } from "#lib/reauthentication-channel";
import type { ReauthenticationReport } from "#lib/reauthentication-channel";

/**
 * Tells the dialog that opened this window what the sign-in came to, and
 * closes the window. What the page says is for an operator whose browser keeps
 * it open.
 */
export const ReportOutcome = ({ attempt, outcome }: ReauthenticationReport) => {
  useEffect(() => {
    const channel = new BroadcastChannel(REAUTHENTICATION_CHANNEL);
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- A channel reaches its own origin alone and takes no target.
    channel.postMessage({ attempt, outcome } satisfies ReauthenticationReport);
    channel.close();
    window.close();
  }, [attempt, outcome]);

  return null;
};
