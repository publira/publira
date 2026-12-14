package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"

	"github.com/golang-migrate/migrate/v4"

	"github.com/publira/publira/server/internal/dbmigrate"
	"github.com/publira/publira/server/internal/logging"
	"github.com/publira/publira/server/internal/secretenv"
)

var dbGroup = commandGroup{
	name:    "db",
	summary: "Apply the database migrations, create the login roles, report the schema version, reseal stored secrets, and derive their hints again",
	note:    "The db commands connect with PUBLIRA_DB_URL and nothing else.",
	commands: []command{
		{
			name:    "migrate",
			summary: "Apply every pending migration in db/migrations",
			setup:   migrationSetup(runDBMigrate),
		},
		{
			name:    "version",
			summary: "Print the schema version and whether the database is dirty",
			setup:   migrationSetup(runDBVersion),
		},
		dbRolesCommand,
		dbResealCommand,
		dbRehintCommand,
	},
}

// migrationSetup is the setup of a db command that works on the migrations,
// logging to stdout. run logs its own failure, so the returned error only
// decides the exit status.
func migrationSetup(run func(logger *slog.Logger, stdout io.Writer, m *migrate.Migrate) error) func(*commandFlags) func(context.Context, *commandEnv) error {
	return func(*commandFlags) func(context.Context, *commandEnv) error {
		return func(_ context.Context, env *commandEnv) error {
			logger, err := logging.New(env.stdout, slog.LevelInfo)
			if err != nil {
				return err
			}

			// Unlike the job group, this never falls back to the development URL: a
			// migration aimed at localhost:5432 because the variable was forgotten is not a
			// failure anyone should have to discover afterwards.
			dbURL, err := secretenv.Lookup("PUBLIRA_DB_URL")
			if err != nil {
				logger.Error("failed to read the database URL", "error", err)
				return errLogged
			}
			if dbURL == "" {
				logger.Error("PUBLIRA_DB_URL is not set; set it, or PUBLIRA_DB_URL_FILE, to the connection that owns the schema")
				return errLogged
			}
			m, err := openMigrations(dbURL)
			if err != nil {
				logger.Error("failed to open the migrations", "error", err)
				return errLogged
			}
			defer closeMigrations(logger, m)

			if err := run(logger, env.stdout, m); err != nil {
				return errLogged
			}
			return nil
		}
	}
}

// openMigrations opens the migrations resolveMigrationsDir finds against the
// database dbURL names.
func openMigrations(dbURL string) (*migrate.Migrate, error) {
	dir, err := resolveMigrationsDir()
	if err != nil {
		return nil, fmt.Errorf("find the migrations: %w", err)
	}
	return dbmigrate.New(dir, dbURL)
}

func closeMigrations(logger *slog.Logger, m *migrate.Migrate) {
	if srcErr, dbErr := m.Close(); srcErr != nil || dbErr != nil {
		logger.Error("failed to close the migrations", "source_error", srcErr, "database_error", dbErr)
	}
}

func runDBMigrate(logger *slog.Logger, _ io.Writer, m *migrate.Migrate) error {
	from, to, err := migrateUp(m, func(from version) { logger.Info("migrating", "from_version", from.version) })
	if err != nil {
		logger.Error("failed to migrate", "from_version", from.version, "error", err)
		return err
	}
	logger.Info("migrated", "from_version", from.version, "to_version", to.version)
	return nil
}

// migrateUp applies every pending migration, calling started once it has read
// the version it starts from, and reports that version and the one it ended
// at. A dirty database is refused before anything runs.
func migrateUp(m *migrate.Migrate, started func(from version)) (from, to version, err error) {
	if from, err = schemaVersion(m); err != nil {
		return from, from, fmt.Errorf("read the schema version: %w", err)
	}
	if from.dirty {
		return from, from, fmt.Errorf("refusing to migrate: the database is dirty at version %d", from.version)
	}
	started(from)
	if err := m.Up(); err != nil && !errors.Is(err, migrate.ErrNoChange) {
		return from, from, err
	}
	if to, err = schemaVersion(m); err != nil {
		return from, to, fmt.Errorf("read the schema version: %w", err)
	}
	return from, to, nil
}

func runDBVersion(logger *slog.Logger, stdout io.Writer, m *migrate.Migrate) error {
	v, err := schemaVersion(m)
	if err != nil {
		logger.Error("failed to read the schema version", "error", err)
		return err
	}
	_, err = fmt.Fprintf(stdout, "version %d\ndirty %t\n", v.version, v.dirty)
	return err
}

type version struct {
	version uint
	dirty   bool
}

// schemaVersion reads what schema_migrations records, reporting a database no
// migration has touched as version 0.
func schemaVersion(m *migrate.Migrate) (version, error) {
	v, dirty, err := m.Version()
	if errors.Is(err, migrate.ErrNilVersion) {
		return version{}, nil
	}
	return version{version: v, dirty: dirty}, err
}

// resolveMigrationsDir returns PUBLIRA_DB_MIGRATIONS_DIR when it is set, else
// the migrations directory beside the binary, which is where the image puts
// db/migrations, else the db/migrations of the checkout a go run starts in.
func resolveMigrationsDir() (string, error) {
	if dir := strings.TrimSpace(os.Getenv("PUBLIRA_DB_MIGRATIONS_DIR")); dir != "" {
		return dir, nil
	}
	if exe, err := os.Executable(); err == nil {
		dir := filepath.Join(filepath.Dir(exe), "migrations")
		if st, err := os.Stat(dir); err == nil && st.IsDir() {
			return dir, nil
		}
	}
	return dbmigrate.RepoDir()
}
