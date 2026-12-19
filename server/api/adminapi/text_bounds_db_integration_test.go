package adminapi

import (
	"context"
	"strings"
	"testing"

	"connectrpc.com/connect/v2"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// textOfRunes is n characters that take three bytes each, so a bound counted in
// bytes rather than characters would refuse the value at the bound.
func textOfRunes(n int) string {
	return strings.Repeat("あ", n)
}

// requireRefusedOverBound asserts that err refuses a value past its bound with
// invalid_argument and a field violation on field.
func requireRefusedOverBound(t *testing.T, rpc string, err error, field string) {
	t.Helper()

	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("%s with %s one character past its bound: error = %v, want invalid_argument", rpc, field, err)
	}
	assertBadRequestField(t, err, field)
}

func TestDBSeriesTitleAndSynopsisAreBounded(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()
	ctx := testutil.WithBearer(context.Background(), tenant.token())

	title, synopsis := textOfRunes(maxCatalogTitleRunes), textOfRunes(maxCatalogProseRunes)
	created, err := client.CreateSeries(ctx, &publiraadminv1.CreateSeriesRequest{Tenant: tenant.tenantContext(), Title: title, Synopsis: synopsis})
	if err != nil {
		t.Fatalf("CreateSeries at the bounds: %v", err)
	}
	if created.Series.Title != title || created.Series.Synopsis != synopsis {
		t.Fatal("CreateSeries at the bounds did not store the title and synopsis sent")
	}

	_, err = client.CreateSeries(ctx, &publiraadminv1.CreateSeriesRequest{Tenant: tenant.tenantContext(), Title: title + "あ"})
	requireRefusedOverBound(t, "CreateSeries", err, "title")
	_, err = client.CreateSeries(ctx, &publiraadminv1.CreateSeriesRequest{Tenant: tenant.tenantContext(), Title: "Starlit Library", Synopsis: synopsis + "あ"})
	requireRefusedOverBound(t, "CreateSeries", err, "synopsis")

	updated, err := client.UpdateSeries(ctx, &publiraadminv1.UpdateSeriesRequest{
		Tenant:   tenant.tenantContext(),
		SeriesId: created.Series.Id,
		Locale:   "en",
		Title:    title,
		Synopsis: new(synopsis),
	})
	if err != nil {
		t.Fatalf("UpdateSeries at the bounds: %v", err)
	}
	if got := updated.Translations; len(got) != 2 || got[1].Title != title || got[1].Synopsis != synopsis {
		t.Fatal("UpdateSeries at the bounds did not store the en translation sent")
	}

	_, err = client.UpdateSeries(ctx, &publiraadminv1.UpdateSeriesRequest{Tenant: tenant.tenantContext(), SeriesId: created.Series.Id, Title: title + "あ"})
	requireRefusedOverBound(t, "UpdateSeries", err, "title")
	_, err = client.UpdateSeries(ctx, &publiraadminv1.UpdateSeriesRequest{Tenant: tenant.tenantContext(), SeriesId: created.Series.Id, Title: title, Synopsis: new(synopsis + "あ")})
	requireRefusedOverBound(t, "UpdateSeries", err, "synopsis")
}

func TestDBEpisodeTitleIsBounded(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()
	ctx := testutil.WithBearer(context.Background(), tenant.token())
	seriesID := env.seriesID(t, createDBSeries(t, client, tenant, "Starlit Library"))

	title := textOfRunes(maxCatalogTitleRunes)
	created, err := client.CreateEpisode(ctx, &publiraadminv1.CreateEpisodeRequest{Tenant: tenant.tenantContext(), SeriesId: seriesID, Title: title})
	if err != nil {
		t.Fatalf("CreateEpisode at the bound: %v", err)
	}
	if created.Episode.Title != title {
		t.Fatal("CreateEpisode at the bound did not store the title sent")
	}
	_, err = client.CreateEpisode(ctx, &publiraadminv1.CreateEpisodeRequest{Tenant: tenant.tenantContext(), SeriesId: seriesID, Title: title + "あ"})
	requireRefusedOverBound(t, "CreateEpisode", err, "title")

	renamed, err := client.UpdateEpisodeTitle(ctx, &publiraadminv1.UpdateEpisodeTitleRequest{Tenant: tenant.tenantContext(), EpisodeId: created.Episode.Id, Locale: "en", Title: title})
	if err != nil {
		t.Fatalf("UpdateEpisodeTitle at the bound: %v", err)
	}
	if got := renamed.Translations; len(got) != 2 || got[1].Title != title {
		t.Fatal("UpdateEpisodeTitle at the bound did not store the en translation sent")
	}
	_, err = client.UpdateEpisodeTitle(ctx, &publiraadminv1.UpdateEpisodeTitleRequest{Tenant: tenant.tenantContext(), EpisodeId: created.Episode.Id, Title: title + "あ"})
	requireRefusedOverBound(t, "UpdateEpisodeTitle", err, "title")
}

func TestDBCreatorNameAndProfileAreBounded(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.creatorClient()
	ctx := testutil.WithBearer(context.Background(), tenant.token())

	name, profile := textOfRunes(maxCatalogTitleRunes), textOfRunes(maxCatalogProseRunes)
	created, err := client.CreateCreator(ctx, &publiraadminv1.CreateCreatorRequest{Tenant: tenant.tenantContext(), Name: name, ProfileText: profile})
	if err != nil {
		t.Fatalf("CreateCreator at the bounds: %v", err)
	}
	if created.Creator.Name != name || created.Creator.ProfileText != profile {
		t.Fatal("CreateCreator at the bounds did not store the name and profile sent")
	}
	_, err = client.CreateCreator(ctx, &publiraadminv1.CreateCreatorRequest{Tenant: tenant.tenantContext(), Name: name + "あ"})
	requireRefusedOverBound(t, "CreateCreator", err, "name")
	_, err = client.CreateCreator(ctx, &publiraadminv1.CreateCreatorRequest{Tenant: tenant.tenantContext(), Name: "Aoi Sakura", ProfileText: profile + "あ"})
	requireRefusedOverBound(t, "CreateCreator", err, "profile_text")

	if _, err := client.UpdateCreator(ctx, &publiraadminv1.UpdateCreatorRequest{Tenant: tenant.tenantContext(), CreatorId: created.Creator.Id, Name: name, ProfileText: profile}); err != nil {
		t.Fatalf("UpdateCreator at the bounds: %v", err)
	}
	_, err = client.UpdateCreator(ctx, &publiraadminv1.UpdateCreatorRequest{Tenant: tenant.tenantContext(), CreatorId: created.Creator.Id, Name: name + "あ"})
	requireRefusedOverBound(t, "UpdateCreator", err, "name")
	_, err = client.UpdateCreator(ctx, &publiraadminv1.UpdateCreatorRequest{Tenant: tenant.tenantContext(), CreatorId: created.Creator.Id, Name: name, ProfileText: profile + "あ"})
	requireRefusedOverBound(t, "UpdateCreator", err, "profile_text")
}

func TestDBLabelNameIsBounded(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.labelClient()
	ctx := testutil.WithBearer(context.Background(), tenant.token())

	name := textOfRunes(maxCatalogTitleRunes)
	created, err := client.CreateLabel(ctx, &publiraadminv1.CreateLabelRequest{Tenant: tenant.tenantContext(), Name: name})
	if err != nil {
		t.Fatalf("CreateLabel at the bound: %v", err)
	}
	if created.Label.Name != name {
		t.Fatal("CreateLabel at the bound did not store the name sent")
	}
	_, err = client.CreateLabel(ctx, &publiraadminv1.CreateLabelRequest{Tenant: tenant.tenantContext(), Name: name + "あ"})
	requireRefusedOverBound(t, "CreateLabel", err, "name")

	if _, err := client.UpdateLabel(ctx, &publiraadminv1.UpdateLabelRequest{Tenant: tenant.tenantContext(), LabelId: created.Label.Id, Name: name}); err != nil {
		t.Fatalf("UpdateLabel at the bound: %v", err)
	}
	_, err = client.UpdateLabel(ctx, &publiraadminv1.UpdateLabelRequest{Tenant: tenant.tenantContext(), LabelId: created.Label.Id, Name: name + "あ"})
	requireRefusedOverBound(t, "UpdateLabel", err, "name")
}

func TestDBPageTitleIsBounded(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.pagesClient()
	ctx := testutil.WithBearer(context.Background(), tenant.token())

	title := textOfRunes(maxCatalogTitleRunes)
	created, err := client.CreatePage(ctx, &publiraadminv1.CreatePageRequest{Tenant: tenant.tenantContext(), Slug: "/about", Title: title})
	if err != nil {
		t.Fatalf("CreatePage at the bound: %v", err)
	}
	if created.Page.Title != title {
		t.Fatal("CreatePage at the bound did not store the title sent")
	}
	_, err = client.CreatePage(ctx, &publiraadminv1.CreatePageRequest{Tenant: tenant.tenantContext(), Slug: "/terms", Title: title + "あ"})
	requireRefusedOverBound(t, "CreatePage", err, "title")

	if _, err := client.UpdatePage(ctx, &publiraadminv1.UpdatePageRequest{Tenant: tenant.tenantContext(), PageId: created.Page.Id, Title: new(title)}); err != nil {
		t.Fatalf("UpdatePage at the bound: %v", err)
	}
	_, err = client.UpdatePage(ctx, &publiraadminv1.UpdatePageRequest{Tenant: tenant.tenantContext(), PageId: created.Page.Id, Title: new(title + "あ")})
	requireRefusedOverBound(t, "UpdatePage", err, "title")

	_, err = client.CreatePageTranslation(ctx, &publiraadminv1.CreatePageTranslationRequest{Tenant: tenant.tenantContext(), PageId: created.Page.Id, Locale: "en", Title: title + "あ"})
	requireRefusedOverBound(t, "CreatePageTranslation", err, "title")
	translated, err := client.CreatePageTranslation(ctx, &publiraadminv1.CreatePageTranslationRequest{Tenant: tenant.tenantContext(), PageId: created.Page.Id, Locale: "en", Title: title})
	if err != nil {
		t.Fatalf("CreatePageTranslation at the bound: %v", err)
	}
	if translated.Translation.Title != title {
		t.Fatal("CreatePageTranslation at the bound did not store the title sent")
	}
}

func TestDBAccessTicketNoteIsBounded(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	seriesClient := env.seriesClient()
	episodeID := env.episodeID(t, createDBEpisode(t, seriesClient, tenant, createDBSeries(t, seriesClient, tenant, "Ticket Series"), "Chapter One"))
	reader := env.PG.SeedEndUser(t, tenant.Tenant.ID, "ENDUSERA0001", "reader@tenant-a.example.com", "Reader")
	client := env.accessTicketClient()
	ctx := testutil.WithBearer(context.Background(), tenant.token())

	note := textOfRunes(maxAccessTicketNoteRunes)
	_, err := client.IssueAccessTicket(ctx, &publiraadminv1.IssueAccessTicketRequest{Tenant: tenant.tenantContext(), UserId: reader.ID.String(), EpisodeId: episodeID, Note: note + "あ"})
	requireRefusedOverBound(t, "IssueAccessTicket", err, "note")

	issued, err := client.IssueAccessTicket(ctx, &publiraadminv1.IssueAccessTicketRequest{Tenant: tenant.tenantContext(), UserId: reader.ID.String(), EpisodeId: episodeID, Note: note})
	if err != nil {
		t.Fatalf("IssueAccessTicket at the bound: %v", err)
	}
	if issued.Ticket.Note != note {
		t.Fatal("IssueAccessTicket at the bound did not store the note sent")
	}
}
