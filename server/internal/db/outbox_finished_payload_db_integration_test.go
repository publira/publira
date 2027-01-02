package dbtest

import (
	"context"
	"database/sql"
	"encoding/json"
	"regexp"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/testutil"
)

// strippedOnFinishEventTypes mirrors the list in outbox_strips_on_finish so
// that every type in it is put through each terminal update below.
// TestDBOutboxStripsOnFinishNamesEveryStrippedEventType keeps the two equal, so
// a type added to the function without a case here, or the other way round,
// fails.
var strippedOnFinishEventTypes = []string{
	outbox.EventTypeAdminEmailChangeConfirmationEmail,
	outbox.EventTypeAdminPasswordResetEmail,
	outbox.EventTypeAdminPasswordResetRequest,
	outbox.EventTypePlatformEmailChangeConfirmationEmail,
	outbox.EventTypePlatformPasswordResetEmail,
	outbox.EventTypePlatformPasswordResetRequest,
	outbox.EventTypeReaderAccountDeletedNoticeEmail,
	outbox.EventTypeReaderEmailChangeConfirmationEmail,
	outbox.EventTypeReaderEmailVerificationEmail,
	outbox.EventTypeReaderEmailVerificationRequest,
	outbox.EventTypeReaderPasswordResetEmail,
	outbox.EventTypeReaderPasswordResetRequest,
	outbox.EventTypeReaderSignupAttemptNoticeEmail,
	outbox.EventTypeReaderSignupRequest,
	outbox.EventTypeTenantAdminInvitationEmail,
}

// The keys outbox_finished_payload drops: a raw token, what a stranger typed
// into a form, and the address of a deleted account.
var strippedOnFinishPayloadKeys = []string{"token", "password_hash", "email", "name", "birth_date"}

func TestDBOutboxStripsOnFinishNamesEveryStrippedEventType(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	var source string
	if err := pg.DB.QueryRowContext(ctx, `
		SELECT prosrc
		FROM pg_proc
		WHERE proname = 'outbox_strips_on_finish'
			AND pronamespace = 'public'::regnamespace
	`).Scan(&source); err != nil {
		t.Fatalf("read outbox_strips_on_finish: %v", err)
	}
	var named []string
	for _, match := range regexp.MustCompile(`'([^']+)'`).FindAllStringSubmatch(source, -1) {
		named = append(named, match[1])
	}
	slices.Sort(named)

	want := slices.Sorted(slices.Values(strippedOnFinishEventTypes))
	if !slices.Equal(named, want) {
		t.Fatalf("outbox_strips_on_finish names %v, want %v", named, want)
	}

	// The comparison above reads the function's text; this asks the function
	// itself, so a body rewritten into a shape the pattern misreads still fails.
	for _, eventType := range append(slices.Clone(strippedOnFinishEventTypes), outbox.EventTypeTest) {
		var strips bool
		if err := pg.DB.QueryRowContext(ctx, `SELECT outbox_strips_on_finish($1)`, eventType).Scan(&strips); err != nil {
			t.Fatalf("outbox_strips_on_finish(%s): %v", eventType, err)
		}
		if want := eventType != outbox.EventTypeTest; strips != want {
			t.Errorf("outbox_strips_on_finish(%s) = %t, want %t", eventType, strips, want)
		}
	}
}

// Every way an event finishes — done, dead, and the stale reclaim that spends
// its last attempt — drops all five keys from every stripped type, and keeps
// the rest of the payload for diagnosis. A type the function does not name
// keeps all of them.
func TestDBOutboxTerminalUpdatesStripEverySecretOfEveryStrippedType(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenantID := mustInsertTenant(t, ctx, pg.DB, "OUTBOXTEN001", "outbox.example.com", "admin-outbox.example.com", "Outbox Tenant")
	queries := dbmodels.New(pg.DB)
	availableAt := time.Now().UTC().Add(-time.Minute)

	finishes := []struct {
		name   string
		finish func(t *testing.T, id uuid.UUID) dbmodels.OutboxEvent
	}{
		{
			name: "done",
			finish: func(t *testing.T, id uuid.UUID) dbmodels.OutboxEvent {
				t.Helper()
				event, err := queries.MarkOutboxEventDone(ctx, id)
				if err != nil {
					t.Fatalf("MarkOutboxEventDone: %v", err)
				}
				return event
			},
		},
		{
			name: "dead",
			finish: func(t *testing.T, id uuid.UUID) dbmodels.OutboxEvent {
				t.Helper()
				event, err := queries.MarkOutboxEventDead(ctx, dbmodels.MarkOutboxEventDeadParams{
					ID:        id,
					LastError: sql.NullString{String: "max attempts", Valid: true},
				})
				if err != nil {
					t.Fatalf("MarkOutboxEventDead: %v", err)
				}
				return event
			},
		},
		{
			name: "stale reclaim",
			finish: func(t *testing.T, id uuid.UUID) dbmodels.OutboxEvent {
				t.Helper()
				if _, err := pg.DB.ExecContext(ctx, ageProcessingOutboxClaimsSQL); err != nil {
					t.Fatalf("age claims: %v", err)
				}
				// A budget of one attempt makes this reclaim the last one.
				events, err := queries.RecoverStaleProcessingOutboxEvents(ctx, dbmodels.RecoverStaleProcessingOutboxEventsParams{
					Budgets:     json.RawMessage(`{}`),
					MaxAttempts: 1,
					LastError:   sql.NullString{String: "reclaimed from processing after a stalled worker", Valid: true},
					Ids:         []uuid.UUID{id},
					StaleBefore: time.Now().UTC(),
				})
				if err != nil {
					t.Fatalf("RecoverStaleProcessingOutboxEvents: %v", err)
				}
				if len(events) != 1 || events[0].Status != "dead" {
					t.Fatalf("reclaimed %+v, want the one event dead", events)
				}
				return events[0]
			},
		},
	}

	type pending struct {
		eventType string
		finish    int
		id        uuid.UUID
	}
	var events []pending
	for _, eventType := range append(slices.Clone(strippedOnFinishEventTypes), outbox.EventTypeTest) {
		for i, finish := range finishes {
			payload := map[string]string{"tenant_id": tenantID.String(), "kept": "diagnosis"}
			for _, key := range strippedOnFinishPayloadKeys {
				payload[key] = "secret-" + key
			}
			body, err := json.Marshal(payload)
			if err != nil {
				t.Fatalf("marshal payload: %v", err)
			}
			event, err := queries.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
				ID:             uuid.Must(uuid.NewV7()),
				TenantID:       uuid.NullUUID{UUID: tenantID, Valid: true},
				EventType:      eventType,
				Payload:        body,
				IdempotencyKey: eventType + ":" + finish.name,
				AvailableAt:    availableAt,
			})
			if err != nil {
				t.Fatalf("InsertOutboxEvent %s %s: %v", eventType, finish.name, err)
			}
			events = append(events, pending{eventType: eventType, finish: i, id: event.ID})
		}
	}
	claimed, err := queries.ClaimPendingOutboxEvents(ctx, int32(len(events)))
	if err != nil {
		t.Fatalf("claim: %v", err)
	}
	if len(claimed) != len(events) {
		t.Fatalf("claimed %d events, want %d", len(claimed), len(events))
	}

	for _, event := range events {
		finish := finishes[event.finish]
		t.Run(event.eventType+"/"+finish.name, func(t *testing.T) {
			body := outboxPayloadObject(t, finish.finish(t, event.id).Payload)
			if body["tenant_id"] != tenantID.String() || body["kept"] != "diagnosis" {
				t.Fatalf("payload = %v, want tenant_id and kept to stay", body)
			}
			strips := event.eventType != outbox.EventTypeTest
			for _, key := range strippedOnFinishPayloadKeys {
				_, has := body[key]
				if strips && has {
					t.Errorf("payload still has %s: %v", key, body)
				}
				if !strips && !has {
					t.Errorf("payload lost %s, which a type outbox_strips_on_finish does not name keeps: %v", key, body)
				}
			}
		})
	}
}
