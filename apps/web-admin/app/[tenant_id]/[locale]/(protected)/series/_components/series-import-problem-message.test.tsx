// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";
import type { SeriesImportProblem } from "#lib/series-import-manifest";

import { SeriesImportProblemMessage } from "./series-import-problem-message";

describe("SeriesImportProblemMessage", () => {
  afterEach(() => {
    cleanup();
  });

  it.each<[SeriesImportProblem, string]>([
    [
      { code: "episodes_too_many" },
      "The manifest lists more than 200 episodes. Split the episodes over several ZIPs that name the same series by its ID.",
    ],
    [
      { code: "pages_too_many", episode: "E" },
      "E: more than 1,000 pages are listed.",
    ],
  ])("states the limit a count is over: %o", (problem, message) => {
    render(
      <AdminLocaleTestProvider locale="en">
        <SeriesImportProblemMessage problem={problem} />
      </AdminLocaleTestProvider>
    );

    expect(screen.getByText(message)).toBeDefined();
  });
});
