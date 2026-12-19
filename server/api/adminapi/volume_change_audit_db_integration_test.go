package adminapi

import (
	"context"
	"testing"

	"github.com/google/uuid"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// volumeChangeAuditWrites names the volume writes that change one volume,
// each of which is given a volume of its own, since most of them file the
// same action on the volume they change.
var volumeChangeAuditWrites = []string{
	"UpdateVolume",
	"PublishVolume",
	"SetVolumeEpisodes",
	"SetVolumeBookstoreLinks",
	"UploadVolumeCoverImage",
	"DeleteVolumeCoverImage",
}

// volumeChangeAuditFixture is a tenant with an admin and a series of two
// episodes, with a volume for each volume write. The one put on sale holds
// the first episode, and the other is free for a volume to be given.
type volumeChangeAuditFixture struct {
	env      *adminDBEnv
	admin    adminDBTenant
	series   testutil.Series
	episodes []testutil.Episode
	volumes  map[string]testutil.Volume
}

func newVolumeChangeAuditFixture(t *testing.T) *volumeChangeAuditFixture {
	t.Helper()

	env := newChangeAuditDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAADMIN01", "admin@tenant-a.example.com")
	tenantID := admin.Tenant.ID
	series := env.PG.SeedSeries(t, tenantID, testutil.SeriesSeed{PublicID: "SERIES01", Title: "Series", Published: true})
	episodes := []testutil.Episode{
		env.PG.SeedEpisode(t, tenantID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODE01", Price: 300, Status: testutil.EpisodeStatusPublished}),
		env.PG.SeedEpisode(t, tenantID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODE02", Price: 300, Status: testutil.EpisodeStatusPublished}),
	}
	f := &volumeChangeAuditFixture{env: env, admin: admin, series: series, episodes: episodes, volumes: map[string]testutil.Volume{}}
	for index, name := range volumeChangeAuditWrites {
		seed := testutil.VolumeSeed{Title: name, OrderIndex: int32(index), Price: 300}
		// A volume with no episodes cannot be put on sale.
		if name == "PublishVolume" {
			seed.EpisodeIDs = []uuid.UUID{episodes[0].ID}
		}
		f.volumes[name] = env.PG.SeedVolume(t, tenantID, series.ID, seed)
	}
	// The cover the deletion takes away is put there through the console,
	// which files an entry of its own on the volume.
	if _, err := env.seriesClient().UploadVolumeCoverImage(f.ctx(), &publiraadminv1.UploadVolumeCoverImageRequest{
		Tenant:           admin.tenantContext(),
		VolumeId:         f.volumeID("DeleteVolumeCoverImage"),
		ImageData:        aspectJPEG(t, 2400, 3200),
		ImageContentType: "image/jpeg",
	}); err != nil {
		t.Fatalf("UploadVolumeCoverImage: %v", err)
	}
	return f
}

func (f *volumeChangeAuditFixture) ctx() context.Context {
	return testutil.WithBearer(context.Background(), f.admin.token())
}

func (f *volumeChangeAuditFixture) volumeID(name string) string {
	return f.volumes[name].ID.String()
}

// writeAll makes each of the volume writes the console records and answers
// each RPC's error by its name.
func (f *volumeChangeAuditFixture) writeAll(t *testing.T) map[string]error {
	t.Helper()

	ctx := f.ctx()
	tenant := f.admin.tenantContext()
	client := f.env.seriesClient()
	order := make([]string, 0, len(volumeChangeAuditWrites))
	for _, name := range volumeChangeAuditWrites {
		order = append(order, f.volumeID(name))
	}
	reversed := make([]string, 0, len(order))
	for index := len(order) - 1; index >= 0; index-- {
		reversed = append(reversed, order[index])
	}
	errs := map[string]error{}
	// The reorder names the volumes the fixture holds, so it runs before the
	// create adds one to the series.
	_, errs["ReorderVolumes"] = client.ReorderVolumes(ctx, &publiraadminv1.ReorderVolumesRequest{
		Tenant:            tenant,
		SeriesId:          f.series.ID.String(),
		VolumeIds:         reversed,
		ExpectedVolumeIds: order,
	})
	_, errs["CreateVolume"] = client.CreateVolume(ctx, &publiraadminv1.CreateVolumeRequest{Tenant: tenant, SeriesId: f.series.ID.String(), Title: "Created volume", Price: 300, Currency: "USD"})
	_, errs["UpdateVolume"] = client.UpdateVolume(ctx, &publiraadminv1.UpdateVolumeRequest{Tenant: tenant, VolumeId: f.volumeID("UpdateVolume"), Title: "Renamed volume", Price: 500, Currency: "USD"})
	_, errs["PublishVolume"] = client.PublishVolume(ctx, &publiraadminv1.PublishVolumeRequest{Tenant: tenant, VolumeId: f.volumeID("PublishVolume"), Published: true})
	_, errs["SetVolumeEpisodes"] = client.SetVolumeEpisodes(ctx, &publiraadminv1.SetVolumeEpisodesRequest{
		Tenant:     tenant,
		VolumeId:   f.volumeID("SetVolumeEpisodes"),
		EpisodeIds: []string{f.episodes[1].ID.String()},
	})
	_, errs["SetVolumeBookstoreLinks"] = client.SetVolumeBookstoreLinks(ctx, &publiraadminv1.SetVolumeBookstoreLinksRequest{
		Tenant:         tenant,
		VolumeId:       f.volumeID("SetVolumeBookstoreLinks"),
		BookstoreLinks: []*publirattypesv1.BookstoreLink{{Label: "Bookstore", Url: "https://bookstore.example.com/volume"}},
	})
	_, errs["UploadVolumeCoverImage"] = client.UploadVolumeCoverImage(ctx, &publiraadminv1.UploadVolumeCoverImageRequest{
		Tenant:           tenant,
		VolumeId:         f.volumeID("UploadVolumeCoverImage"),
		ImageData:        aspectJPEG(t, 2400, 3200),
		ImageContentType: "image/jpeg",
	})
	_, errs["DeleteVolumeCoverImage"] = client.DeleteVolumeCoverImage(ctx, &publiraadminv1.DeleteVolumeCoverImageRequest{Tenant: tenant, VolumeId: f.volumeID("DeleteVolumeCoverImage")})
	return errs
}

// Every volume write lands its entry with nothing from the recorder.
func TestDBVolumeWritesWriteTheirEntryWithTheChange(t *testing.T) {
	t.Parallel()

	f := newVolumeChangeAuditFixture(t)
	for name, err := range f.writeAll(t) {
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}

	var created string
	if err := f.env.PG.DB.QueryRowContext(context.Background(), `SELECT public_id FROM volumes WHERE series_id = $1 AND title = 'Created volume'`, f.series.ID).Scan(&created); err != nil {
		t.Fatalf("read the created volume: %v", err)
	}
	f.env.wantChangeAuditEntry(t, f.admin, "volume_created", created)
	for _, name := range []string{"UpdateVolume", "SetVolumeEpisodes", "UploadVolumeCoverImage"} {
		f.env.wantChangeAuditEntry(t, f.admin, "volume_updated", f.volumes[name].PublicID)
	}
	// One entry is the upload of the fixture, the other the deletion.
	if got := f.env.changeAuditEntries(t, f.admin, "volume_updated", f.volumes["DeleteVolumeCoverImage"].PublicID); got != 2 {
		t.Errorf("volume_updated entries on the volume whose cover was deleted = %d, want 2", got)
	}
	f.env.wantChangeAuditEntry(t, f.admin, "volume_published", f.volumes["PublishVolume"].PublicID)
	f.env.wantChangeAuditEntry(t, f.admin, "volume_bookstore_links_updated", f.volumes["SetVolumeBookstoreLinks"].PublicID)
	f.env.wantReorderAuditEntry(t, f.admin, "volumes_reordered", "series", f.series.PublicID)
}

// A volume write whose entry cannot be written changes nothing.
func TestDBVolumeWritesRollBackWhenTheirEntryCannotBeWritten(t *testing.T) {
	t.Parallel()

	f := newVolumeChangeAuditFixture(t)
	f.env.refuseAuditEntries(t)
	for name, err := range f.writeAll(t) {
		wantInternalWithoutEntry(t, name, err)
	}

	id := func(name string) any { return f.volumes[name].ID }
	for _, row := range []struct {
		query string
		args  []any
		want  int
	}{
		{"SELECT count(*) FROM volumes WHERE series_id = $1", []any{f.series.ID}, len(volumeChangeAuditWrites)},
		{"SELECT count(*) FROM volumes WHERE id = $1 AND title = 'UpdateVolume' AND price = 300", []any{id("UpdateVolume")}, 1},
		{"SELECT count(*) FROM volumes WHERE id = $1 AND NOT is_published", []any{id("PublishVolume")}, 1},
		{"SELECT count(*) FROM volume_episodes WHERE volume_id = $1", []any{id("SetVolumeEpisodes")}, 0},
		{"SELECT count(*) FROM volume_bookstore_links WHERE volume_id = $1", []any{id("SetVolumeBookstoreLinks")}, 0},
		{"SELECT count(*) FROM volumes WHERE id = $1 AND order_index = 0", []any{id("UpdateVolume")}, 1},
		{"SELECT count(*) FROM volumes WHERE id = $1 AND cover_image_id IS NULL", []any{id("UploadVolumeCoverImage")}, 1},
		{"SELECT count(*) FROM volumes WHERE id = $1 AND cover_image_id IS NOT NULL", []any{id("DeleteVolumeCoverImage")}, 1},
	} {
		if got := f.env.countRows(t, row.query, row.args...); got != row.want {
			t.Errorf("%s = %d, want %d", row.query, got, row.want)
		}
	}
}
