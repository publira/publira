package boundaries

import (
	"context"
	"database/sql"
	"errors"
	"io"
	"log/slog"
	"slices"
	"testing"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/revalidate"
)

// period is a row of a kind of period that exists only here.
type period struct {
	id       uuid.UUID
	tenantID uuid.UUID
	start    bool
	end      bool
}

type recorder struct {
	due     []period
	started []uuid.UUID
	ended   []uuid.UUID
	// failStart is the period whose start cannot be marked, and failEnd the
	// one whose end cannot.
	failStart uuid.UUID
	failEnd   uuid.UUID
}

func (r *recorder) definition() Definition[period] {
	return Definition[period]{
		Name:         "test period",
		Package:      "boundaries",
		DueAttribute: "publira.test_periods.due",
		List:         func(context.Context) ([]period, error) { return r.due, nil },
		Boundary: func(row period) Boundary {
			return Boundary{
				ID:       row.id,
				TenantID: row.tenantID,
				StartDue: sql.NullBool{Bool: row.start, Valid: true},
				EndDue:   sql.NullBool{Bool: row.end, Valid: true},
				LogAttrs: []any{"test_period_id", row.id.String()},
			}
		},
		Tags: func(tenantID uuid.UUID) []string { return []string{tenantID.String()} },
		MarkStart: func(_ context.Context, _, id uuid.UUID) error {
			if id == r.failStart {
				return errors.New("connection reset")
			}
			r.started = append(r.started, id)
			return nil
		},
		MarkEnd: func(_ context.Context, _, id uuid.UUID) error {
			if id == r.failEnd {
				return errors.New("connection reset")
			}
			r.ended = append(r.ended, id)
			return nil
		},
	}
}

type revalidatorFunc func(tenantID uuid.UUID) error

func (f revalidatorFunc) RevalidateTags(_ context.Context, tenantID uuid.UUID, _ []string) error {
	return f(tenantID)
}

func quietLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

func newID() uuid.UUID { return uuid.Must(uuid.NewV7()) }

// One tenant's drop that cannot be recorded says nothing about the next
// tenant's, whose boundaries are still applied on the same pass.
func TestRunOnceAppliesTheOtherTenantsWhenOneFails(t *testing.T) {
	failing, healthy := newID(), newID()
	applied := newID()
	rec := &recorder{due: []period{
		{id: newID(), tenantID: failing, start: true, end: true},
		{id: applied, tenantID: healthy, start: true},
	}}
	reval := revalidatorFunc(func(tenantID uuid.UUID) error {
		if tenantID == failing {
			return errors.New("the outbox insert failed")
		}
		return nil
	})

	New(rec.definition(), reval, quietLogger()).RunOnce(context.Background())

	if want := []uuid.UUID{applied}; !slices.Equal(rec.started, want) {
		t.Errorf("start boundaries marked = %v, want %v", rec.started, want)
	}
	if len(rec.ended) != 0 {
		t.Errorf("end boundaries marked = %v, want none", rec.ended)
	}
}

// A mark that fails leaves its own period for the next pass and no other.
func TestRunOnceAppliesTheOtherPeriodsWhenAMarkFails(t *testing.T) {
	tenantID := newID()
	startFails, endFails, applied := newID(), newID(), newID()
	rec := &recorder{
		due: []period{
			{id: startFails, tenantID: tenantID, start: true, end: true},
			{id: endFails, tenantID: tenantID, start: true, end: true},
			{id: applied, tenantID: tenantID, start: true, end: true},
		},
		failStart: startFails,
		failEnd:   endFails,
	}

	New(rec.definition(), (*revalidate.Requester)(nil), quietLogger()).RunOnce(context.Background())

	if want := []uuid.UUID{endFails, applied}; !slices.Equal(rec.started, want) {
		t.Errorf("start boundaries marked = %v, want %v", rec.started, want)
	}
	if want := []uuid.UUID{applied}; !slices.Equal(rec.ended, want) {
		t.Errorf("end boundaries marked = %v, want %v", rec.ended, want)
	}
}

func TestRunOnceStopsBetweenTenantsWhenCancelled(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	first, second := newID(), newID()
	applied := newID()
	rec := &recorder{due: []period{
		{id: applied, tenantID: first, start: true},
		{id: newID(), tenantID: second, start: true},
	}}
	reval := revalidatorFunc(func(uuid.UUID) error {
		cancel()
		return nil
	})

	New(rec.definition(), reval, quietLogger()).RunOnce(ctx)

	if want := []uuid.UUID{applied}; !slices.Equal(rec.started, want) {
		t.Errorf("start boundaries marked = %v, want %v", rec.started, want)
	}
}
