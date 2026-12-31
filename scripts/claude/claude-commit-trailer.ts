/**
 * Claude Code `PreToolUse` hook: denies a Bash call whose `git commit` does not
 * carry `--trailer "Assisted-by: Claude Code:<model-id>"` for the model in use.
 *
 *     node scripts/claude/claude-commit-trailer.ts < hook-input.json
 *
 * The command is read, never run or expanded, so the hook catches a forgotten
 * trailer and does not stop a determined caller. It does not see a commit made
 * through:
 *
 * - a string another program runs (`bash -c`, `eval`, `xargs`, a script file, or
 *   a here-document fed to a shell)
 * - a Git alias, or a variable holding the command (`$GIT commit`)
 * - a Git command other than `git commit`, such as `git merge` or `git revert`
 *
 * `.claude/settings.json` narrows the hook to `Bash(git *)`, so a `git` named by
 * its path or behind `env` is checked only when the same call also runs a plain
 * `git`. A trailer whose value comes from an expansion is denied, because its
 * text is not known before the command runs.
 */

import { text } from "node:stream/consumers";

import {
  isJsonObject,
  isJsonString,
} from "../../packages/scripts-shared/src/json-value.ts";
import type { JsonValue } from "../../packages/scripts-shared/src/json-value.ts";

interface HereDocument {
  readonly delimiter: string;
  readonly stripTabs: boolean;
}

/** What the next word is, when it is not one of the command's own words. */
type WordRole = "argument" | "here-document" | "redirect";

/**
 * Splits a Bash command line into its simple commands, each a list of words
 * with the quotes removed. A substitution stays in its word as written, and the
 * commands inside it are listed on their own.
 */
class ShellReader {
  readonly commands: string[][] = [];

  readonly #source: string;

  #index = 0;

  constructor(source: string) {
    this.#source = source;
  }

  /** Reads commands up to an unquoted `close`, or to the end of the source. */
  readList(close?: string): void {
    const hereDocuments: HereDocument[] = [];
    let words: string[] = [];
    let word: string | undefined;
    let role: WordRole = "argument";
    let stripTabs = false;

    const endWord = () => {
      if (word === undefined) {
        return;
      }

      if (role === "argument") {
        words.push(word);
      } else if (role === "here-document") {
        hereDocuments.push({ delimiter: word, stripTabs });
      }

      word = undefined;
      role = "argument";
    };

    const endCommand = () => {
      endWord();

      if (words.length > 0) {
        this.commands.push(words);
      }

      words = [];
    };

    while (this.#index < this.#source.length) {
      const char = this.#source.charAt(this.#index);

      if (char === close) {
        this.#index += 1;
        break;
      }

      if (char === "\n") {
        this.#index += 1;
        endCommand();
        this.#skipHereDocuments(hereDocuments.splice(0));
      } else if (this.#takeMatch(/[ \t\r]+/uy) !== "") {
        endWord();
      } else if (this.#take("\\\n")) {
        // A line continuation joins what stands on either side of it.
      } else if (char === "#" && word === undefined) {
        this.#takeMatch(/[^\n]*/uy);
      } else if (this.#take("(")) {
        endCommand();
        this.readList(")");
      } else if (this.#takeMatch(/[<>]\(/uy) !== "") {
        word ??= "";
        this.readList(")");
      } else if (this.#takeMatch(/<<<|&>>?|[<>]&|<>|>\||>>|>|<(?!<)/uy)) {
        // The digits before a redirection are its file descriptor.
        word = /^\d+$/u.test(word ?? "") ? undefined : word;
        endWord();
        role = "redirect";
      } else if (this.#take("<<")) {
        word = /^\d+$/u.test(word ?? "") ? undefined : word;
        endWord();
        stripTabs = this.#take("-");
        role = "here-document";
      } else if (";&|)".includes(char)) {
        this.#index += 1;
        endCommand();
      } else {
        word = (word ?? "") + this.#readWordPart();
      }
    }

    endCommand();
  }

  #take(expected: string): boolean {
    if (!this.#source.startsWith(expected, this.#index)) {
      return false;
    }

    this.#index += expected.length;

    return true;
  }

  /** Takes what the sticky `pattern` matches here, or nothing. */
  #takeMatch(pattern: RegExp): string {
    pattern.lastIndex = this.#index;
    const match = pattern.exec(this.#source)?.[0] ?? "";
    this.#index += match.length;

    return match;
  }

  /** A quoted string, an escape, an expansion, or one plain character. */
  #readWordPart(): string {
    if (this.#take("'")) {
      return this.#takeMatch(/[^']*'?/uy).replace(/'$/u, "");
    }

    if (this.#take("$'")) {
      return this.#takeMatch(/(?:[^'\\]|\\[\s\S])*'?/uy).replace(/'$/u, "");
    }

    if (this.#take('"') || this.#take('$"')) {
      return this.#readDoubleQuoted();
    }

    if (this.#take("\\")) {
      return this.#takeCharacter();
    }

    return this.#readExpansion() ?? this.#takeCharacter();
  }

  #takeCharacter(): string {
    return this.#takeMatch(/[\s\S]/uy);
  }

  #readDoubleQuoted(): string {
    let value = "";

    while (this.#index < this.#source.length && !this.#take('"')) {
      if (this.#take("\\\n")) {
        continue;
      }

      value +=
        this.#takeMatch(/\\(?=["$\\`])/uy) === ""
          ? (this.#readExpansion() ?? this.#takeCharacter())
          : this.#takeCharacter();
    }

    return value;
  }

  /** An expansion as written, after listing the commands it runs. */
  #readExpansion(): string | undefined {
    const start = this.#index;

    if (this.#take("$((")) {
      // Arithmetic, where `<<` is a shift rather than a here-document.
      this.#takeMatch(/[\s\S]*?\)\)/uy);
    } else if (this.#take("$(")) {
      this.readList(")");
    } else if (this.#take("`")) {
      this.readList("`");
    } else if (this.#takeMatch(/\$\{[^}]*\}/uy) === "") {
      return undefined;
    }

    return this.#source.slice(start, this.#index);
  }

  #skipHereDocuments(hereDocuments: readonly HereDocument[]): void {
    for (const { delimiter, stripTabs } of hereDocuments) {
      while (this.#index < this.#source.length) {
        const line = this.#takeMatch(/[^\n]*\n?/uy).replace(/\n$/u, "");

        if ((stripTabs ? line.replace(/^\t+/u, "") : line) === delimiter) {
          break;
        }
      }
    }
  }
}

/** Words that may stand before the command they run. */
const KEYWORDS = new Set([
  "!",
  "do",
  "elif",
  "else",
  "if",
  "then",
  "until",
  "while",
  "{",
]);

const WRAPPERS = new Set([
  "builtin",
  "command",
  "env",
  "exec",
  "nice",
  "nohup",
  "stdbuf",
  "time",
  "timeout",
]);

const ASSIGNMENT = /^\w+\+?=/u;

/** An option of a wrapper, or the number `timeout` and `nice` take. */
const WRAPPER_ARGUMENT = /^(?:-.*|\d+(?:\.\d+)?[smhd]?)$/u;

/** Git's own options that take the next word as their value. */
const GIT_VALUE_OPTIONS = new Set([
  "--attr-source",
  "--config-env",
  "--git-dir",
  "--namespace",
  "--super-prefix",
  "--work-tree",
  "-C",
  "-c",
]);

/** The options of `git commit` that take the next word as their value. */
const COMMIT_VALUE_OPTIONS = new Set([
  "--author",
  "--cleanup",
  "--date",
  "--file",
  "--fixup",
  "--inter-hunk-context",
  "--message",
  "--pathspec-from-file",
  "--reedit-message",
  "--reuse-message",
  "--squash",
  "--template",
  "--trailer",
  "--unified",
]);

/**
 * A group of short options whose last one takes a value: `-m`, or `-am`. The
 * value is the rest of the word, or the next word when nothing is left. `-S` and
 * `-u` take a value only from the rest of the word.
 */
const SHORT_VALUE_OPTION = /^-[^-CFSUcmtu]*[CFUcmt](?<attached>.*)$/su;

/** The options with which `git commit` reports and creates nothing. */
const REPORTING_OPTIONS = new Set([
  "--dry-run",
  "--help",
  "--long",
  "--porcelain",
  "--short",
  "-h",
]);

/** The arguments of `git commit` when that is what `words` runs. */
const commitArguments = (words: readonly string[]): string[] | undefined => {
  let index = 0;
  let wrapped = false;

  for (; index < words.length; index += 1) {
    const word = words[index];
    wrapped ||= WRAPPERS.has(word);

    if (!(
      KEYWORDS.has(word) ||
      WRAPPERS.has(word) ||
      ASSIGNMENT.test(word) ||
      (wrapped && WRAPPER_ARGUMENT.test(word))
    )) {
      break;
    }
  }

  if (!/^(?:.*\/)?git$/su.test(words[index] ?? "")) {
    return undefined;
  }

  index += 1;

  while (words[index]?.startsWith("-")) {
    index += GIT_VALUE_OPTIONS.has(words[index]) ? 2 : 1;
  }

  return words[index] === "commit" ? words.slice(index + 1) : undefined;
};

/** The `--trailer` values of a `git commit`, or none when it only reports. */
const commitTrailers = (args: readonly string[]): string[] | undefined => {
  const trailers: string[] = [];

  for (let index = 0; index < args.length; index += 1) {
    const word = args[index];

    if (word === "--") {
      break;
    }

    if (REPORTING_OPTIONS.has(word)) {
      return undefined;
    }

    if (word.startsWith("--trailer=")) {
      trailers.push(word.slice("--trailer=".length));
    } else if (
      COMMIT_VALUE_OPTIONS.has(word) ||
      SHORT_VALUE_OPTION.exec(word)?.groups?.attached === ""
    ) {
      index += 1;

      if (word === "--trailer") {
        trailers.push(args[index] ?? "");
      }
    }
  }

  return trailers;
};

/** The trailers of each `git commit` that `command` creates a commit with. */
export const findCommitTrailers = (command: string): string[][] => {
  const reader = new ShellReader(command);
  reader.readList();

  return reader.commands.flatMap((words) => {
    const args = commitArguments(words);
    const trailers = args && commitTrailers(args);

    return trailers ? [trailers] : [];
  });
};

/**
 * Claude Code appends `[1m]` to select a context window and strips it before a
 * request, so it is not part of the model ID.
 */
const modelId = (model: JsonValue | undefined): string | undefined =>
  (isJsonString(model) && model.split("[")[0]) || undefined;

const AGENT = "Claude Code";

/** Without a known `model`, the agent's name alone or with any ID is enough. */
const discloses = (trailer: string, model: string | undefined): boolean => {
  // Git takes `=` as a separator on the command line, and any case of the token.
  const separator = trailer.search(/[:=]/u);
  const token = trailer.slice(0, Math.max(separator, 0)).trim();
  const value = trailer.slice(separator + 1).trim();

  if (token.toLowerCase() !== "assisted-by") {
    return false;
  }

  return model === undefined
    ? /^Claude Code(?::[\w.:@/-]+)?$/u.test(value)
    : value === `${AGENT}:${model}`;
};

/** Why `input`'s command is denied, or `undefined` when it may go on. */
export const denialReason = (input: JsonValue): string | undefined => {
  if (!isJsonObject(input) || !isJsonObject(input.tool_input)) {
    return undefined;
  }

  const { command } = input.tool_input;

  if (!isJsonString(command)) {
    return undefined;
  }

  const model = modelId(input.model);

  const isDisclosed = findCommitTrailers(command).every((trailers) =>
    trailers.some((trailer) => discloses(trailer, model))
  );

  if (isDisclosed) {
    return undefined;
  }

  const agent = model === undefined ? AGENT : `${AGENT}:${model}`;

  return [
    "No commit was created: this repository requires every commit Claude Code makes to disclose it with an Assisted-by trailer that names the model in use (CONTRIBUTING.md, Commits and pull requests).",
    "The `attribution` settings in .claude/settings.json name the same trailer with a placeholder, which Claude Code does not fill in: write the ID itself.",
    "Run the command again with this argument on every `git commit` in it, in place of any other Claude Code trailer:",
    "",
    `  --trailer "Assisted-by: ${agent}"`,
    ...(model === undefined
      ? [
          "",
          "Claude Code did not report the model. If you know its exact ID, append it as `Claude Code:<model-id>`.",
        ]
      : []),
  ].join("\n");
};

const main = async (): Promise<void> => {
  const reason = denialReason(JSON.parse(await text(process.stdin)));

  if (reason === undefined) {
    return;
  }

  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: reason,
      },
    })
  );
};

if (import.meta.main) {
  await main();
}
