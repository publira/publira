import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readSecretEnv, SECRET_FILE_SUFFIX } from "./index";

const NAME = "PUBLIRA_TEST_SECRET";
const FILE_NAME = `${NAME}${SECRET_FILE_SUFFIX}`;

/** The error `read` throws; fails the test when it throws none. */
const errorOf = (read: () => string): Error => {
  try {
    read();
  } catch (error) {
    if (error instanceof Error) {
      return error;
    }

    throw error;
  }

  throw new Error("expected the read to be refused");
};

const isReadable = (file: string): boolean => {
  try {
    readFileSync(file);

    return true;
  } catch {
    return false;
  }
};

let directory: string;
let files = 0;

const writeSecret = (content: string): string => {
  files += 1;
  const file = path.join(directory, `secret-${files}`);

  writeFileSync(file, content, { mode: 0o600 });

  return file;
};

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), "secret-env-"));
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(directory, { force: true, recursive: true });
});

describe("readSecretEnv", () => {
  it("reads the file the _FILE variable names", () => {
    vi.stubEnv(NAME, "");
    // The line break an editor or `echo` ends the file with is not part of
    // the secret.
    vi.stubEnv(FILE_NAME, writeSecret("from-the-file\n"));

    expect(readSecretEnv(NAME)).toBe("from-the-file");
  });

  it("reads the variable when no file is named", () => {
    vi.stubEnv(NAME, "  from-the-variable  ");
    vi.stubEnv(FILE_NAME, "");

    expect(readSecretEnv(NAME)).toBe("from-the-variable");
  });

  it("answers an empty string when neither is set", () => {
    vi.stubEnv(NAME, undefined);
    vi.stubEnv(FILE_NAME, undefined);

    expect(readSecretEnv(NAME)).toBe("");
  });

  it("refuses both, without quoting either", () => {
    vi.stubEnv(NAME, "from-the-variable");
    vi.stubEnv(FILE_NAME, writeSecret("from-the-file"));

    const { message } = errorOf(() => readSecretEnv(NAME));

    expect(message).toContain(FILE_NAME);
    expect(message).not.toContain("from-the-variable");
    expect(message).not.toContain("from-the-file");
  });

  it("refuses a missing file", () => {
    vi.stubEnv(NAME, "");
    vi.stubEnv(FILE_NAME, path.join(directory, "absent"));

    expect(() => readSecretEnv(NAME)).toThrow(FILE_NAME);
  });

  it("refuses an unreadable file, without quoting it", (context) => {
    const file = writeSecret("do-not-print-me");

    chmodSync(file, 0);

    if (isReadable(file)) {
      context.skip("this user reads a file whatever its mode, as root does");
    }

    vi.stubEnv(NAME, "");
    vi.stubEnv(FILE_NAME, file);

    const { message } = errorOf(() => readSecretEnv(NAME));

    expect(message).toContain(FILE_NAME);
    expect(message).not.toContain("do-not-print-me");
  });
});
