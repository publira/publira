package adminapi

import (
	"context"
	"testing"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// catalogTranslationChangeAuditFixture is a tenant with an admin and a series
// and an episode written in the default locale and in en.
type catalogTranslationChangeAuditFixture struct {
	env     *adminDBEnv
	admin   adminDBTenant
	series  testutil.Series
	episode testutil.Episode
}

func newCatalogTranslationChangeAuditFixture(t *testing.T) *catalogTranslationChangeAuditFixture {
	t.Helper()

	env := newChangeAuditDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAADMIN01", "admin@tenant-a.example.com")
	tenantID := admin.Tenant.ID
	label := env.PG.SeedLabel(t, tenantID, testutil.LabelSeed{PublicID: "LABEL01", Name: "Label A"})
	series := env.PG.SeedSeries(t, tenantID, testutil.SeriesSeed{PublicID: "SERIES01", Title: "Starlit Library", LabelID: label.ID})
	env.PG.SeedSeriesTranslation(t, tenantID, series.ID, "en", "Starlit Library (en)", "")
	episode := env.PG.SeedEpisode(t, tenantID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODE01", Title: "The First Night"})
	env.PG.SeedEpisodeTranslation(t, tenantID, episode.ID, "en", "The First Night (en)")
	return &catalogTranslationChangeAuditFixture{env: env, admin: admin, series: series, episode: episode}
}

// deleteAll deletes the en translation of the series and of the episode, and
// answers each RPC's error by its name.
func (f *catalogTranslationChangeAuditFixture) deleteAll() map[string]error {
	ctx := testutil.WithBearer(context.Background(), f.admin.token())
	tenant := f.admin.tenantContext()
	errs := map[string]error{}
	_, errs["DeleteSeriesTranslation"] = f.env.seriesClient().DeleteSeriesTranslation(ctx, &publiraadminv1.DeleteSeriesTranslationRequest{Tenant: tenant, SeriesId: f.series.ID.String(), Locale: "en"})
	_, errs["DeleteEpisodeTranslation"] = f.env.seriesClient().DeleteEpisodeTranslation(ctx, &publiraadminv1.DeleteEpisodeTranslationRequest{Tenant: tenant, EpisodeId: f.episode.ID.String(), Locale: "en"})
	return errs
}

// Every catalog translation deletion lands its entry with nothing from the
// recorder.
func TestDBCatalogTranslationDeletionsWriteTheirEntryWithTheChange(t *testing.T) {
	t.Parallel()

	f := newCatalogTranslationChangeAuditFixture(t)
	for name, err := range f.deleteAll() {
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}

	f.env.wantChangeAuditEntry(t, f.admin, "series_translation_deleted", f.series.PublicID)
	f.env.wantChangeAuditEntry(t, f.admin, "episode_translation_deleted", f.episode.PublicID)
}

// A catalog translation deletion whose entry cannot be written deletes nothing.
func TestDBCatalogTranslationDeletionsRollBackWhenTheirEntryCannotBeWritten(t *testing.T) {
	t.Parallel()

	f := newCatalogTranslationChangeAuditFixture(t)
	f.env.refuseAuditEntries(t)
	for name, err := range f.deleteAll() {
		wantInternalWithoutEntry(t, name, err)
	}

	for _, row := range []struct {
		query string
		id    any
	}{
		{"SELECT count(*) FROM series_translations WHERE series_id = $1 AND locale = 'en'", f.series.ID},
		{"SELECT count(*) FROM episode_translations WHERE episode_id = $1 AND locale = 'en'", f.episode.ID},
	} {
		if got := f.env.countRows(t, row.query, row.id); got != 1 {
			t.Errorf("%s = %d, want the row kept", row.query, got)
		}
	}
}
