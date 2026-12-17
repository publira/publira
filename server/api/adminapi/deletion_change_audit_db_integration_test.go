package adminapi

import (
	"context"
	"testing"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// deletionChangeAuditFixture is a tenant with an admin and one of each thing
// the console deletes: a series with an episode, a series with nothing, a
// creator, a label, and a draft page.
type deletionChangeAuditFixture struct {
	env     *adminDBEnv
	admin   adminDBTenant
	series  testutil.Series
	episode testutil.Episode
	creator testutil.Creator
	label   testutil.Label
	page    testutil.Page
}

func newDeletionChangeAuditFixture(t *testing.T) *deletionChangeAuditFixture {
	t.Helper()

	env := newChangeAuditDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAADMIN01", "admin@tenant-a.example.com")
	tenantID := admin.Tenant.ID
	label := env.PG.SeedLabel(t, tenantID, testutil.LabelSeed{PublicID: "LABEL01", Name: "Label A"})
	withEpisode := env.PG.SeedSeries(t, tenantID, testutil.SeriesSeed{PublicID: "SERIES01", Title: "Series with an episode", LabelID: label.ID})
	return &deletionChangeAuditFixture{
		env:     env,
		admin:   admin,
		series:  env.PG.SeedSeries(t, tenantID, testutil.SeriesSeed{PublicID: "SERIES02", Title: "Empty series", LabelID: label.ID}),
		episode: env.PG.SeedEpisode(t, tenantID, withEpisode.ID, testutil.EpisodeSeed{PublicID: "EPISODE01", Title: "Episode 1"}),
		creator: env.PG.SeedCreator(t, tenantID, testutil.CreatorSeed{PublicID: "CREATOR01", Name: "Author A"}),
		label:   env.PG.SeedLabel(t, tenantID, testutil.LabelSeed{PublicID: "LABEL02", Name: "Unused label"}),
		page:    env.PG.SeedPage(t, tenantID, testutil.PageSeed{Slug: "draft", Title: "Draft page"}),
	}
}

// deleteAll deletes each of the fixture's records and answers each RPC's
// error by its name.
func (f *deletionChangeAuditFixture) deleteAll() map[string]error {
	ctx := testutil.WithBearer(context.Background(), f.admin.token())
	tenant := f.admin.tenantContext()
	errs := map[string]error{}
	_, errs["DeleteEpisode"] = f.env.seriesClient().DeleteEpisode(ctx, &publiraadminv1.DeleteEpisodeRequest{Tenant: tenant, EpisodeId: f.episode.ID.String()})
	_, errs["DeleteSeries"] = f.env.seriesClient().DeleteSeries(ctx, &publiraadminv1.DeleteSeriesRequest{Tenant: tenant, SeriesId: f.series.ID.String()})
	_, errs["DeleteCreator"] = f.env.creatorClient().DeleteCreator(ctx, &publiraadminv1.DeleteCreatorRequest{Tenant: tenant, CreatorId: f.creator.ID.String()})
	_, errs["DeleteLabel"] = f.env.labelClient().DeleteLabel(ctx, &publiraadminv1.DeleteLabelRequest{Tenant: tenant, LabelId: f.label.ID.String()})
	_, errs["DeletePage"] = f.env.pagesClient().DeletePage(ctx, &publiraadminv1.DeletePageRequest{Tenant: tenant, PageId: f.page.ID.String()})
	return errs
}

// Every deletion lands its entry with nothing from the recorder.
func TestDBDeletionsWriteTheirEntryWithTheChange(t *testing.T) {
	t.Parallel()

	f := newDeletionChangeAuditFixture(t)
	for name, err := range f.deleteAll() {
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}

	f.env.wantChangeAuditEntry(t, f.admin, "episode_deleted", f.episode.PublicID)
	f.env.wantChangeAuditEntry(t, f.admin, "series_deleted", f.series.PublicID)
	f.env.wantChangeAuditEntry(t, f.admin, "creator_deleted", f.creator.PublicID)
	f.env.wantChangeAuditEntry(t, f.admin, "label_deleted", f.label.PublicID)
	f.env.wantChangeAuditEntry(t, f.admin, "page_deleted", f.page.ID.String())
}

// A deletion whose entry cannot be written deletes nothing.
func TestDBDeletionsRollBackWhenTheirEntryCannotBeWritten(t *testing.T) {
	t.Parallel()

	f := newDeletionChangeAuditFixture(t)
	f.env.refuseAuditEntries(t)
	for name, err := range f.deleteAll() {
		wantInternalWithoutEntry(t, name, err)
	}

	for _, row := range []struct {
		query string
		id    any
	}{
		{"SELECT count(*) FROM episodes WHERE id = $1", f.episode.ID},
		{"SELECT count(*) FROM series WHERE id = $1", f.series.ID},
		{"SELECT count(*) FROM creators WHERE id = $1", f.creator.ID},
		{"SELECT count(*) FROM labels WHERE id = $1", f.label.ID},
		{"SELECT count(*) FROM pages WHERE id = $1", f.page.ID},
	} {
		if got := f.env.countRows(t, row.query, row.id); got != 1 {
			t.Errorf("%s = %d, want the row kept", row.query, got)
		}
	}
}
