/**
 * The repository's draft security advisories, the pull requests recorded on
 * each, and whether each advisory is fixed at a commit.
 *
 *     node scripts/release/advisory-fixes.ts [ref]
 *
 * A pull request is recorded on an advisory by a comment on the advisory that
 * holds the pull request's URL, as the root `AGENTS.md` says. The script reads
 * every draft advisory and its comments through `gh`, so it sees what the
 * account `gh` is signed in as may see, and asks GitHub for each recorded pull
 * request. It then sorts the advisories into three groups at `ref`, which is
 * `origin/main` when none is given:
 *
 * - fixed: every recorded pull request is merged, and its merge commit is an
 *   ancestor of `ref`;
 * - in progress: a pull request is recorded, and the advisory is not fixed;
 * - not started: no pull request is recorded.
 *
 * Merge commits are looked up in the local repository, so fetch before
 * running it.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const REPOSITORY = "publira/publira";

// Absolute path avoids PATH lookup (oxlint sonarjs/no-os-command-from-path).
const GIT = "/usr/bin/git";

const run = promisify(execFile);

/** What GitHub says about a pull request recorded on an advisory. */
export type PullState =
  | { kind: "open"; draft: boolean }
  | { kind: "merged"; inRef: boolean }
  | { kind: "closed" }
  | { kind: "unchecked"; reason: string };

export interface RecordedPull {
  state: PullState;
  url: string;
}

export type Progress = "fixed" | "in progress" | "not started";

export interface Advisory {
  ghsaId: string;
  pulls: RecordedPull[];
  summary: string;
}

const PULL_URL =
  /https:\/\/github\.com\/(?<owner>[\w.-]+)\/(?<name>[\w.-]+)\/pull\/(?<number>\d+)/gu;

/**
 * The pull requests the comment bodies record, in the order they are first
 * named. A URL is reduced to the pull request itself, so a link to its files
 * or to one of its comments records the same pull request once. A pull request
 * of another repository is kept, with no number, so that a fix landing
 * somewhere the script cannot follow keeps its advisory from reading as
 * fixed.
 */
export const recordedPullUrls = (
  bodies: readonly string[]
): { number?: number; url: string }[] => {
  const seen = new Map<string, { number?: number; url: string }>();

  for (const body of bodies) {
    for (const match of body.matchAll(PULL_URL)) {
      const { owner, name, number } = match.groups ?? {};
      const url = `https://github.com/${owner}/${name}/pull/${number}`;
      const key = url.toLowerCase();

      if (!seen.has(key)) {
        seen.set(
          key,
          `${owner}/${name}`.toLowerCase() === REPOSITORY.toLowerCase()
            ? { number: Number(number), url }
            : { url }
        );
      }
    }
  }

  return [...seen.values()];
};

/**
 * An advisory is fixed at a commit only when every pull request recorded on it
 * is merged into that commit: a fix split over a stack is not fixed by its
 * lower layers alone, and a pull request closed without merging, or one the
 * script cannot read, holds the advisory until its comment is corrected.
 */
export const progressOf = (pulls: readonly RecordedPull[]): Progress => {
  if (pulls.length === 0) {
    return "not started";
  }

  return pulls.every(({ state }) => state.kind === "merged" && state.inRef)
    ? "fixed"
    : "in progress";
};

const describeState = (state: PullState, ref: string): string => {
  switch (state.kind) {
    case "open": {
      return state.draft ? "open, draft" : "open";
    }

    case "merged": {
      return state.inRef ? `merged, in ${ref}` : `merged, not in ${ref}`;
    }

    case "closed": {
      return "closed without merging: edit the comment if another pull request replaced it";
    }

    case "unchecked": {
      return `${state.reason}: check it by hand`;
    }

    default: {
      throw new Error("unreachable");
    }
  }
};

const GROUPS: readonly { heading: string; progress: Progress }[] = [
  { heading: "Fixed", progress: "fixed" },
  { heading: "In progress", progress: "in progress" },
  { heading: "Not started", progress: "not started" },
];

/** The report, one group per {@link Progress}, an empty group included. */
export const renderReport = (
  advisories: readonly Advisory[],
  ref: string,
  commit: string
): string => {
  const lines = [`Draft advisories at ${ref} (${commit}):`];

  for (const { heading, progress } of GROUPS) {
    const members = advisories
      .filter((advisory) => progressOf(advisory.pulls) === progress)
      .toSorted((a, b) => a.ghsaId.localeCompare(b.ghsaId));

    lines.push("", `${heading} (${members.length})`);

    for (const advisory of members) {
      lines.push(`  ${advisory.ghsaId}  ${advisory.summary}`);

      for (const pull of advisory.pulls) {
        lines.push(`    ${pull.url}  ${describeState(pull.state, ref)}`);
      }
    }
  }

  return `${lines.join("\n")}\n`;
};

const gh = async (args: readonly string[]): Promise<string> => {
  // `gh` is wherever the contributor installed it, signed in as them, and
  // reading with their access is the point.
  // oxlint-disable-next-line sonarjs/no-os-command-from-path
  const { stdout } = await run("gh", ["api", ...args], {
    maxBuffer: 64 * 1024 * 1024,
  });

  return stdout;
};

/**
 * Every element of every page of a list endpoint. The element type is what
 * GitHub's REST API documents for the endpoint, which is not checked.
 */
const listAll = async <T>(endpoint: string): Promise<T[]> => {
  const output = await gh(["--paginate", endpoint, "--jq", ".[]"]);

  return output
    .split("\n")
    .filter(Boolean)
    .map((line): T => JSON.parse(line));
};

const isAncestor = async (commit: string, ref: string): Promise<boolean> => {
  try {
    await run(GIT, ["merge-base", "--is-ancestor", commit, ref]);

    return true;
  } catch {
    // Exit status 1 is "not an ancestor"; a commit missing from the local
    // repository cannot be in a local ref either.
    return false;
  }
};

const resolveCommit = async (ref: string): Promise<string> => {
  const { stdout } = await run(GIT, [
    "rev-parse",
    "--verify",
    "--end-of-options",
    `${ref}^{commit}`,
  ]);

  return stdout.trim();
};

interface PullResponse {
  draft: boolean;
  merge_commit_sha: string | null;
  merged_at: string | null;
  state: "open" | "closed";
}

const main = async (): Promise<void> => {
  const ref = process.argv[2] ?? "origin/main";
  const commit = await resolveCommit(ref);

  const drafts = await listAll<{ ghsa_id: string; summary: string }>(
    `repos/${REPOSITORY}/security-advisories?state=draft&per_page=100`
  );

  const pullStates = new Map<number, Promise<PullState>>();

  const stateOf = (number: number): Promise<PullState> => {
    const known = pullStates.get(number);

    if (known) {
      return known;
    }

    const state = (async (): Promise<PullState> => {
      let pull: PullResponse;

      try {
        pull = JSON.parse(await gh([`repos/${REPOSITORY}/pulls/${number}`]));
      } catch (error) {
        const stderr =
          error instanceof Error && "stderr" in error
            ? String(error.stderr).trim()
            : String(error);

        return { kind: "unchecked", reason: stderr || "not readable" };
      }

      if (pull.merged_at !== null && pull.merge_commit_sha !== null) {
        return {
          inRef: await isAncestor(pull.merge_commit_sha, commit),
          kind: "merged",
        };
      }

      return pull.state === "open"
        ? { draft: pull.draft, kind: "open" }
        : { kind: "closed" };
    })();

    pullStates.set(number, state);

    return state;
  };

  const advisories = await Promise.all(
    drafts.map(async ({ ghsa_id: ghsaId, summary }) => {
      const comments = await listAll<{ body: string | null }>(
        `repos/${REPOSITORY}/security-advisories/${ghsaId}/comments?per_page=100`
      );

      const urls = recordedPullUrls(comments.map(({ body }) => body ?? ""));

      const pulls = await Promise.all(
        urls.map(async ({ number, url }): Promise<RecordedPull> =>
          number === undefined
            ? {
                state: {
                  kind: "unchecked",
                  reason: `not a pull request of ${REPOSITORY}`,
                },
                url,
              }
            : { state: await stateOf(number), url }
        )
      );

      return { ghsaId, pulls, summary };
    })
  );

  process.stdout.write(renderReport(advisories, ref, commit.slice(0, 12)));
};

if (import.meta.main) {
  await main();
}
