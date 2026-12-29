package mailsuppression_test

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/mailsuppression"
	"github.com/publira/publira/server/internal/testutil"
)

func TestDBPurgerDeletesTheDeliveriesPastTheirRetention(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	now := time.Now()
	for index, publicID := range []string{"MAILPURGE001", "MAILPURGE002"} {
		tenant := pg.SeedTenant(t, publicID, fmt.Sprintf("mail-purge-%d.example.com", index), "Mail Purge")
		reader := pg.SeedEndUser(t, tenant.ID, "READER"+publicID[6:], "reader@example.net", "Reader")
		for _, age := range []time.Duration{-time.Hour, time.Hour, 24 * time.Hour} {
			id := uuid.Must(uuid.NewV7())
			if _, err := pg.DB.ExecContext(ctx, `
				INSERT INTO notification_email_deliveries (id, tenant_id, user_id, message_id, relay, email, sent_at)
				VALUES ($1, $2, $3, $4, 'platform', $5, $6)
			`, id, tenant.ID, reader.ID, id.String()+"@example.com", reader.Email, now.Add(-mailsuppression.DeliveryRetention-age)); err != nil {
				t.Fatalf("insert delivery: %v", err)
			}
		}
	}

	purger := mailsuppression.NewPurger(pg.OpenContentStatsDB(t))
	dry, err := purger.Run(ctx, mailsuppression.PurgeOptions{Now: now, DryRun: true})
	if err != nil || dry.RowCount != 4 || dry.ChunkCount != 0 {
		t.Fatalf("dry run = %+v, %v, want 4 deliveries counted", dry, err)
	}
	purged, err := purger.Run(ctx, mailsuppression.PurgeOptions{Now: now, ChunkSize: 3})
	if err != nil || purged.RowCount != 4 || purged.ChunkCount != 2 {
		t.Fatalf("purge = %+v, %v, want 4 deliveries in 2 chunks", purged, err)
	}
	var left int
	if err := pg.DB.QueryRowContext(ctx, "SELECT count(*) FROM notification_email_deliveries").Scan(&left); err != nil {
		t.Fatalf("count deliveries: %v", err)
	}
	if left != 2 {
		t.Fatalf("deliveries left = %d, want the one within its retention of each tenant", left)
	}
}
