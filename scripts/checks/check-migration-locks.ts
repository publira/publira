/**
 * Fails when an up migration this branch adds takes a long lock on a table
 * that already holds rows:
 *
 *     node scripts/checks/check-migration-locks.ts
 *
 * An upgrade runs `db migrate` while the previous release keeps serving, and
 * golang-migrate runs each file as one transaction. A `CHECK` or a foreign key
 * added valid to an existing table is checked against every row while the
 * table is locked, a column added with one is checked the same way, and a
 * `CREATE INDEX` without `CONCURRENTLY` blocks every write until the index is
 * built, so a busy table stops answering for as long as the scan takes. The
 * constraint is added `NOT VALID` instead and validated by a later migration,
 * whose `VALIDATE CONSTRAINT` lets reads and writes go on, and the index is
 * built `CONCURRENTLY` in a file of its own.
 *
 * A table the same migration creates is empty, so nothing here applies to it.
 * A statement whose lock is short enough to accept, such as one on a table that
 * holds a single row, says why in a `-- migration-lock: <reason>` comment
 * directly above it or inside it.
 *
 * Only the migrations added since `PUBLIRA_MIGRATION_BASE_REF` (`origin/main`
 * when unset) are read: the ones already applied are append-only and stay as
 * they are. CI runs this in `Test / DB Migrations`.
 */

import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";

import { annotationCommand } from "../shared/workflow-command.ts";

const run = promisify(execFile);

/** The comment that accepts a statement's lock, with the reason after it. */
const EXEMPTION = /(?:^|\s)migration-lock:\s*\S/u;

/** An identifier, plain or double-quoted. */
const IDENT = String.raw`(?:"(?:[^"]|"")+"|[A-Za-z_][\w$]*)`;

/** A table name, optionally schema-qualified. */
const TABLE = String.raw`(?:(?<schema>${IDENT})\s*\.\s*)?(?<table>${IDENT})`;

/**
 * A table the statement creates. One created `IF NOT EXISTS` may be a table
 * that already holds rows, and a temporary one may stand in for a table of the
 * same name in `public`, so neither is taken as new.
 */
const CREATE_TABLE = new RegExp(
  String.raw`^CREATE\s+(?:(?:GLOBAL|LOCAL)\s+)?(?:(?<temporary>TEMP|TEMPORARY)\s+|UNLOGGED\s+)?TABLE\s+(?!IF\s+NOT\s+EXISTS\b)${TABLE}`,
  "iu"
);

const CREATE_INDEX = new RegExp(
  String.raw`^CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?<concurrently>CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?(?:(?!ON\b)${IDENT}\s+)?ON\s+(?:ONLY\s+)?${TABLE}`,
  "iu"
);

const ALTER_TABLE = new RegExp(
  String.raw`^ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?${TABLE}\s*\*?\s+(?<actions>[\s\S]*)$`,
  "iu"
);

/** A table a foreign key refers to, which the statement locks as well. */
const REFERENCES = new RegExp(
  String.raw`\bREFERENCES\s+(?:ONLY\s+)?${TABLE}`,
  "giu"
);

const TABLE_CONSTRAINT = new RegExp(
  String.raw`^ADD\s+(?:CONSTRAINT\s+(${IDENT})\s+)?(CHECK|FOREIGN\s+KEY|UNIQUE|PRIMARY\s+KEY|EXCLUDE)\b`,
  "iu"
);

const VALIDATE_CONSTRAINT = new RegExp(
  String.raw`^VALIDATE\s+CONSTRAINT\s+(${IDENT})`,
  "iu"
);

/** The option that skips the scan, which ends its constraint's clause. */
const NOT_VALID = /\bNOT\s+VALID$/iu;

/** A new name for the table, which keeps its rows and the locks on it. */
const RENAME = new RegExp(
  String.raw`^(?:RENAME\s+TO\s+(?<table>${IDENT})|SET\s+SCHEMA\s+(?<schema>${IDENT}))$`,
  "iu"
);

/** A statement of a migration, with its strings and comments taken out. */
export interface Statement {
  /** The SQL with every string literal emptied and every comment removed. */
  code: string;
  /** The comments above the statement, since the one before it, and inside it. */
  comments: string[];
  /** The 1-based line the statement starts on. */
  line: number;
}

export interface Finding {
  line: number;
  message: string;
}

/** Where the block comment opening at `index` ends; PostgreSQL nests them. */
const blockCommentEnd = (sql: string, index: number): number => {
  let depth = 0;
  let cursor = index;

  do {
    if (sql.startsWith("/*", cursor)) {
      depth += 1;
      cursor += 2;
    } else if (sql.startsWith("*/", cursor)) {
      depth -= 1;
      cursor += 2;
    } else {
      cursor += 1;
    }
  } while (depth > 0 && cursor < sql.length);

  return cursor;
};

/**
 * Where the text quoted by `quote` from `index` ends, past the closing quote. A
 * doubled quote stands for one, and `backslash` also lets a backslash escape the
 * next character, as it does in an E'...' string.
 */
const quotedEnd = (
  sql: string,
  index: number,
  quote: string,
  backslash: boolean
): number => {
  let cursor = index + 1;

  while (cursor < sql.length) {
    if (backslash && sql[cursor] === "\\") {
      cursor += 2;
    } else if (sql[cursor] === quote && sql[cursor + 1] === quote) {
      cursor += 2;
    } else if (sql[cursor] === quote) {
      return cursor + 1;
    } else {
      cursor += 1;
    }
  }

  return cursor;
};

/** A dollar-quoted body's opening tag at `index`, after the code before it. */
const dollarTag = (
  sql: string,
  index: number,
  before: string
): string | undefined =>
  /\w$/u.test(before)
    ? undefined
    : /^\$(?:[A-Za-z_]\w*)?\$/u.exec(sql.slice(index))?.[0];

/**
 * What the text at `index` is when it is not plain code: a comment, a string
 * literal, a quoted identifier, or a dollar-quoted body, and where it ends.
 */
const readToken = (
  sql: string,
  index: number,
  before: string
):
  | { end: number; kind: "comment"; text: string }
  | { end: number; kind: "literal" | "identifier" }
  | undefined => {
  if (sql.startsWith("--", index)) {
    const newline = sql.indexOf("\n", index);
    const end = newline === -1 ? sql.length : newline;

    return { end, kind: "comment", text: sql.slice(index + 2, end) };
  }

  if (sql.startsWith("/*", index)) {
    const end = blockCommentEnd(sql, index);

    return {
      end,
      kind: "comment",
      text: sql.slice(index + 2, Math.max(index + 2, end - 2)),
    };
  }

  if (sql[index] === "'") {
    const backslash = /(?:^|\W)[eE]$/u.test(before);

    return { end: quotedEnd(sql, index, "'", backslash), kind: "literal" };
  }

  if (sql[index] === '"') {
    return { end: quotedEnd(sql, index, '"', false), kind: "identifier" };
  }

  const tag = dollarTag(sql, index, before);

  if (tag === undefined) {
    return;
  }

  const close = sql.indexOf(tag, index + tag.length);

  return {
    end: close === -1 ? sql.length : close + tag.length,
    kind: "literal",
  };
};

/** The statement whose first character is at `start` of `sql`. */
const statement = (
  sql: string,
  start: number,
  code: string,
  comments: string[]
): Statement => ({
  comments,
  code: code.trim(),
  line: sql.slice(0, start).split("\n").length,
});

/**
 * Splits `sql` into statements at the semicolons outside string literals,
 * quoted identifiers, dollar-quoted bodies, and comments.
 */
export const splitStatements = (sql: string): Statement[] => {
  const statements: Statement[] = [];
  let code = "";
  let comments: string[] = [];
  let start = -1;
  let index = 0;

  while (index < sql.length) {
    const char = sql[index];
    const token = readToken(sql, index, code);

    if (token?.kind === "comment") {
      comments.push(token.text);
      code += " ";
      index = token.end;
    } else if (char === ";") {
      if (start !== -1) {
        statements.push(statement(sql, start, code, comments));
      }

      code = "";
      comments = [];
      start = -1;
      index += 1;
    } else {
      if (start === -1 && /\S/u.test(char)) {
        start = index;
      }

      const end = token?.end ?? index + 1;

      // A literal is emptied, so no keyword inside one reads as SQL.
      code += token?.kind === "literal" ? "''" : sql.slice(index, end);
      index = end;
    }
  }

  if (start !== -1) {
    statements.push(statement(sql, start, code, comments));
  }

  return statements;
};

/** The name PostgreSQL resolves an identifier to. */
const resolve = (identifier: string): string =>
  identifier.startsWith('"')
    ? identifier.slice(1, -1).replaceAll('""', '"')
    : identifier.toLowerCase();

/**
 * The table a statement names, as the migrations' search path resolves it: an
 * unqualified name is in `public`, and only another schema is written out.
 */
const tableName = (groups: Record<string, string | undefined>): string => {
  const schema =
    groups.schema === undefined ? "public" : resolve(groups.schema);

  const table = resolve(groups.table ?? "");

  return schema === "public" ? table : `${schema}.${table}`;
};

/**
 * Splits an `ALTER TABLE`'s actions at the commas outside parentheses,
 * brackets, and quoted identifiers, so an `ARRAY[1, 2]` or a `"price,check"`
 * stays in its action.
 */
const splitActions = (actions: string): string[] => {
  const parts: string[] = [];
  let depth = 0;
  let quoted = false;
  let current = "";

  for (const char of actions) {
    // A doubled quote inside a quoted identifier closes and reopens it, which
    // leaves it open.
    if (char === '"') {
      quoted = !quoted;
    } else if (!quoted && (char === "(" || char === "[")) {
      depth += 1;
    } else if (!quoted && (char === ")" || char === "]")) {
      depth -= 1;
    }

    if (char === "," && depth === 0 && !quoted) {
      parts.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }

  parts.push(current.trim());

  return parts.filter((part) => part !== "");
};

const constraintKind = (keyword: string): string =>
  keyword.toUpperCase().startsWith("FOREIGN") ? "foreign key" : "CHECK";

/** What a migration has done so far that a later statement depends on. */
interface Context {
  /** The tables the migration creates, which hold no rows yet. */
  created: Set<string>;
  /**
   * The tables a statement so far alters, indexes, or names in a foreign key,
   * other than to validate a constraint. The lock it takes is held until the
   * migration commits.
   */
  locked: Set<string>;
}

/** Why one action of an `ALTER TABLE` on `table` locks it for a scan, if it does. */
const checkAction = (
  action: string,
  table: string,
  context: Context
): string | undefined => {
  const validate = VALIDATE_CONSTRAINT.exec(action);

  if (validate !== null) {
    const name = resolve(validate[1]);

    return context.locked.has(table) && !context.created.has(table)
      ? `${name} on ${table} is validated in a migration that alters, indexes, or refers to ${table} before or beside it, so the scan runs under that statement's lock. Validate it in a migration of its own.`
      : undefined;
  }

  const constraint = TABLE_CONSTRAINT.exec(action);

  if (constraint === null) {
    return /^ADD\b/iu.test(action) &&
      /\b(?:CHECK\s*\(|REFERENCES\b)/iu.test(action) &&
      !context.created.has(table)
      ? `A column added to ${table} with a CHECK or a foreign key has it checked against every row while the table is locked. Add the column on its own, then the constraint NOT VALID, and validate it in a later migration.`
      : undefined;
  }

  const [, name, keyword] = constraint;

  if (!/^(?:CHECK|FOREIGN)/iu.test(keyword)) {
    return;
  }

  if (NOT_VALID.test(action) || context.created.has(table)) {
    return;
  }

  const added = `${constraintKind(keyword)} added valid to ${table}`;

  const subject =
    name === undefined ? `A ${added}` : `${resolve(name)}, a ${added},`;

  return `${subject} is checked against every row while the table is locked. Add it NOT VALID and validate it in a later migration.`;
};

/** Records the tables the foreign keys in `code` refer to as locked. */
const lockReferences = (code: string, context: Context) => {
  for (const reference of code.matchAll(REFERENCES)) {
    if (reference.groups !== undefined) {
      context.locked.add(tableName(reference.groups));
    }
  }
};

/** Why a statement locks an existing table for a scan, once per reason. */
const checkStatement = (code: string, context: Context): string[] => {
  if (
    /^CREATE\s+(?:(?:GLOBAL|LOCAL|TEMP|TEMPORARY|UNLOGGED)\s+)*TABLE\b/iu.test(
      code
    )
  ) {
    lockReferences(code, context);

    return [];
  }

  const index = CREATE_INDEX.exec(code);

  if (index?.groups !== undefined) {
    const table = tableName(index.groups);

    if (index.groups.concurrently !== undefined) {
      return [];
    }

    context.locked.add(table);

    return context.created.has(table)
      ? []
      : [
          `CREATE INDEX on ${table} blocks every write to it until the index is built. Use CREATE INDEX CONCURRENTLY, alone in its migration.`,
        ];
  }

  const alter = ALTER_TABLE.exec(code);

  if (alter?.groups === undefined) {
    return [];
  }

  const table = tableName(alter.groups);
  const actions = splitActions(alter.groups.actions ?? "");
  const renamed = RENAME.exec(actions.join(","))?.groups;

  if (renamed !== undefined) {
    // RENAME and SET SCHEMA stand alone in their statement.
    const name = tableName({
      schema: renamed.schema ?? alter.groups.schema,
      table: renamed.table ?? alter.groups.table,
    });

    context.locked.add(name);

    if (context.created.has(table)) {
      context.created.add(name);
    }
  }

  // The statement takes the strongest lock any of its actions needs before it
  // runs the first one, so an action beside a validation counts wherever it is
  // written.
  for (const action of actions) {
    if (!VALIDATE_CONSTRAINT.test(action)) {
      context.locked.add(table);
      lockReferences(action, context);
    }
  }

  return actions.flatMap((action) => checkAction(action, table, context) ?? []);
};

/** The statements of an up migration that lock an existing table for a scan. */
export const findLockingStatements = (sql: string): Finding[] => {
  const statements = splitStatements(sql);
  const context: Context = { created: new Set(), locked: new Set() };

  for (const { code } of statements) {
    const groups = CREATE_TABLE.exec(code)?.groups;

    if (groups !== undefined && groups.temporary === undefined) {
      context.created.add(tableName(groups));
    }
  }

  return statements.flatMap(({ code, comments, line }) => {
    // Checked even when exempt, so the lock it takes is recorded.
    const messages = checkStatement(code, context);

    return comments.some((comment) => EXEMPTION.test(comment))
      ? []
      : messages.map((message) => ({ line, message }));
  });
};

const main = async () => {
  const base = process.env.PUBLIRA_MIGRATION_BASE_REF || "origin/main";
  const toplevel = await run("git", ["rev-parse", "--show-toplevel"]);
  const root = toplevel.stdout.trim();

  try {
    await run("git", ["rev-parse", "--verify", "--quiet", `${base}^{commit}`], {
      cwd: root,
    });
  } catch {
    console.error(
      `${base} is not in this repository. Run 'git fetch origin main' first, or set PUBLIRA_MIGRATION_BASE_REF.`
    );
    process.exitCode = 1;

    return;
  }

  const { stdout } = await run(
    "git",
    [
      "diff",
      "--name-only",
      "--diff-filter=A",
      `${base}...HEAD`,
      "--",
      "db/migrations/",
    ],
    { cwd: root }
  );

  const paths = stdout
    .split("\n")
    .filter((path) => path.endsWith(".up.sql"))
    .toSorted();

  const migrations = await Promise.all(
    paths.map(async (path) => ({
      path,
      sql: await readFile(`${root}/${path}`, "utf-8"),
    }))
  );

  let failed = false;

  for (const { path, sql } of migrations) {
    for (const { line, message } of findLockingStatements(sql)) {
      const accept = `${message} If the lock is short enough to accept, say why in a '-- migration-lock: <reason>' comment above the statement.`;

      console.error(
        process.env.GITHUB_ACTIONS
          ? annotationCommand("error", { line, file: path, message: accept })
          : `${path}:${line}: ${accept}`
      );
      failed = true;
    }
  }

  if (failed) {
    process.exitCode = 1;

    return;
  }

  console.log(
    `db/migrations/: none of the ${paths.length} up migration(s) this branch adds locks an existing table for a scan.`
  );
};

if (process.argv[1] === import.meta.filename) {
  await main();
}
