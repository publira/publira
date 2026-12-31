// @vitest-environment jsdom

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import * as Identifier from ".";

// Each icon names itself, so a test reads which one the control shows without
// depending on what the icon library renders.
vi.mock("@publira/icons/check-icon", () => ({
  CheckIcon: () => <span data-icon="check" />,
}));

vi.mock("@publira/icons/copy-icon", () => ({
  CopyIcon: () => <span data-icon="copy" />,
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const renderIdentifier = (writeText: () => Promise<void>) => {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });

  return render(
    <Identifier.Root>
      <Identifier.Value>SeedMMBRAAA1</Identifier.Value>
      <Identifier.Copy aria-label="Copy the public ID" value="SeedMMBRAAA1" />
    </Identifier.Root>
  );
};

const copyButton = () =>
  screen.getByRole("button", { name: "Copy the public ID" });

const shownIcon = () =>
  copyButton().querySelector<HTMLElement>("[data-icon]")?.dataset.icon;

/** Clicks the control and lets the clipboard promise settle. */
const clickCopy = () =>
  act(async () => {
    fireEvent.click(copyButton());
    await Promise.resolve();
  });

const advance = (milliseconds: number) =>
  act(() => {
    vi.advanceTimersByTime(milliseconds);
  });

const useFakeTimeouts = () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
};

describe("Identifier", () => {
  it("sets the value in the sans face with tabular figures", () => {
    renderIdentifier(() => Promise.resolve());

    const classes = [...screen.getByText("SeedMMBRAAA1").classList];
    expect(classes).toContain("tabular-nums");
    expect(classes).not.toContain("font-mono");
  });

  it("copies the exact value when the control is used", () => {
    const writeText = vi.fn(() => Promise.resolve());
    renderIdentifier(writeText);

    fireEvent.click(screen.getByRole("button", { name: "Copy the public ID" }));

    expect(writeText).toHaveBeenCalledWith("SeedMMBRAAA1");
  });

  // A browser that refuses the clipboard leaves the control as it was rather
  // than claiming a copy that did not happen.
  it("stays quiet when the clipboard is unavailable", async () => {
    renderIdentifier(() => Promise.reject(new Error("denied")));

    await clickCopy();

    expect(shownIcon()).toBe("copy");
  });

  it("confirms a copy with the check mark for 1.5 seconds", async () => {
    useFakeTimeouts();
    renderIdentifier(() => Promise.resolve());
    expect(shownIcon()).toBe("copy");

    await clickCopy();
    expect(shownIcon()).toBe("check");

    advance(1499);
    expect(shownIcon()).toBe("check");

    advance(1);
    expect(shownIcon()).toBe("copy");
  });

  it("keeps the check mark for the full time after a second copy", async () => {
    useFakeTimeouts();
    renderIdentifier(() => Promise.resolve());

    await clickCopy();
    advance(1000);
    await clickCopy();

    advance(1499);
    expect(shownIcon()).toBe("check");

    advance(1);
    expect(shownIcon()).toBe("copy");
  });

  it("leaves no pending timer when it unmounts after a copy", async () => {
    useFakeTimeouts();
    const { unmount } = renderIdentifier(() => Promise.resolve());

    await clickCopy();
    expect(vi.getTimerCount()).toBe(1);

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("starts no timer when it unmounts before the clipboard answers", async () => {
    useFakeTimeouts();
    const clipboard = Promise.withResolvers<null>();

    const { unmount } = renderIdentifier(async () => {
      await clipboard.promise;
    });

    await clickCopy();
    unmount();

    await act(async () => {
      clipboard.resolve(null);
      await clipboard.promise;
    });

    expect(vi.getTimerCount()).toBe(0);
  });
});
