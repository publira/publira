import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { promisify } from "node:util";

import { findLockingStatements } from "./check-migration-locks.ts";

const run = promisify(execFile);

const sql = (...lines: string[]): string => `${lines.join("\n")}\n`;

/** The finding messages, each prefixed with the line it was reported on. */
const check = (migration: string): string[] =>
  findLockingStatements(migration).map(
    ({ line, message }) => `${line}: ${message}`
  );

describe("findLockingStatements", () => {
  it("rejects a CHECK added valid to a table the migration does not create", () => {
    assert.deepEqual(
      check(
        sql(
          "-- Bound the price.",
          "ALTER TABLE ONLY episodes",
          "    ADD CONSTRAINT episodes_price_check CHECK ((price >= 0));"
        )
      ),
      [
        "2: episodes_price_check, a CHECK added valid to episodes, is checked against every row while the table is locked. Add it NOT VALID and validate it in a later migration.",
      ]
    );
  });

  it("reads NOT VALID only as the option that ends the constraint", () => {
    assert.equal(
      check(
        sql(
          "ALTER TABLE episodes ADD CONSTRAINT valid_requires_review CHECK (NOT valid OR reviewed_at IS NOT NULL);"
        )
      ).length,
      1
    );
  });

  it("reads a quoted constraint name with a comma in it as one name", () => {
    assert.deepEqual(
      check(
        sql(
          'ALTER TABLE episodes ADD CONSTRAINT "price,""check""" CHECK (price >= 0);'
        )
      ),
      [
        '1: price,"check", a CHECK added valid to episodes, is checked against every row while the table is locked. Add it NOT VALID and validate it in a later migration.',
      ]
    );
  });

  it("rejects a foreign key added valid, named or not", () => {
    assert.deepEqual(
      check(
        sql(
          "ALTER TABLE purchases ADD FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id);",
          "ALTER TABLE purchases ADD CONSTRAINT purchases_series_fkey FOREIGN KEY (series_id) REFERENCES series (id);"
        )
      ),
      [
        "1: A foreign key added valid to purchases is checked against every row while the table is locked. Add it NOT VALID and validate it in a later migration.",
        "2: purchases_series_fkey, a foreign key added valid to purchases, is checked against every row while the table is locked. Add it NOT VALID and validate it in a later migration.",
      ]
    );
  });

  it("passes a constraint added NOT VALID and validated by the next migration", () => {
    assert.deepEqual(
      check(
        sql(
          "ALTER TABLE ONLY episodes",
          "    DROP CONSTRAINT episodes_price_check,",
          "    ADD CONSTRAINT episodes_price_check CHECK ((price >= 0)) NOT VALID;",
          "ALTER TABLE ONLY purchases",
          "    ADD CONSTRAINT purchases_series_fkey FOREIGN KEY (series_id) REFERENCES series (id) NOT VALID;"
        )
      ),
      []
    );
    assert.deepEqual(
      check(
        sql(
          "ALTER TABLE ONLY episodes VALIDATE CONSTRAINT episodes_price_check;"
        )
      ),
      []
    );
  });

  it("rejects a validation on a table the same migration adds a constraint to NOT VALID, named or not", () => {
    assert.deepEqual(
      check(
        sql(
          "ALTER TABLE episodes ADD CONSTRAINT episodes_price_check CHECK (price >= 0) NOT VALID;",
          "",
          "ALTER TABLE episodes VALIDATE CONSTRAINT episodes_price_check;",
          // PostgreSQL names an unnamed constraint itself.
          "ALTER TABLE purchases ADD CHECK (amount >= 0) NOT VALID;",
          "ALTER TABLE purchases VALIDATE CONSTRAINT purchases_amount_check;"
        )
      ),
      [
        "3: episodes_price_check on episodes is validated in a migration that alters, indexes, or refers to episodes before or beside it, so the scan runs under that statement's lock. Validate it in a migration of its own.",
        "5: purchases_amount_check on purchases is validated in a migration that alters, indexes, or refers to purchases before or beside it, so the scan runs under that statement's lock. Validate it in a migration of its own.",
      ]
    );
  });

  it("rejects a validation written before a NOT VALID addition in the same statement", () => {
    assert.deepEqual(
      check(
        sql(
          "ALTER TABLE episodes VALIDATE CONSTRAINT old_check, ADD CHECK (price >= 0) NOT VALID;"
        )
      ),
      [
        "1: old_check on episodes is validated in a migration that alters, indexes, or refers to episodes before or beside it, so the scan runs under that statement's lock. Validate it in a migration of its own.",
      ]
    );
  });

  it("rejects a validation beside or after any other change that locks its table", () => {
    assert.deepEqual(
      check(
        sql(
          "ALTER TABLE episodes ADD COLUMN note text, VALIDATE CONSTRAINT episodes_price_check;",
          "CREATE INDEX idx_purchases_amount ON purchases (amount);",
          "ALTER TABLE purchases VALIDATE CONSTRAINT purchases_amount_check;",
          // A foreign key locks the table it refers to as well.
          "ALTER TABLE coin_grants ADD FOREIGN KEY (series_id) REFERENCES public.series (id) NOT VALID;",
          "ALTER TABLE series VALIDATE CONSTRAINT series_price_check;",
          "CREATE TABLE series_notes (series_id uuid REFERENCES episodes (id));",
          "ALTER TABLE episodes VALIDATE CONSTRAINT episodes_title_check;"
        )
      ).map((finding) => finding.split(":")[0]),
      ["1", "2", "3", "5", "7"]
    );
  });

  it("follows a table's locks to the name it is renamed to", () => {
    assert.deepEqual(
      check(
        sql(
          "ALTER TABLE episodes RENAME TO published_episodes;",
          "ALTER TABLE published_episodes VALIDATE CONSTRAINT episodes_price_check;",
          "ALTER TABLE purchases SET SCHEMA archive;",
          "ALTER TABLE archive.purchases VALIDATE CONSTRAINT purchases_amount_check;",
          "CREATE TABLE drafts (id uuid);",
          "ALTER TABLE drafts RENAME TO draft_episodes;",
          "CREATE INDEX idx_draft_episodes_id ON draft_episodes (id);"
        )
      ).map((finding) => finding.split(":")[0]),
      ["2", "4"]
    );
  });

  it("passes a validation before the migration's other changes to its table", () => {
    assert.deepEqual(
      check(
        sql(
          "ALTER TABLE episodes VALIDATE CONSTRAINT episodes_price_check;",
          "ALTER TABLE episodes ADD COLUMN note text;"
        )
      ),
      []
    );
  });

  it("passes a validation on another table than the one given a NOT VALID constraint", () => {
    assert.deepEqual(
      check(
        sql(
          "ALTER TABLE episodes ADD CONSTRAINT positive_price CHECK (price > 0) NOT VALID;",
          "ALTER TABLE purchases VALIDATE CONSTRAINT positive_price;"
        )
      ),
      []
    );
  });

  it("rejects a column added with a CHECK or a reference, and passes one added without", () => {
    assert.deepEqual(
      check(
        sql(
          "ALTER TABLE episode_listings ADD COLUMN preview_page_count integer NOT NULL DEFAULT 0 CHECK (preview_page_count >= 0);",
          "ALTER TABLE episodes ADD COLUMN label_id uuid REFERENCES labels (id);",
          "ALTER TABLE episodes ADD COLUMN revision bigint DEFAULT 1 NOT NULL, ADD COLUMN note text;",
          "ALTER TABLE episodes ADD COLUMN allowed_counts integer[] DEFAULT ARRAY[1, 2] CHECK (cardinality(allowed_counts) > 0);"
        )
      ),
      [
        "1: A column added to episode_listings with a CHECK or a foreign key has it checked against every row while the table is locked. Add the column on its own, then the constraint NOT VALID, and validate it in a later migration.",
        "2: A column added to episodes with a CHECK or a foreign key has it checked against every row while the table is locked. Add the column on its own, then the constraint NOT VALID, and validate it in a later migration.",
        "4: A column added to episodes with a CHECK or a foreign key has it checked against every row while the table is locked. Add the column on its own, then the constraint NOT VALID, and validate it in a later migration.",
      ]
    );
  });

  it("rejects CREATE INDEX without CONCURRENTLY on a table the migration does not create", () => {
    assert.deepEqual(
      check(
        sql(
          "CREATE INDEX idx_coin_transactions_kind ON coin_transactions (tenant_id, kind);",
          "CREATE UNIQUE INDEX IF NOT EXISTS ON ONLY public.purchases (id);"
        )
      ),
      [
        "1: CREATE INDEX on coin_transactions blocks every write to it until the index is built. Use CREATE INDEX CONCURRENTLY, alone in its migration.",
        "2: CREATE INDEX on purchases blocks every write to it until the index is built. Use CREATE INDEX CONCURRENTLY, alone in its migration.",
      ]
    );
    assert.deepEqual(
      check(
        sql(
          "CREATE INDEX CONCURRENTLY idx_coin_transactions_kind ON coin_transactions (tenant_id, kind);"
        )
      ),
      []
    );
  });

  it("passes every statement on a table the same migration creates", () => {
    assert.deepEqual(
      check(
        sql(
          'CREATE TABLE public."Coin_Packs" (id uuid PRIMARY KEY, price integer);',
          'ALTER TABLE ONLY "Coin_Packs" ADD CONSTRAINT coin_packs_price_check CHECK (price > 0);',
          'ALTER TABLE "Coin_Packs" ADD COLUMN tenant_id uuid REFERENCES tenants (id);',
          'CREATE INDEX idx_coin_packs_price ON public."Coin_Packs" (price);'
        )
      ),
      []
    );
  });

  it("does not take a table created IF NOT EXISTS as one without rows", () => {
    assert.deepEqual(
      check(
        sql(
          "CREATE TABLE IF NOT EXISTS episodes (id uuid);",
          "CREATE INDEX idx_episodes_price ON episodes (price);"
        )
      ),
      [
        "2: CREATE INDEX on episodes blocks every write to it until the index is built. Use CREATE INDEX CONCURRENTLY, alone in its migration.",
      ]
    );
  });

  it("does not take a temporary table, or one in another schema, for the table of its name in public", () => {
    assert.deepEqual(
      check(
        sql(
          "CREATE TEMP TABLE episodes (id uuid);",
          "CREATE TABLE archive.purchases (id uuid);",
          "CREATE INDEX idx_episodes_price ON public.episodes (price);",
          "CREATE INDEX idx_purchases_amount ON purchases (amount);",
          "CREATE INDEX idx_archive_purchases ON archive.purchases (amount);"
        )
      ).map((finding) => finding.split(":")[0]),
      ["3", "4"]
    );
  });

  it("passes a statement whose comment says why its lock is accepted", () => {
    assert.deepEqual(
      check(
        sql(
          "-- CONSTRAINT: platform_policy_config_limit_check",
          "-- migration-lock: platform_policy_config holds a single row.",
          "ALTER TABLE ONLY platform_policy_config",
          "    ADD CONSTRAINT platform_policy_config_limit_check CHECK (limit_value > 0);",
          "ALTER TABLE ONLY tenant_config",
          "    /* migration-lock: one row per tenant, read only by the console. */",
          "    ADD CONSTRAINT tenant_config_rate_check CHECK (rate > 0);"
        )
      ),
      []
    );
  });

  it("does not take a comment without the marker, or the marker without a reason, as one", () => {
    assert.equal(
      check(
        sql(
          "-- platform_policy_config holds a single row.",
          "ALTER TABLE platform_policy_config ADD CONSTRAINT platform_policy_config_limit_check CHECK (limit_value > 0);",
          "-- migration-lock:",
          "ALTER TABLE platform_policy_config ADD CONSTRAINT platform_policy_config_other_check CHECK (other > 0);"
        )
      ).length,
      2
    );
  });

  it("holds the marker to the statement directly below it", () => {
    assert.deepEqual(
      check(
        sql(
          "-- migration-lock: platform_policy_config holds a single row.",
          "ALTER TABLE platform_policy_config ADD CONSTRAINT platform_policy_config_limit_check CHECK (limit_value > 0);",
          "ALTER TABLE episodes ADD CONSTRAINT episodes_price_check CHECK (price >= 0);"
        )
      ).map((finding) => finding.split(":")[0]),
      ["3"]
    );
  });

  it("reads past semicolons and keywords inside strings, bodies, and comments", () => {
    assert.deepEqual(
      check(
        sql(
          "/* CREATE INDEX idx ON episodes (id); /* nested; */ still a comment; */",
          "COMMENT ON TABLE episodes IS 'ALTER TABLE episodes ADD CHECK (x); it''s data';",
          "COMMENT ON COLUMN episodes.note IS E'escaped \\' CREATE INDEX i ON episodes (id);';",
          "CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $body$",
          "BEGIN",
          "  EXECUTE 'CREATE INDEX i ON episodes (id)';",
          "END;",
          "$body$;",
          "DO $$ BEGIN PERFORM 1; END $$;",
          "ALTER TABLE episodes ADD CONSTRAINT episodes_price_check CHECK (price >= 0);"
        )
      ),
      [
        "10: episodes_price_check, a CHECK added valid to episodes, is checked against every row while the table is locked. Add it NOT VALID and validate it in a later migration.",
      ]
    );
  });

  it("passes the migrations on main that add a constraint NOT VALID and validate it next", async () => {
    const names = [
      "20261008150420_provider_test_purchases",
      "20261008150421_validate_purchase_test_check",
      "20260916132546_validate_reading_layout_checks",
    ];

    const migrations = await Promise.all(
      names.map((name) =>
        readFile(
          new URL(`../../db/migrations/${name}.up.sql`, import.meta.url),
          "utf-8"
        )
      )
    );

    for (const [index, migration] of migrations.entries()) {
      assert.deepEqual(check(migration), [], names[index]);
    }
  });
});

describe("check-migration-locks", () => {
  const script = path.join(import.meta.dirname, "check-migration-locks.ts");
  let repository: string;

  const git = (...args: string[]) =>
    run(
      "git",
      [
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd: repository }
    );

  const commit = async (file: string, contents: string): Promise<void> => {
    await mkdir(path.join(repository, "db/migrations"), { recursive: true });
    await writeFile(path.join(repository, "db/migrations", file), contents);
    await git("add", ".");
    await git("commit", "--quiet", "-m", file);
  };

  /** The script's exit code and standard error, run against `main`. */
  const runScript = async (
    entry = script
  ): Promise<{ code: number; stderr: string }> => {
    try {
      await run(process.execPath, [entry], {
        cwd: repository,
        env: {
          ...process.env,
          PUBLIRA_MIGRATION_BASE_REF: "main",
          GITHUB_ACTIONS: "",
        },
      });

      return { code: 0, stderr: "" };
    } catch (error) {
      // SAFETY: execFile rejects a child that exits non-zero with an Error
      // carrying its exit code and the output it wrote.
      const { code, stderr } = error as { code: number; stderr: string };

      return { code, stderr };
    }
  };

  beforeEach(async () => {
    repository = await mkdtemp(path.join(tmpdir(), "check-migration-locks-"));
    await git("init", "--quiet", "--initial-branch=main");
    // Already applied: the check leaves it alone.
    await commit(
      "20260101000000_episodes.up.sql",
      sql("ALTER TABLE episodes ADD CONSTRAINT old_check CHECK (price >= 0);")
    );
    await git("switch", "--quiet", "-c", "feature");
  });

  afterEach(async () => {
    await rm(repository, { force: true, recursive: true });
  });

  it("passes a branch that adds no migration, whatever the ones on main hold", async () => {
    assert.deepEqual(await runScript(), { code: 0, stderr: "" });
  });

  it("fails a branch that adds a valid CHECK to an existing table", async () => {
    await commit(
      "20260102000000_price.up.sql",
      sql(
        "",
        "ALTER TABLE episodes ADD CONSTRAINT episodes_price_check CHECK (price >= 0);"
      )
    );
    await commit(
      "20260102000000_price.down.sql",
      sql("CREATE INDEX i ON x (y);")
    );

    const { code, stderr } = await runScript();

    assert.equal(code, 1);
    assert.match(
      stderr,
      /^db\/migrations\/20260102000000_price\.up\.sql:2: episodes_price_check, a CHECK added valid to episodes/mu
    );
    assert.doesNotMatch(stderr, /down\.sql|20260101000000/u);
  });

  it("runs when it is started through a symbolic link", async () => {
    await commit(
      "20260102000000_price.up.sql",
      sql("ALTER TABLE episodes ADD CONSTRAINT c CHECK (price >= 0);")
    );

    const link = path.join(repository, "linked.ts");
    await symlink(script, link);

    const { code, stderr } = await runScript(link);

    assert.equal(code, 1);
    assert.match(stderr, /20260102000000_price\.up\.sql:1: /u);
  });
});
