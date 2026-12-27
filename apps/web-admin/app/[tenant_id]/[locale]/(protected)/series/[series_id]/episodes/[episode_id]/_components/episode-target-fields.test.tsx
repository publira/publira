// @vitest-environment jsdom

import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { EpisodeTargetFields } from "./episode-target-fields";

afterEach(cleanup);

describe("EpisodeTargetFields", () => {
  it("posts each ID under the name the Actions read it from", () => {
    const { container } = render(
      <form>
        <EpisodeTargetFields
          target={{
            episodeId: "EP001-ID",
            episodePublicId: "EP001",
            seriesPublicId: "SERIES001",
            tenantId: "TENANT001",
          }}
        />
      </form>
    );

    const form = container.querySelector("form");

    expect(Object.fromEntries(new FormData(form ?? undefined))).toEqual({
      episode_id: "EP001-ID",
      episode_public_id: "EP001",
      series_public_id: "SERIES001",
      tenant_id: "TENANT001",
    });
  });
});
