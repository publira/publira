package adminapi

import (
	"context"
	"errors"
	"testing"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/testutil"
)

// A save that states the revision its screen was read at goes through while
// nothing else has saved the series, and is refused without writing anything
// once another save has; a save that states none is not checked.
func TestDBUpdateSeriesRefusesASaveFromAStaleRevision(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	ctx := testutil.WithBearer(context.Background(), tenant.token())
	client := env.seriesClient()

	created, err := client.CreateSeries(ctx, &publiraadminv1.CreateSeriesRequest{Tenant: tenant.tenantContext(), Title: "First"})
	if err != nil {
		t.Fatalf("CreateSeries: %v", err)
	}
	if created.Revision < 1 {
		t.Fatalf("revision of a new series = %d, want a positive one", created.Revision)
	}
	saveTitle := func(title string, expected int64) (*publiraadminv1.UpdateSeriesResponse, error) {
		return client.UpdateSeries(ctx, &publiraadminv1.UpdateSeriesRequest{
			Tenant:           tenant.tenantContext(),
			SeriesId:         created.Series.Id,
			Title:            title,
			UpdateMask:       &fieldmaskpb.FieldMask{Paths: []string{"title"}},
			ExpectedRevision: expected,
		})
	}

	// Two screens read the same revision; the first to save wins.
	read := created.Revision
	first, err := saveTitle("Second", read)
	if err != nil {
		t.Fatalf("save from the current revision: %v", err)
	}
	if first.Revision != read+1 {
		t.Fatalf("revision after the save = %d, want %d", first.Revision, read+1)
	}
	_, err = saveTitle("Stale", read)
	if connect.CodeOf(err) != connect.CodeFailedPrecondition || !connectErrorHasReason(t, err, rpcerrors.ReasonSeriesChanged) {
		t.Fatalf("save from a stale revision: %v, want failed_precondition with %s", err, rpcerrors.ReasonSeriesChanged)
	}

	got, err := client.GetSeries(ctx, &publiraadminv1.GetSeriesRequest{Tenant: tenant.tenantContext(), PublicId: created.Series.PublicId})
	if err != nil {
		t.Fatalf("GetSeries: %v", err)
	}
	if got.Series.Title != "Second" || got.Revision != first.Revision {
		t.Fatalf("series after the refused save = (%q, %d), want (%q, %d)", got.Series.Title, got.Revision, "Second", first.Revision)
	}

	// The previous release's console states no revision, and saves over
	// whatever the series holds.
	unchecked, err := saveTitle("Third", 0)
	if err != nil {
		t.Fatalf("save without a revision: %v", err)
	}
	if unchecked.Series.Title != "Third" || unchecked.Revision != first.Revision+1 {
		t.Fatalf("save without a revision = (%q, %d), want (%q, %d)", unchecked.Series.Title, unchecked.Revision, "Third", first.Revision+1)
	}

	_, err = saveTitle("Negative", -1)
	var connectErr *connect.Error
	if !errors.As(err, &connectErr) || connectErr.Code() != connect.CodeInvalidArgument || violatedField(t, connectErr) != "expected_revision" {
		t.Fatalf("save with a negative revision: %v, want invalid_argument on expected_revision", err)
	}
}
