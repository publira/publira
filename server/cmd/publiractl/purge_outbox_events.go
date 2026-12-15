package main

import (
	"context"
	"log/slog"

	"github.com/publira/publira/server/config"
	"github.com/publira/publira/server/internal/maintenance"
)

func runPurgeOutboxEvents(ctx context.Context, logger *slog.Logger, cfg *config.Config) error {
	job, err := maintenance.LoadOutboxEventPurge()
	if err != nil {
		logger.Error("invalid outbox event purge settings", "error", err)
		return err
	}
	if job.DryRun, err = resolveDryRun("PUBLIRA_OUTBOX_EVENT_PURGE_DRY_RUN"); err != nil {
		logger.Error("invalid dry-run flag", "error", err)
		return err
	}

	db, err := openDBURL(resolveContentStatsDBURL())
	if err != nil {
		logger.Error("failed to connect to database", "error", err)
		return err
	}
	defer db.Close() //nolint:errcheck

	return job.Run(ctx, maintenance.Deps{DB: db, Logger: logger})
}
