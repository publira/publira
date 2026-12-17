package adminapi

import (
	"context"
	"testing"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// wholeEyeCatchChangeAuditFixture is a tenant with an admin, a series, and a
// label, whose whole eye-catches the console uploads and removes.
type wholeEyeCatchChangeAuditFixture struct {
	env    *adminDBEnv
	admin  adminDBTenant
	series testutil.Series
	label  testutil.Label
}

func newWholeEyeCatchChangeAuditFixture(t *testing.T) *wholeEyeCatchChangeAuditFixture {
	t.Helper()

	env := newChangeAuditDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAADMIN01", "admin@tenant-a.example.com")
	return &wholeEyeCatchChangeAuditFixture{
		env:    env,
		admin:  admin,
		series: env.PG.SeedSeries(t, admin.Tenant.ID, testutil.SeriesSeed{PublicID: "SERIES01", Title: "Series"}),
		label:  env.PG.SeedLabel(t, admin.Tenant.ID, testutil.LabelSeed{PublicID: "LABEL01", Name: "Label A"}),
	}
}

// upload uploads a whole eye-catch to the series and to the label, and
// answers each RPC's error by its name.
func (f *wholeEyeCatchChangeAuditFixture) upload(t *testing.T) map[string]error {
	t.Helper()

	ctx := testutil.WithBearer(context.Background(), f.admin.token())
	tenant := f.admin.tenantContext()
	errs := map[string]error{}
	_, errs["UploadSeriesEyeCatchImage"] = f.env.seriesClient().UploadSeriesEyeCatchImage(ctx, &publiraadminv1.UploadSeriesEyeCatchImageRequest{
		Tenant:           tenant,
		SeriesId:         f.series.ID.String(),
		ImageData:        aspectJPEG(t, 2400, 3200),
		ImageContentType: "image/jpeg",
	})
	_, errs["UploadLabelEyeCatchImage"] = f.env.labelClient().UploadLabelEyeCatchImage(ctx, &publiraadminv1.UploadLabelEyeCatchImageRequest{
		Tenant:           tenant,
		LabelId:          f.label.ID.String(),
		ImageData:        aspectJPEG(t, 2400, 3200),
		ImageContentType: "image/jpeg",
	})
	return errs
}

// remove removes the whole eye-catch of the series and of the label, and
// answers each RPC's error by its name.
func (f *wholeEyeCatchChangeAuditFixture) remove() map[string]error {
	ctx := testutil.WithBearer(context.Background(), f.admin.token())
	tenant := f.admin.tenantContext()
	errs := map[string]error{}
	_, errs["DeleteSeriesEyeCatchImage"] = f.env.seriesClient().DeleteSeriesEyeCatchImage(ctx, &publiraadminv1.DeleteSeriesEyeCatchImageRequest{Tenant: tenant, SeriesId: f.series.ID.String()})
	_, errs["DeleteLabelEyeCatchImage"] = f.env.labelClient().DeleteLabelEyeCatchImage(ctx, &publiraadminv1.DeleteLabelEyeCatchImageRequest{Tenant: tenant, LabelId: f.label.ID.String()})
	return errs
}

func (f *wholeEyeCatchChangeAuditFixture) wantEntries(t *testing.T, want int) {
	t.Helper()

	if got := f.env.changeAuditEntries(t, f.admin, "series_updated", f.series.PublicID); got != want {
		t.Fatalf("series_updated entries = %d, want %d", got, want)
	}
	if got := f.env.changeAuditEntries(t, f.admin, "label_updated", f.label.PublicID); got != want {
		t.Fatalf("label_updated entries = %d, want %d", got, want)
	}
}

// Uploading and removing a whole eye-catch lands its entry with nothing from
// the recorder, and removing one the owner no longer has changes nothing and
// writes none.
func TestDBWholeEyeCatchWritesWriteTheirEntryWithTheChange(t *testing.T) {
	t.Parallel()

	f := newWholeEyeCatchChangeAuditFixture(t)
	for name, err := range f.upload(t) {
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}
	f.wantEntries(t, 1)
	for name, err := range f.remove() {
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}
	f.wantEntries(t, 2)
	for name, err := range f.remove() {
		if err != nil {
			t.Fatalf("%s again: %v", name, err)
		}
	}
	f.wantEntries(t, 2)
}

// A whole eye-catch write whose entry cannot be written leaves the owner
// pointing at the image it had: a second upload does not replace it, and a
// removal does not clear it.
func TestDBWholeEyeCatchWritesRollBackWhenTheirEntryCannotBeWritten(t *testing.T) {
	t.Parallel()

	f := newWholeEyeCatchChangeAuditFixture(t)
	for name, err := range f.upload(t) {
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}
	seriesImage, labelImage := f.images(t)

	f.env.refuseAuditEntries(t)
	for name, err := range f.upload(t) {
		wantInternalWithoutEntry(t, name, err)
	}
	for name, err := range f.remove() {
		wantInternalWithoutEntry(t, name, err)
	}
	if gotSeries, gotLabel := f.images(t); gotSeries != seriesImage || gotLabel != labelImage {
		t.Fatalf("eye-catches = %q, %q, want the ones uploaded before, %q, %q", gotSeries, gotLabel, seriesImage, labelImage)
	}
}

// images answers the eye-catch image the series and the label point at.
func (f *wholeEyeCatchChangeAuditFixture) images(t *testing.T) (series, label string) {
	t.Helper()

	ctx := context.Background()
	if err := f.env.PG.DB.QueryRowContext(ctx, "SELECT COALESCE(eye_catch_image_id::text, '') FROM series WHERE id = $1", f.series.ID).Scan(&series); err != nil {
		t.Fatalf("read the series' eye-catch: %v", err)
	}
	if err := f.env.PG.DB.QueryRowContext(ctx, "SELECT COALESCE(eye_catch_image_id::text, '') FROM labels WHERE id = $1", f.label.ID).Scan(&label); err != nil {
		t.Fatalf("read the label's eye-catch: %v", err)
	}
	if series == "" || label == "" {
		t.Fatalf("eye-catches = %q, %q, want both uploaded", series, label)
	}
	return series, label
}
