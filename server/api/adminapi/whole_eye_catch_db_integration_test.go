package adminapi

import (
	"context"
	"testing"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// A save from the cover tab changes the image and nothing else: a title saved
// between the read the tab was rendered from and the upload survives the
// upload and the removal, and neither moves the revision a Basics save
// compares.
func TestDBSeriesEyeCatchImageWritesOnlyTheImage(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	ctx := testutil.WithBearer(context.Background(), tenant.token())
	client := env.seriesClient()
	seriesPublicID := createDBSeries(t, client, tenant, "Before")
	seriesID := env.seriesID(t, seriesPublicID)

	read, err := client.GetSeries(ctx, &publiraadminv1.GetSeriesRequest{Tenant: tenant.tenantContext(), PublicId: seriesPublicID})
	if err != nil {
		t.Fatalf("GetSeries: %v", err)
	}
	renamed, err := client.UpdateSeries(ctx, &publiraadminv1.UpdateSeriesRequest{
		Tenant:     tenant.tenantContext(),
		SeriesId:   seriesID,
		Title:      "After",
		UpdateMask: &fieldmaskpb.FieldMask{Paths: []string{"title"}},
	})
	if err != nil {
		t.Fatalf("UpdateSeries: %v", err)
	}
	if renamed.Revision != read.Revision+1 {
		t.Fatalf("revision after a save = %d, want %d", renamed.Revision, read.Revision+1)
	}

	uploaded, err := client.UploadSeriesEyeCatchImage(ctx, &publiraadminv1.UploadSeriesEyeCatchImageRequest{
		Tenant:           tenant.tenantContext(),
		SeriesId:         seriesID,
		ImageData:        aspectJPEG(t, 2400, 3200),
		ImageContentType: "image/jpeg",
	})
	if err != nil {
		t.Fatalf("UploadSeriesEyeCatchImage: %v", err)
	}
	if got := len(uploaded.Series.GetEyeCatchImageVariants()); got != eyeCatchVariantCount {
		t.Fatalf("uploaded variants = %d, want %d", got, eyeCatchVariantCount)
	}
	if uploaded.Series.Title != "After" {
		t.Fatalf("title after the upload = %q, want the one saved since the read", uploaded.Series.Title)
	}

	removed, err := client.DeleteSeriesEyeCatchImage(ctx, &publiraadminv1.DeleteSeriesEyeCatchImageRequest{Tenant: tenant.tenantContext(), SeriesId: seriesID})
	if err != nil {
		t.Fatalf("DeleteSeriesEyeCatchImage: %v", err)
	}
	if got := len(removed.Series.GetEyeCatchImageVariants()); got != 0 {
		t.Fatalf("variants after the removal = %d, want none", got)
	}
	// Removing an eye-catch the series no longer has is not an error.
	if _, err := client.DeleteSeriesEyeCatchImage(ctx, &publiraadminv1.DeleteSeriesEyeCatchImageRequest{Tenant: tenant.tenantContext(), SeriesId: seriesID}); err != nil {
		t.Fatalf("DeleteSeriesEyeCatchImage of a series with none: %v", err)
	}

	got, err := client.GetSeries(ctx, &publiraadminv1.GetSeriesRequest{Tenant: tenant.tenantContext(), PublicId: seriesPublicID})
	if err != nil {
		t.Fatalf("GetSeries: %v", err)
	}
	if got.Series.Title != "After" {
		t.Fatalf("title = %q, want the one saved through UpdateSeries", got.Series.Title)
	}
	if got.Revision != renamed.Revision {
		t.Fatalf("revision after the eye-catch writes = %d, want %d", got.Revision, renamed.Revision)
	}
	if count := env.countRows(t,
		"SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND action = 'series_updated' AND target_id = $2", tenant.Tenant.ID, seriesPublicID,
	); count != 3 {
		t.Fatalf("series_updated entries = %d, want one for the save, the upload, and the removal", count)
	}
}

func TestDBSeriesEyeCatchImageRefusesWhatItCannotWrite(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenantA := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	tenantB := env.seedTenantWithAdmin(t, "TENANTB", "tenant-b.example.com", "Tenant B", "TBUSER01", "admin@tenant-b.example.com")
	client := env.seriesClient()
	otherSeriesID := env.seriesID(t, createDBSeries(t, client, tenantB, "Other Tenant"))
	ctx := testutil.WithBearer(context.Background(), tenantA.token())

	if _, err := client.UploadSeriesEyeCatchImage(ctx, &publiraadminv1.UploadSeriesEyeCatchImageRequest{
		Tenant:    tenantA.tenantContext(),
		SeriesId:  otherSeriesID,
		ImageData: aspectJPEG(t, 2400, 3200),
	}); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("upload to another tenant's series: %v, want not_found", err)
	}
	if _, err := client.DeleteSeriesEyeCatchImage(ctx, &publiraadminv1.DeleteSeriesEyeCatchImageRequest{
		Tenant:   tenantA.tenantContext(),
		SeriesId: otherSeriesID,
	}); connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("removal from another tenant's series: %v, want not_found", err)
	}
	ownSeriesID := env.seriesID(t, createDBSeries(t, client, tenantA, "Own"))
	if _, err := client.UploadSeriesEyeCatchImage(ctx, &publiraadminv1.UploadSeriesEyeCatchImageRequest{
		Tenant:   tenantA.tenantContext(),
		SeriesId: ownSeriesID,
	}); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("upload without an image: %v, want invalid_argument", err)
	}
}

// The label's eye-catch tab sends no name, so a rename saved since the tab was
// rendered survives the upload and the removal.
func TestDBLabelEyeCatchImageWritesOnlyTheImage(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	ctx := testutil.WithBearer(context.Background(), tenant.token())
	labels := env.labelClient()

	created, err := labels.CreateLabel(ctx, &publiraadminv1.CreateLabelRequest{Tenant: tenant.tenantContext(), Name: "Before"})
	if err != nil {
		t.Fatalf("CreateLabel: %v", err)
	}
	if _, err := labels.UpdateLabel(ctx, &publiraadminv1.UpdateLabelRequest{Tenant: tenant.tenantContext(), LabelId: created.Label.Id, Name: "After"}); err != nil {
		t.Fatalf("UpdateLabel: %v", err)
	}

	uploaded, err := labels.UploadLabelEyeCatchImage(ctx, &publiraadminv1.UploadLabelEyeCatchImageRequest{
		Tenant:           tenant.tenantContext(),
		LabelId:          created.Label.Id,
		ImageData:        aspectJPEG(t, 2400, 3200),
		ImageContentType: "image/jpeg",
	})
	if err != nil {
		t.Fatalf("UploadLabelEyeCatchImage: %v", err)
	}
	if got := len(uploaded.Label.GetEyeCatchImageVariants()); got != eyeCatchVariantCount {
		t.Fatalf("uploaded variants = %d, want %d", got, eyeCatchVariantCount)
	}
	if uploaded.Label.Name != "After" {
		t.Fatalf("name after the upload = %q, want the one saved since", uploaded.Label.Name)
	}

	removed, err := labels.DeleteLabelEyeCatchImage(ctx, &publiraadminv1.DeleteLabelEyeCatchImageRequest{Tenant: tenant.tenantContext(), LabelId: created.Label.Id})
	if err != nil {
		t.Fatalf("DeleteLabelEyeCatchImage: %v", err)
	}
	if got := len(removed.Label.GetEyeCatchImageVariants()); got != 0 {
		t.Fatalf("variants after the removal = %d, want none", got)
	}
	if removed.Label.Name != "After" {
		t.Fatalf("name after the removal = %q, want the one saved since", removed.Label.Name)
	}
	if _, err := labels.DeleteLabelEyeCatchImage(ctx, &publiraadminv1.DeleteLabelEyeCatchImageRequest{Tenant: tenant.tenantContext(), LabelId: created.Label.Id}); err != nil {
		t.Fatalf("DeleteLabelEyeCatchImage of a label with none: %v", err)
	}
	if count := env.countRows(t,
		"SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND action = 'label_updated' AND target_id = $2", tenant.Tenant.ID, created.Label.PublicId,
	); count != 3 {
		t.Fatalf("label_updated entries = %d, want one for the rename, the upload, and the removal", count)
	}
}
