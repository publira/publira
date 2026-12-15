import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Advisory, RecordedPull } from "./advisory-fixes.ts";
import {
  progressOf,
  recordedPullUrls,
  renderReport,
} from "./advisory-fixes.ts";

const pull = (number: number, state: RecordedPull["state"]): RecordedPull => ({
  state,
  url: `https://github.com/publira/publira/pull/${number}`,
});

describe("recordedPullUrls", () => {
  it("finds every pull request named across the comments, once each", () => {
    assert.deepEqual(
      recordedPullUrls([
        "Fixed by https://github.com/publira/publira/pull/7352, which bounds the sealed size.",
        [
          "Lower layer: https://github.com/publira/publira/pull/7360/files",
          "Upper layer: https://github.com/Publira/Publira/pull/7361#issuecomment-1",
          "Again: https://github.com/publira/publira/pull/7352",
        ].join("\n"),
      ]),
      [
        { number: 7352, url: "https://github.com/publira/publira/pull/7352" },
        { number: 7360, url: "https://github.com/publira/publira/pull/7360" },
        { number: 7361, url: "https://github.com/Publira/Publira/pull/7361" },
      ]
    );
  });

  it("keeps a pull request of another repository without a number", () => {
    assert.deepEqual(
      recordedPullUrls([
        "https://github.com/publira/publira-ghsa-xxxx-xxxx-xxxx/pull/1",
      ]),
      [{ url: "https://github.com/publira/publira-ghsa-xxxx-xxxx-xxxx/pull/1" }]
    );
  });

  it("ignores comments that name no pull request", () => {
    assert.deepEqual(
      recordedPullUrls([
        "Reproduced on 0.7.1.",
        "See https://github.com/publira/publira/issues/7349.",
        "",
      ]),
      []
    );
  });
});

describe("progressOf", () => {
  it("is not started while no pull request is recorded", () => {
    assert.equal(progressOf([]), "not started");
  });

  it("is fixed when every recorded pull request is merged into the ref", () => {
    assert.equal(
      progressOf([
        pull(1, { inRef: true, kind: "merged" }),
        pull(2, { inRef: true, kind: "merged" }),
      ]),
      "fixed"
    );
  });

  it("is in progress while a layer of the stack is still open", () => {
    assert.equal(
      progressOf([
        pull(1, { inRef: true, kind: "merged" }),
        pull(2, { draft: false, kind: "open" }),
      ]),
      "in progress"
    );
  });

  it("is in progress when a merge is not in the ref yet", () => {
    assert.equal(
      progressOf([
        pull(1, { inRef: true, kind: "merged" }),
        pull(2, { inRef: false, kind: "merged" }),
      ]),
      "in progress"
    );
  });

  it("is in progress while a closed or unreadable pull request is recorded", () => {
    assert.equal(
      progressOf([
        pull(1, { inRef: true, kind: "merged" }),
        pull(2, { kind: "closed" }),
      ]),
      "in progress"
    );
    assert.equal(
      progressOf([
        pull(1, { inRef: true, kind: "merged" }),
        {
          state: {
            kind: "unchecked",
            reason: "not a pull request of publira/publira",
          },
          url: "https://github.com/publira/publira-ghsa-xxxx-xxxx-xxxx/pull/1",
        },
      ]),
      "in progress"
    );
  });
});

describe("renderReport", () => {
  it("groups the advisories by progress and names each pull request's state", () => {
    const advisories: Advisory[] = [
      {
        ghsaId: "GHSA-cccc-cccc-cccc",
        pulls: [],
        summary: "Not started yet",
      },
      {
        ghsaId: "GHSA-bbbb-bbbb-bbbb",
        pulls: [
          pull(10, { inRef: true, kind: "merged" }),
          pull(11, { draft: true, kind: "open" }),
        ],
        summary: "Half of a stack",
      },
      {
        ghsaId: "GHSA-aaaa-aaaa-aaaa",
        pulls: [pull(12, { inRef: true, kind: "merged" })],
        summary: "Done",
      },
    ];

    assert.equal(
      renderReport(advisories, "origin/main", "0123456789ab"),
      [
        "Draft advisories at origin/main (0123456789ab):",
        "",
        "Fixed (1)",
        "  GHSA-aaaa-aaaa-aaaa  Done",
        "    https://github.com/publira/publira/pull/12  merged, in origin/main",
        "",
        "In progress (1)",
        "  GHSA-bbbb-bbbb-bbbb  Half of a stack",
        "    https://github.com/publira/publira/pull/10  merged, in origin/main",
        "    https://github.com/publira/publira/pull/11  open, draft",
        "",
        "Not started (1)",
        "  GHSA-cccc-cccc-cccc  Not started yet",
        "",
      ].join("\n")
    );
  });
});
