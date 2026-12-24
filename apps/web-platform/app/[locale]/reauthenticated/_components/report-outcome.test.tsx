// @vitest-environment jsdom

import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { REAUTHENTICATION_CHANNEL } from "#lib/reauthentication-channel";

import { ReportOutcome } from "./report-outcome";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ReportOutcome", () => {
  it("tells the console what the sign-in came to and closes the window", async () => {
    const close = vi.fn();
    vi.stubGlobal("close", close);
    const listener = vi.fn();
    const channel = new BroadcastChannel(REAUTHENTICATION_CHANNEL);
    channel.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
      listener(data);
    });

    render(<ReportOutcome attempt="attempt-1" outcome="confirmed" />);

    await waitFor(() => {
      expect(listener).toHaveBeenCalledWith({
        attempt: "attempt-1",
        outcome: "confirmed",
      });
    });
    expect(close).toHaveBeenCalledOnce();
    channel.close();
  });
});
