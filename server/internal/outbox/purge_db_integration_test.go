package outbox_test

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/testutil"
)

// nullNotificationType stands for a payload whose notification_type is JSON
// null, which the handlers give up on as they do one that names no type.
const nullNotificationType = "<null>"

// The purge deletes the events done or given up longer ago than the retention,
// on the maintenance role's own connection, and never one still owed, however
// old, nor the rows that keep an episode from being announced twice.
func TestDBPurgeDeletesEventsFinishedPastTheRetention(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "OUTBOXPURGE1", "outbox-purge.example.com", "Outbox Purge")
	queries := dbmodels.New(pg.DB)

	now := time.Now().UTC()
	past := now.Add(-outbox.EventRetention - time.Hour)
	recent := now.Add(-outbox.EventRetention + time.Hour)
	long := now.Add(-2 * outbox.EventRetention)
	events := map[string]struct {
		eventType        string
		notificationType string
		platform         bool
		status           string
		updatedAt        time.Time
		purged           bool
	}{
		"done past the retention":             {outbox.EventTypeNextCacheRevalidation, "", false, "done", past, true},
		"given up past the retention":         {outbox.EventTypeNextCacheRevalidation, "", false, "dead", past, true},
		"a platform event done long ago":      {outbox.EventTypePlatformPasswordResetRequest, "", true, "done", long, true},
		"an announcement's push done long":    {outbox.EventTypeMemberPushNotification, outbox.NotificationTypeAnnouncementPosted, false, "done", long, true},
		"done inside the retention":           {outbox.EventTypeNextCacheRevalidation, "", false, "done", recent, false},
		"given up inside the retention":       {outbox.EventTypeNextCacheRevalidation, "", false, "dead", recent, false},
		"still pending past the retention":    {outbox.EventTypeNextCacheRevalidation, "", false, "pending", long, false},
		"still processing past it":            {outbox.EventTypeNextCacheRevalidation, "", false, "processing", long, false},
		"an episode's announcement":           {outbox.EventTypeEpisodePublishedNotification, "", false, "done", long, false},
		"an episode's push":                   {outbox.EventTypeMemberPushNotification, outbox.NotificationTypeEpisodePublished, false, "done", long, false},
		"an episode's mail, given up":         {outbox.EventTypeNotificationEmail, outbox.NotificationTypeEpisodePublished, false, "dead", long, false},
		"an episode's mail, still processing": {outbox.EventTypeNotificationEmail, outbox.NotificationTypeEpisodePublished, false, "processing", long, false},
		"a push that names no type":           {outbox.EventTypeMemberPushNotification, "", false, "dead", long, true},
		"a mail whose type is null":           {outbox.EventTypeNotificationEmail, nullNotificationType, false, "dead", long, true},
	}
	ids := make(map[string]uuid.UUID, len(events))
	purged := 0
	for name, event := range events {
		payload := map[string]any{}
		tenantID := uuid.NullUUID{}
		if !event.platform {
			payload["tenant_id"] = tenant.ID.String()
			tenantID = uuid.NullUUID{UUID: tenant.ID, Valid: true}
		}
		switch event.notificationType {
		case "":
		case nullNotificationType:
			payload["notification_type"] = nil
		default:
			payload["notification_type"] = event.notificationType
		}
		body, err := json.Marshal(payload)
		if err != nil {
			t.Fatalf("encode %s: %v", name, err)
		}
		row, err := queries.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
			ID:             uuid.Must(uuid.NewV7()),
			TenantID:       tenantID,
			EventType:      event.eventType,
			Payload:        body,
			IdempotencyKey: "purge-test:" + name,
			AvailableAt:    event.updatedAt,
		})
		if err != nil {
			t.Fatalf("InsertOutboxEvent %s: %v", name, err)
		}
		if _, err := pg.DB.ExecContext(ctx, `
			UPDATE outbox_events SET status = $2, updated_at = $3 WHERE id = $1
		`, row.ID, event.status, event.updatedAt); err != nil {
			t.Fatalf("finish %s: %v", name, err)
		}
		ids[name] = row.ID
		if event.purged {
			purged++
		}
	}

	purger := outbox.NewPurger(pg.OpenContentStatsDB(t))
	dry, err := purger.Run(ctx, outbox.PurgeOptions{Now: now, DryRun: true})
	if err != nil {
		t.Fatalf("dry run: %v", err)
	}
	if dry.RowCount != int64(purged) {
		t.Fatalf("dry run counted %d events, want %d", dry.RowCount, purged)
	}
	var count int
	if err := pg.DB.QueryRowContext(ctx, `SELECT count(*) FROM outbox_events`).Scan(&count); err != nil {
		t.Fatalf("count the events: %v", err)
	}
	if count != len(events) {
		t.Fatalf("events after the dry run = %d, want all %d", count, len(events))
	}

	// A chunk of one makes the run drain over several statements.
	result, err := purger.Run(ctx, outbox.PurgeOptions{Now: now, ChunkSize: 1})
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if result.RowCount != int64(purged) || result.ChunkCount != purged+1 {
		t.Fatalf("purge = %d events in %d chunks, want %d in %d", result.RowCount, result.ChunkCount, purged, purged+1)
	}
	for name, event := range events {
		var exists bool
		if err := pg.DB.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM outbox_events WHERE id = $1)`, ids[name]).Scan(&exists); err != nil {
			t.Fatalf("look up %s: %v", name, err)
		}
		if exists == event.purged {
			t.Errorf("%s: kept = %v, want %v", name, exists, !event.purged)
		}
	}
}

// A chunk reads the finished events from their partial index, so it neither
// scans the events still owed nor steps over the kept announcements, which
// only accumulate.
func TestDBPurgeReadsTheFinishedIndex(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tx, err := pg.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer tx.Rollback() //nolint:errcheck
	if _, err := tx.ExecContext(ctx, "SET LOCAL enable_seqscan = off"); err != nil {
		t.Fatalf("disable seqscan: %v", err)
	}
	rows, err := tx.QueryContext(ctx, `EXPLAIN `+dbmodels.DeleteFinishedOutboxEventsAcrossTenants, time.Now().UTC(), int32(10))
	if err != nil {
		t.Fatalf("explain: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	var plan strings.Builder
	for rows.Next() {
		var line string
		if err := rows.Scan(&line); err != nil {
			t.Fatalf("scan plan: %v", err)
		}
		plan.WriteString(line + "\n")
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("read plan: %v", err)
	}
	if !strings.Contains(plan.String(), "idx_outbox_events_finished_updated_at") {
		t.Fatalf("the purge does not read idx_outbox_events_finished_updated_at:\n%s", plan.String())
	}
}
