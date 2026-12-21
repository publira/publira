package adminapi

import (
	"context"
	"testing"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// Each title and name below is sent the way a client other than the tenant
// console may send it, and read back from a separate read, so what is checked
// is what was stored rather than what the write answered with.

// requireRefusedAsBlank asserts that err refuses a value of white space alone
// with invalid_argument and a field violation on field.
func requireRefusedAsBlank(t *testing.T, rpc string, err error, field string) {
	t.Helper()

	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("%s with a blank %s: error = %v, want invalid_argument", rpc, field, err)
	}
	assertBadRequestField(t, err, field)
}

func TestDBSeriesTitleIsStoredTrimmed(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()
	ctx := testutil.WithBearer(context.Background(), tenant.token())

	created, err := client.CreateSeries(ctx, &publiraadminv1.CreateSeriesRequest{
		Tenant: tenant.tenantContext(),
		Title:  "  Starlit Library\n",
	})
	if err != nil {
		t.Fatalf("CreateSeries: %v", err)
	}
	got, err := client.GetSeries(ctx, &publiraadminv1.GetSeriesRequest{Tenant: tenant.tenantContext(), PublicId: created.Series.PublicId})
	if err != nil {
		t.Fatalf("GetSeries after create: %v", err)
	}
	if got.Series.Title != "Starlit Library" {
		t.Fatalf("series title after create = %q, want it trimmed", got.Series.Title)
	}

	if _, err := client.UpdateSeries(ctx, &publiraadminv1.UpdateSeriesRequest{
		Tenant:     tenant.tenantContext(),
		SeriesId:   created.Series.Id,
		Title:      "\tThe Starlit Library  ",
		UpdateMask: &fieldmaskpb.FieldMask{Paths: []string{"title"}},
	}); err != nil {
		t.Fatalf("UpdateSeries: %v", err)
	}
	got, err = client.GetSeries(ctx, &publiraadminv1.GetSeriesRequest{Tenant: tenant.tenantContext(), PublicId: created.Series.PublicId})
	if err != nil {
		t.Fatalf("GetSeries after update: %v", err)
	}
	if got.Series.Title != "The Starlit Library" {
		t.Fatalf("series title after update = %q, want it trimmed", got.Series.Title)
	}

	_, err = client.UpdateSeries(ctx, &publiraadminv1.UpdateSeriesRequest{
		Tenant:     tenant.tenantContext(),
		SeriesId:   created.Series.Id,
		Title:      " \n ",
		UpdateMask: &fieldmaskpb.FieldMask{Paths: []string{"title"}},
	})
	requireRefusedAsBlank(t, "UpdateSeries", err, "title")
}

func TestDBEpisodeTitleIsStoredTrimmed(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()
	ctx := testutil.WithBearer(context.Background(), tenant.token())
	seriesPublicID := createDBSeries(t, client, tenant, "Starlit Library")

	created, err := client.CreateEpisode(ctx, &publiraadminv1.CreateEpisodeRequest{
		Tenant:   tenant.tenantContext(),
		SeriesId: env.seriesID(t, seriesPublicID),
		Title:    "  Chapter One\n",
		Price:    100,
	})
	if err != nil {
		t.Fatalf("CreateEpisode: %v", err)
	}
	if created.Episode.Title != "Chapter One" {
		t.Fatalf("CreateEpisode answered title %q, want it trimmed", created.Episode.Title)
	}
	readTitle := func(t *testing.T) string {
		t.Helper()
		got, err := client.GetEpisode(ctx, &publiraadminv1.GetEpisodeRequest{
			Tenant:         tenant.tenantContext(),
			SeriesPublicId: seriesPublicID,
			PublicId:       created.Episode.PublicId,
		})
		if err != nil {
			t.Fatalf("GetEpisode: %v", err)
		}
		return got.Episode.Title
	}
	if got := readTitle(t); got != "Chapter One" {
		t.Fatalf("episode title after create = %q, want it trimmed", got)
	}

	if _, err := client.UpdateEpisodeTitle(ctx, &publiraadminv1.UpdateEpisodeTitleRequest{
		Tenant:    tenant.tenantContext(),
		EpisodeId: created.Episode.Id,
		Title:     "\tThe First Chapter  ",
	}); err != nil {
		t.Fatalf("UpdateEpisodeTitle: %v", err)
	}
	if got := readTitle(t); got != "The First Chapter" {
		t.Fatalf("episode title after update = %q, want it trimmed", got)
	}

	_, err = client.UpdateEpisodeTitle(ctx, &publiraadminv1.UpdateEpisodeTitleRequest{
		Tenant:    tenant.tenantContext(),
		EpisodeId: created.Episode.Id,
		Title:     " \n ",
	})
	requireRefusedAsBlank(t, "UpdateEpisodeTitle", err, "title")
}

func TestDBCreatorNameIsStoredTrimmed(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.creatorClient()
	ctx := testutil.WithBearer(context.Background(), tenant.token())

	created, err := client.CreateCreator(ctx, &publiraadminv1.CreateCreatorRequest{
		Tenant: tenant.tenantContext(),
		Name:   "  Mina Aoki\n",
	})
	if err != nil {
		t.Fatalf("CreateCreator: %v", err)
	}
	readName := func(t *testing.T) string {
		t.Helper()
		got, err := client.GetCreator(ctx, &publiraadminv1.GetCreatorRequest{Tenant: tenant.tenantContext(), PublicId: created.Creator.PublicId})
		if err != nil {
			t.Fatalf("GetCreator: %v", err)
		}
		return got.Creator.Name
	}
	if got := readName(t); got != "Mina Aoki" {
		t.Fatalf("Author name after create = %q, want it trimmed", got)
	}

	if _, err := client.UpdateCreator(ctx, &publiraadminv1.UpdateCreatorRequest{
		Tenant:    tenant.tenantContext(),
		CreatorId: created.Creator.Id,
		Name:      "\tMina Aoki-Hart  ",
	}); err != nil {
		t.Fatalf("UpdateCreator: %v", err)
	}
	if got := readName(t); got != "Mina Aoki-Hart" {
		t.Fatalf("Author name after update = %q, want it trimmed", got)
	}

	_, err = client.UpdateCreator(ctx, &publiraadminv1.UpdateCreatorRequest{
		Tenant:    tenant.tenantContext(),
		CreatorId: created.Creator.Id,
		Name:      " \n ",
	})
	requireRefusedAsBlank(t, "UpdateCreator", err, "name")
}

func TestDBLabelNameIsStoredTrimmed(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.labelClient()
	ctx := testutil.WithBearer(context.Background(), tenant.token())

	created, err := client.CreateLabel(ctx, &publiraadminv1.CreateLabelRequest{
		Tenant: tenant.tenantContext(),
		Name:   "  Night Owl Comics\n",
	})
	if err != nil {
		t.Fatalf("CreateLabel: %v", err)
	}
	readName := func(t *testing.T) string {
		t.Helper()
		got, err := client.GetLabel(ctx, &publiraadminv1.GetLabelRequest{Tenant: tenant.tenantContext(), PublicId: created.Label.PublicId})
		if err != nil {
			t.Fatalf("GetLabel: %v", err)
		}
		return got.Label.Name
	}
	if got := readName(t); got != "Night Owl Comics" {
		t.Fatalf("label name after create = %q, want it trimmed", got)
	}

	if _, err := client.UpdateLabel(ctx, &publiraadminv1.UpdateLabelRequest{
		Tenant:  tenant.tenantContext(),
		LabelId: created.Label.Id,
		Name:    "\tNight Owl Press  ",
	}); err != nil {
		t.Fatalf("UpdateLabel: %v", err)
	}
	if got := readName(t); got != "Night Owl Press" {
		t.Fatalf("label name after update = %q, want it trimmed", got)
	}

	_, err = client.UpdateLabel(ctx, &publiraadminv1.UpdateLabelRequest{
		Tenant:  tenant.tenantContext(),
		LabelId: created.Label.Id,
		Name:    " \n ",
	})
	requireRefusedAsBlank(t, "UpdateLabel", err, "name")
}
