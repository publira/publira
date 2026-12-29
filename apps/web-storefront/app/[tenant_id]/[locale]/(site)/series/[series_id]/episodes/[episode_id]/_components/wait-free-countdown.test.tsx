// @vitest-environment jsdom

import { act, cleanup, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithClientMessages } from "#lib/render-with-client-messages";

import { WaitFreeCountdown } from "./wait-free-countdown";

vi.mock("#components/locale-context", () => ({
  useLocale: () => "en",
}));

const NOW = Temporal.Instant.from("2026-10-05T12:00:00Z");

describe("WaitFreeCountdown", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    vi.spyOn(Temporal.Now, "instant").mockReturnValue(NOW);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("counts down in hours and minutes", async () => {
    const nextAvailableAt = NOW.add({
      hours: 5,
      minutes: 11,
      seconds: 30,
    }).toString();

    await renderWithClientMessages(
      <WaitFreeCountdown
        absolute="Mon, Oct 5, 5:12 PM"
        nextAvailableAt={nextAvailableAt}
      >
        <button type="submit">Use</button>
      </WaitFreeCountdown>
    );

    expect(
      screen.getByText("Your next free ticket is ready in 5 hr 12 min.")
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Use" })).toBeNull();
  });

  it("offers the ticket once the clock reaches it", async () => {
    await renderWithClientMessages(
      <WaitFreeCountdown
        absolute="Mon, Oct 5, 12:00 PM"
        nextAvailableAt="2026-10-05T12:00:30Z"
      >
        <button type="submit">Use</button>
      </WaitFreeCountdown>
    );

    expect(
      screen.getByText("Your next free ticket is ready in 1 min.")
    ).toBeDefined();

    vi.spyOn(Temporal.Now, "instant").mockReturnValue(NOW.add({ seconds: 30 }));
    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(screen.getByRole("button", { name: "Use" })).toBeDefined();
  });

  it("states the instant when there is nothing to count down to", async () => {
    await renderWithClientMessages(
      <WaitFreeCountdown
        absolute="Mon, Oct 5, 5:12 PM"
        nextAvailableAt="not an instant"
      >
        <button type="submit">Use</button>
      </WaitFreeCountdown>
    );

    expect(
      screen.getByText("Your next free ticket is ready on Mon, Oct 5, 5:12 PM.")
    ).toBeDefined();
  });

  it("names no time when the instant is unknown", async () => {
    await renderWithClientMessages(
      <WaitFreeCountdown absolute="" nextAvailableAt="not an instant">
        <button type="submit">Use</button>
      </WaitFreeCountdown>
    );

    expect(
      screen.getByText("Your next free ticket is not ready yet.")
    ).toBeDefined();
    expect(screen.queryByText(/ready on/u)).toBeNull();
  });
});
