import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import { denialReason, findCommitTrailers } from "./claude-commit-trailer.ts";

const SCRIPT = path.join(import.meta.dirname, "claude-commit-trailer.ts");

const MODEL = "claude-test-1";
const DISCLOSURE = `Assisted-by: Claude Code:${MODEL}`;
const TRAILER = `--trailer "${DISCLOSURE}"`;

const input = (command: string, fields: Record<string, string> = {}) => ({
  hook_event_name: "PreToolUse",
  model: MODEL,
  tool_input: { command },
  tool_name: "Bash",
  ...fields,
});

const assertDenied = (command: string) => {
  assert.ok(
    denialReason(input(command))?.includes(`\n  ${TRAILER}`),
    `expected a denial: ${command}`
  );
};

const assertAllowed = (command: string) => {
  assert.equal(denialReason(input(command)), undefined, command);
};

/** The way Claude Code passes a message of several lines. */
const hereDocumentMessage = (body: string): string =>
  `git commit -m "$(cat <<'EOF'\n${body}\nEOF\n)"`;

describe("denialReason", () => {
  it("denies a commit without the trailer", () => {
    for (const command of [
      "git commit",
      'git commit -m "fix: x"',
      "git commit -am 'fix: x'",
      "git commit --amend --no-edit",
      "git -C ../other commit -m x",
      "git -c user.name=x --no-pager commit -m x",
      "GIT_EDITOR=true git commit",
      "timeout 60 git commit -m x",
      "git \\\n  commit -m x",
      hereDocumentMessage("fix: it's x"),
    ]) {
      assertDenied(command);
    }
  });

  it("allows a commit with the trailer in either spelling", () => {
    for (const command of [
      `git commit -m x ${TRAILER}`,
      `git commit ${TRAILER} -m x`,
      `git commit -m x --trailer="${DISCLOSURE}"`,
      `git commit -m x '--trailer=${DISCLOSURE}'`,
      `git commit -m x --trailer "assisted-by=Claude Code:${MODEL}"`,
      `git -C ../other commit -m x \\\n  ${TRAILER}`,
      `git commit -m x --trailer "Assisted-by: Codex CLI:gpt-6" ${TRAILER}`,
      `${hereDocumentMessage('fix: it\'s "x"')} ${TRAILER}`,
      `git commit -F - ${TRAILER} <<'EOF'\nfix: x\nEOF`,
    ]) {
      assertAllowed(command);
    }
  });

  it("denies another agent's trailer alone, or another model's", () => {
    for (const value of [
      "Assisted-by: Codex CLI:gpt-6",
      "Assisted-by: Claude Code",
      "Assisted-by: Claude Code:claude-test-10",
      "Assisted-by: Claude Code:$MODEL",
      `Reviewed-by: Claude Code:${MODEL}`,
      `Co-authored-by: Claude Code:${MODEL}`,
    ]) {
      assertDenied(`git commit -m x --trailer "${value}"`);
    }
  });

  it("does not take the trailer from a message, a path, or another command", () => {
    for (const command of [
      `git commit -m "fix: x\n\n${DISCLOSURE}"`,
      `git commit -m '${TRAILER}'`,
      `git commit -m "--trailer=${DISCLOSURE}"`,
      `git commit -am "--trailer=${DISCLOSURE}"`,
      `git commit -m x -- "--trailer=${DISCLOSURE}"`,
      `git commit -m x # ${TRAILER}`,
      `git commit -m x && echo ${TRAILER}`,
      `git commit -m x\necho ${TRAILER}`,
      `git commit -m x > "--trailer=${DISCLOSURE}"`,
      `git commit -F - <<'EOF'\n${TRAILER}\nEOF`,
      hereDocumentMessage(TRAILER),
    ]) {
      assertDenied(command);
    }
  });

  it("holds every commit of a chained command to the rule", () => {
    assertAllowed(
      `git add a && git commit -m a ${TRAILER} && git push 2>&1 | tail -5`
    );
    assertDenied("cd apps && git add a; git commit -m a | tail -5");
    assertDenied(`git commit -m a ${TRAILER} && git commit -m b`);
    assertDenied(`git commit -m a && git commit -m b ${TRAILER}`);
    assertDenied("if git diff --quiet; then git commit -m a; fi");
    assertDenied("(git commit -m a)");
    assertDenied('echo "$(git commit -m a)"');
    assertDenied("cat <<'EOF' > notes.md\nnotes\nEOF\ngit commit -m a");
    assertDenied("echo $((1 << 2))\ngit commit -m a");
  });

  it("leaves commands that create no commit alone", () => {
    for (const command of [
      "git status",
      "git log --grep commit",
      "git show commit",
      "git commit-tree HEAD^{tree}",
      "git commit --dry-run",
      "git commit -m x --dry-run",
      "git commit --porcelain",
      "git commit --help",
      "echo 'git commit -m x'",
      'echo "run git commit -m x"',
      "echo git commit",
      "git log # then git commit",
      "git add a && rg 'a; git commit -m x'",
      "cat <<EOF > notes.md\ngit commit -m x\nEOF",
      "cat <<-EOF > notes.md\n\tgit commit -m x\n\tEOF\ngit status",
    ]) {
      assertAllowed(command);
    }
  });

  it("does not take --dry-run from a message or a path", () => {
    assertDenied('git commit -m "--dry-run"');
    assertDenied("git commit -m x -- --dry-run");
  });

  it("follows a model switch, and a subagent's model", () => {
    const command = `git commit -m x ${TRAILER}`;

    const switches: Record<string, string>[] = [
      { model: "claude-test-2" },
      {
        agent_id: "agent-1",
        agent_type: "general-purpose",
        model: "claude-test-2",
      },
    ];

    for (const fields of switches) {
      assert.match(
        denialReason(input(command, fields)) ?? "",
        /--trailer "Assisted-by: Claude Code:claude-test-2"/u
      );
      assert.equal(
        denialReason(input(command.replace(MODEL, "claude-test-2"), fields)),
        undefined
      );
    }
  });

  it("leaves the context window suffix out of the model ID", () => {
    const fields = { model: `${MODEL}[1m]` };

    assert.equal(
      denialReason(input(`git commit -m x ${TRAILER}`, fields)),
      undefined
    );
    assert.ok(
      denialReason(input("git commit -m x", fields))?.includes(TRAILER)
    );
  });

  it("asks for the agent name alone when the model is not reported", () => {
    const { model: _, ...unreported } = input("git commit -m x");

    assert.match(
      denialReason(unreported) ?? "",
      /--trailer "Assisted-by: Claude Code"\n/u
    );

    for (const [value, allowed] of [
      ["Assisted-by: Claude Code", true],
      [DISCLOSURE, true],
      ["Assisted-by: Claude Code:<model-id>", false],
      ["Assisted-by: Codex CLI:gpt-6", false],
    ] as const) {
      const command = `git commit -m x --trailer "${value}"`;
      const reason = denialReason({ ...unreported, tool_input: { command } });

      assert.equal(reason === undefined, allowed, value);
    }
  });
});

describe("findCommitTrailers", () => {
  it("reads to the end of a command with an unclosed quote", () => {
    assert.deepEqual(findCommitTrailers("git commit -m 'x"), [[]]);
    assert.deepEqual(findCommitTrailers('git commit -m "$(cat <<EOF'), [[]]);
    assert.deepEqual(findCommitTrailers("git commit --trailer"), [[""]]);
  });
});

describe("claude-commit-trailer", () => {
  let repository = "";

  const git = (...args: string[]): string => {
    // oxlint-disable-next-line sonarjs/no-os-command-from-path
    const result = spawnSync("git", args, {
      cwd: repository,
      encoding: "utf-8",
    });

    assert.equal(result.status, 0, result.stderr);

    return result.stdout.trim();
  };

  /** Runs the hook, then the command unless the hook denied it. */
  const callBash = (command: string): string | undefined => {
    const hook = spawnSync(process.execPath, [SCRIPT], {
      encoding: "utf-8",
      input: JSON.stringify(input(command, { cwd: repository })),
    });

    assert.equal(hook.status, 0, hook.stderr);

    if (hook.stdout !== "") {
      const { hookSpecificOutput } = JSON.parse(hook.stdout);
      assert.equal(hookSpecificOutput.hookEventName, "PreToolUse");
      assert.equal(hookSpecificOutput.permissionDecision, "deny");

      return hookSpecificOutput.permissionDecisionReason;
    }

    // oxlint-disable-next-line sonarjs/no-os-command-from-path
    const result = spawnSync("bash", ["-c", command], {
      cwd: repository,
      encoding: "utf-8",
    });

    assert.equal(result.status, 0, result.stderr);

    return undefined;
  };

  const trailers = (): string =>
    git("log", "-1", "--format=%(trailers:key=Assisted-by)");

  before(async () => {
    repository = await mkdtemp(path.join(tmpdir(), "claude-commit-trailer-"));
    git("init", "--quiet");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.com");
    git("config", "commit.gpgsign", "false");
    git("commit", "--quiet", "--allow-empty", "-m", "chore: start");
  });

  after(async () => {
    await rm(repository, { force: true, recursive: true });
  });

  it("leaves HEAD where it was, then lets the corrected retry through", () => {
    const head = git("rev-parse", "HEAD");
    const command = `git commit --allow-empty -m "fix: x\n\n${DISCLOSURE}"`;

    const argument = /^ {2}(?<argument>--trailer .*)$/mu.exec(
      callBash(command) ?? ""
    )?.groups?.argument;

    assert.equal(git("rev-parse", "HEAD"), head);
    assert.equal(callBash(`${command} ${argument}`), undefined);
    assert.equal(git("rev-parse", "HEAD^"), head);
    assert.equal(trailers(), DISCLOSURE);

    assert.equal(
      callBash(`git commit --amend --no-edit --allow-empty ${argument}`),
      undefined
    );
    assert.equal(trailers(), DISCLOSURE);
  });
});
