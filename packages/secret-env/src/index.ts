import { readFileSync } from "node:fs";

/**
 * Ends the name of the variable that holds the path of a secret's file:
 * `PUBLIRA_AUTH_SECRET_FILE` for `PUBLIRA_AUTH_SECRET`.
 */
export const SECRET_FILE_SUFFIX = "_FILE";

/**
 * File contents by path. The Go processes read their secrets once, at
 * startup, and these are read on every request, so a file is read once a
 * process too: a rotated secret takes a restart either way.
 */
const fileContents = new Map<string, string>();

const readSecretFile = (fileName: string, path: string): string => {
  const cached = fileContents.get(path);

  if (cached !== undefined) {
    return cached;
  }

  let raw: string;

  try {
    raw = readFileSync(path, "utf-8");
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);

    throw new Error(`${fileName}: ${reason}`, { cause: error });
  }

  const content = raw.trim();

  fileContents.set(path, content);

  return content;
};

/**
 * The secret `name` configures, without the white space around it: the
 * content of the file `name` + {@link SECRET_FILE_SUFFIX} names, or else
 * `name`'s own value, by the rules `publira server` reads its own secrets with
 * (`server/internal/secretenv`). A process's environment can be read from
 * `/proc/<pid>/environ` and from `docker inspect`, and a file mounted into the
 * container cannot, so the file is the form a deployment gives a secret in.
 *
 * An empty variable reads as unset, and `""` is returned when neither is set,
 * which leaves the caller to decide whether the secret is required. Setting
 * both throws rather than picking one, since either answer would leave an
 * operator running on a value they meant to replace, and so does a file that
 * cannot be read. An error names the variables and the path, and never quotes
 * what the file or the variable holds.
 */
export const readSecretEnv = (name: string): string => {
  const fileName = `${name}${SECRET_FILE_SUFFIX}`;
  const path = process.env[fileName]?.trim() ?? "";
  const value = process.env[name]?.trim() ?? "";

  if (path === "") {
    return value;
  }

  if (value !== "") {
    throw new Error(`${name} and ${fileName} are both set; set one of them`);
  }

  return readSecretFile(fileName, path);
};
