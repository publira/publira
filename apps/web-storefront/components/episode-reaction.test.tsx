// @vitest-environment jsdom

import { setTimeout } from "node:timers/promises";

import { bindMessages } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { RateEpisodeActionState } from "#lib/episode-rating-actions";

import * as EpisodeReaction from "./episode-reaction";

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: React.ComponentProps<"a">) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("#components/locale-context", () => ({
  useLocale: () => "en",
  useTenantDefaultLocale: () => "en",
}));

vi.mock("./client-message", () => ({
  useClientMessages: () => bindMessages(sharedCatalog("en"), "en"),
}));

const { rateEpisodeAction } = vi.hoisted(() => ({
  rateEpisodeAction:
    vi.fn<
      (
        previousState: RateEpisodeActionState,
        formData: FormData
      ) => Promise<RateEpisodeActionState>
    >(),
}));

vi.mock("#lib/episode-rating-actions", () => ({
  rateEpisodeAction,
}));

const GuestReaction = ({
  href,
  ratingCount,
}: {
  href: string;
  ratingCount: bigint;
}) => (
  <EpisodeReaction.Root>
    <EpisodeReaction.Login href={href} ratingCount={ratingCount}>
      <EpisodeReaction.Name>
        <EpisodeReaction.NameIdle>
          Sign in to react to this episode
        </EpisodeReaction.NameIdle>
        <EpisodeReaction.NameReaders message="storefront.episode.reaction.count_aria" />
      </EpisodeReaction.Name>
      <EpisodeReaction.Heart />
      <EpisodeReaction.Count />
    </EpisodeReaction.Login>
  </EpisodeReaction.Root>
);

const SignedInReaction = ({
  mode,
  ratingCount,
  score,
}: {
  mode: "multiple" | "single";
  ratingCount: bigint;
  score: number;
}) => (
  <EpisodeReaction.Root>
    <EpisodeReaction.Form mode={mode} ratingCount={ratingCount} score={score}>
      <EpisodeReaction.Submit>
        <EpisodeReaction.Name>
          <EpisodeReaction.NameIdle>
            React to this episode
          </EpisodeReaction.NameIdle>
          <EpisodeReaction.NameProgress message="storefront.episode.reaction.press_progress_aria" />
          <EpisodeReaction.NameDone>
            You have reacted to this episode
          </EpisodeReaction.NameDone>
          <EpisodeReaction.NameReaders message="storefront.episode.reaction.count_aria" />
        </EpisodeReaction.Name>
        <EpisodeReaction.Heart />
        <EpisodeReaction.Count />
      </EpisodeReaction.Submit>
    </EpisodeReaction.Form>
  </EpisodeReaction.Root>
);

/** Let the current task end, and React commit what it queued. */
const nextTask = () =>
  act(async () => {
    await setTimeout(0);
  });

/**
 * Hold the next request open until the test answers it. Every request a test
 * makes has to be answered: React entangles all pending Actions, so one left
 * open keeps the Actions of the tests after it from committing.
 */
const holdRequest = () => {
  const { promise, resolve } = Promise.withResolvers<RateEpisodeActionState>();
  rateEpisodeAction.mockReturnValueOnce(promise);

  return async (state: RateEpisodeActionState) => {
    resolve(state);
    await nextTask();
  };
};

/** Two clicks in a browser are two tasks, so each press ends its own. */
const press = async () => {
  fireEvent.click(screen.getByRole("button"));
  await nextTask();
};

/** The `presses` value of each request sent so far, in order. */
const sentPresses = () =>
  rateEpisodeAction.mock.calls.map(([, formData]) => formData.get("presses"));

afterEach(() => {
  cleanup();
  rateEpisodeAction.mockReset();
});

describe("EpisodeReaction.Login", () => {
  it("sends a guest to login with returnTo, showing the public headcount", () => {
    render(
      <GuestReaction
        href="/login?returnTo=%2Fseries%2FSERIES01%2Fepisodes%2FEPISODE01"
        ratingCount={12n}
      />
    );

    const link = screen.getByRole("link", {
      name: "Sign in to react to this episode. Readers who reacted: 12",
    });

    expect(link.getAttribute("href")).toBe(
      "/login?returnTo=%2Fseries%2FSERIES01%2Fepisodes%2FEPISODE01"
    );
    expect(link.textContent).toContain("12");
  });
});

describe("EpisodeReaction.Heart", () => {
  it("draws an empty heart until a fill is given", () => {
    const { container } = render(<EpisodeReaction.Heart />);
    expect(container.querySelectorAll("svg")).toHaveLength(1);
  });

  it("fills the heart by the given ratio", () => {
    const { container } = render(<EpisodeReaction.Heart fillRatio={0.4} />);
    expect(container.querySelectorAll("svg")).toHaveLength(2);
    expect(container.querySelector("[style]")?.getAttribute("style")).toContain(
      "inset(60%"
    );
  });
});

describe("EpisodeReaction.Skeleton", () => {
  it("renders a placeholder the size of the control", () => {
    const { container } = render(<EpisodeReaction.Skeleton />);
    expect(container.querySelector("[aria-hidden='true']")).toBeTruthy();
  });
});

describe("EpisodeReaction.Form", () => {
  it("names a first press in single mode, then fills the control and counts the reader once", async () => {
    const answer = holdRequest();
    render(<SignedInReaction mode="single" ratingCount={3n} score={0} />);

    expect(
      screen.getByRole("button", {
        name: "React to this episode. Readers who reacted: 3",
      })
    ).toBeDefined();

    await press();
    expect(
      screen.getByRole("button", {
        name: "You have reacted to this episode. Readers who reacted: 4",
      })
    ).toBeDefined();

    await press();
    await answer({ ok: true, ratingCount: 4n, score: 5 });
    expect(
      screen.getByRole("button", {
        name: "You have reacted to this episode. Readers who reacted: 4",
      })
    ).toBeDefined();
    expect(sentPresses()).toEqual(["1"]);
  });

  it("sends the first of five presses at once and the four made meanwhile as one request in multiple mode", async () => {
    const answerFirst = holdRequest();
    const answerSecond = holdRequest();
    render(<SignedInReaction mode="multiple" ratingCount={10n} score={0} />);

    await press();
    expect(
      screen.getByRole("button", {
        name: "React to this episode, 1 of 5. Readers who reacted: 11",
      })
    ).toBeDefined();
    expect(sentPresses()).toEqual(["1"]);

    await press();
    await press();
    await press();
    await press();
    expect(
      screen.getByRole("button", {
        name: "You have reacted to this episode. Readers who reacted: 11",
      })
    ).toBeDefined();

    // A press at the ceiling adds nothing to the next request.
    await press();
    expect(sentPresses()).toEqual(["1"]);

    await answerFirst({ ok: true, ratingCount: 11n, score: 1 });
    expect(sentPresses()).toEqual(["1", "4"]);

    // Another reader reacted meanwhile, so the count shown is the answer's.
    await answerSecond({ ok: true, ratingCount: 12n, score: 5 });
    expect(
      screen.getByRole("button", {
        name: "You have reacted to this episode. Readers who reacted: 12",
      })
    ).toBeDefined();
    expect(rateEpisodeAction).toHaveBeenCalledTimes(2);
  });

  it("sends the presses made during a request that is refused, then the next press on its own", async () => {
    const answerFirst = holdRequest();
    const answerSecond = holdRequest();
    const answerThird = holdRequest();
    render(<SignedInReaction mode="multiple" ratingCount={10n} score={0} />);

    await press();
    await press();
    await press();

    await answerFirst({ message: "Try again later.", ok: false });
    expect(sentPresses()).toEqual(["1", "2"]);

    await answerSecond({ ok: true, ratingCount: 11n, score: 2 });
    expect(
      screen.getByRole("button", {
        name: "React to this episode, 2 of 5. Readers who reacted: 11",
      })
    ).toBeDefined();

    await press();
    expect(sentPresses()).toEqual(["1", "2", "1"]);

    await answerThird({ ok: true, ratingCount: 11n, score: 3 });
    expect(
      screen.getByRole("button", {
        name: "React to this episode, 3 of 5. Readers who reacted: 11",
      })
    ).toBeDefined();
  });
});
