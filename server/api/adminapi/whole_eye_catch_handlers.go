package adminapi

import (
	"context"
	"database/sql"
	"errors"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/clientip"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/imageproc"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
)

// The whole eye-catch of a series and of a label is written here on its own,
// so a screen that changes only the image sends nothing else: UpdateSeries and
// UpdateLabel write their other fields back with every image they carry.

func (s *adminServer) UploadSeriesEyeCatchImage(
	ctx context.Context,
	req *publiraadminv1.UploadSeriesEyeCatchImageRequest,
) (*publiraadminv1.UploadSeriesEyeCatchImageResponse, error) {
	if _, err := s.requireTenantEditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	seriesID, err := parseRecordID(req.SeriesId, "series_id")
	if err != nil {
		return nil, err
	}
	variants, err := s.wholeEyeCatchVariants(ctx, tenant.ID, req.ImageData, req.ImageContentType)
	if err != nil {
		return nil, err
	}

	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		current, err := s.lockSeriesEyeCatch(txCtx, tenant.ID, seriesID)
		if err != nil {
			return nil, err
		}
		imageID, err := s.storeOwnerImage(txCtx, seriesImages, ownerImageRef(tenant, current.ID, current.PublicID), variants)
		if err != nil {
			return nil, err
		}
		if err := s.queriesFor(txCtx).UpdateSeriesEyeCatchImageID(txCtx, dbmodels.UpdateSeriesEyeCatchImageIDParams{
			TenantID:        tenant.ID,
			ID:              current.ID,
			EyeCatchImageID: uuid.NullUUID{UUID: imageID, Valid: true},
		}); err != nil {
			return nil, s.internalDBError(ctx, "failed to point the series at its eye catch image", err, "tenant_id", tenant.ID.String(), "series_id", current.ID.String())
		}
		if err := s.writeSeriesUpdated(txCtx, tenant.ID, current.PublicID); err != nil {
			return nil, err
		}
		return seriesEyeCatchRevalidateTags(tenant.ID, current), nil
	}); err != nil {
		return nil, err
	}

	series, err := s.seriesWithEyeCatchVariants(ctx, tenant.ID, seriesID)
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.UploadSeriesEyeCatchImageResponse{Series: series}, nil
}

func (s *adminServer) DeleteSeriesEyeCatchImage(
	ctx context.Context,
	req *publiraadminv1.DeleteSeriesEyeCatchImageRequest,
) (*publiraadminv1.DeleteSeriesEyeCatchImageResponse, error) {
	if _, err := s.requireTenantEditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	seriesID, err := parseRecordID(req.SeriesId, "series_id")
	if err != nil {
		return nil, err
	}

	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		current, err := s.lockSeriesEyeCatch(txCtx, tenant.ID, seriesID)
		if err != nil {
			return nil, err
		}
		if !current.EyeCatchImageID.Valid {
			return nil, nil
		}
		// The image row stays behind, unreferenced, for the orphan image sweep
		// to take with its objects.
		if err := s.queriesFor(txCtx).UpdateSeriesEyeCatchImageID(txCtx, dbmodels.UpdateSeriesEyeCatchImageIDParams{
			TenantID: tenant.ID,
			ID:       current.ID,
		}); err != nil {
			return nil, s.internalDBError(ctx, "failed to clear the series eye catch image", err, "tenant_id", tenant.ID.String(), "series_id", current.ID.String())
		}
		if err := s.writeSeriesUpdated(txCtx, tenant.ID, current.PublicID); err != nil {
			return nil, err
		}
		return seriesEyeCatchRevalidateTags(tenant.ID, current), nil
	}); err != nil {
		return nil, err
	}

	series, err := s.seriesWithEyeCatchVariants(ctx, tenant.ID, seriesID)
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.DeleteSeriesEyeCatchImageResponse{Series: series}, nil
}

// lockSeriesEyeCatch locks the series row and then reads the series as a
// separate statement, so two writes to one series' eye-catch serialize and the
// second sees what the first committed.
func (s *adminServer) lockSeriesEyeCatch(ctx context.Context, tenantID, seriesID uuid.UUID) (dbmodels.GetSeriesByIDForTenantRow, error) {
	if _, err := s.queriesFor(ctx).LockSeriesByIDForTenant(ctx, dbmodels.LockSeriesByIDForTenantParams{TenantID: tenantID, ID: seriesID}); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return dbmodels.GetSeriesByIDForTenantRow{}, connect.NewError(connect.CodeNotFound, "series not found")
		}
		return dbmodels.GetSeriesByIDForTenantRow{}, s.internalDBError(ctx, "failed to lock series for its eye catch image", err, "tenant_id", tenantID.String(), "series_id", seriesID.String())
	}
	return s.seriesByID(ctx, tenantID, seriesID)
}

func (s *adminServer) seriesByID(ctx context.Context, tenantID, seriesID uuid.UUID) (dbmodels.GetSeriesByIDForTenantRow, error) {
	row, err := s.queriesFor(ctx).GetSeriesByIDForTenant(ctx, dbmodels.GetSeriesByIDForTenantParams{TenantID: tenantID, ID: seriesID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return dbmodels.GetSeriesByIDForTenantRow{}, connect.NewError(connect.CodeNotFound, "series not found")
		}
		return dbmodels.GetSeriesByIDForTenantRow{}, s.internalDBError(ctx, "failed to get series", err, "tenant_id", tenantID.String(), "series_id", seriesID.String())
	}
	return row, nil
}

// seriesEyeCatchRevalidateTags drops what a reader sees of the series, which
// only a series on the site, or scheduled for it, is cached as.
func seriesEyeCatchRevalidateTags(tenantID uuid.UUID, series dbmodels.GetSeriesByIDForTenantRow) []string {
	if !series.IsPublished {
		return nil
	}
	return seriesRevalidateTags(tenantID.String(), series.PublicID)
}

// writeSeriesUpdated writes the entry of a change to a series, on the querier
// txCtx carries, under the action every write to the series' own fields is
// filed under.
func (s *adminServer) writeSeriesUpdated(txCtx context.Context, tenantID uuid.UUID, seriesPublicID string) error {
	sessionCtx, ok := rpcmiddleware.SessionContextFromContext(txCtx)
	if !ok {
		return nil
	}
	return s.writeChangeAudit(txCtx, s.queriesFor(txCtx), auditlog.TenantEntry{
		TenantID:    tenantID,
		ActorUserID: sessionCtx.User.ID,
		ActorRole:   sessionCtx.Role,
		Action:      "series_updated",
		TargetType:  "series",
		TargetID:    seriesPublicID,
		Outcome:     auditlog.OutcomeSuccess,
		ClientIP:    clientip.FromContext(txCtx),
	})
}

// wholeEyeCatchVariants cuts every ratio of a whole eye-catch out of an
// upload, before any transaction, so a refused image costs no database work
// and the cut does not run while the owner's row is held.
func (s *adminServer) wholeEyeCatchVariants(ctx context.Context, tenantID uuid.UUID, data []byte, contentType string) ([]imageproc.Variant, error) {
	image, err := s.normalizeUploadedImage(data, contentType, "image_data", "image_content_type")
	if err != nil {
		return nil, err
	}
	if image == nil {
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("image_data is required"), "image_data")
	}
	if s.storage == nil {
		return nil, connect.NewError(connect.CodeInternal, "storage provider is not configured")
	}
	variants, err := s.imageProcessor.EyeCatch(ctx, image.Data, image.ContentType)
	if err != nil {
		return nil, s.uploadedImageError(ctx, err, tenantID, "image_data")
	}
	return variants, nil
}

func (s *adminServer) UploadLabelEyeCatchImage(
	ctx context.Context,
	req *publiraadminv1.UploadLabelEyeCatchImageRequest,
) (*publiraadminv1.UploadLabelEyeCatchImageResponse, error) {
	if _, err := s.requireTenantEditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	id, err := parseRecordID(req.LabelId, "label_id")
	if err != nil {
		return nil, err
	}
	variants, err := s.wholeEyeCatchVariants(ctx, tenant.ID, req.ImageData, req.ImageContentType)
	if err != nil {
		return nil, err
	}

	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		if err := s.lockLabelByID(txCtx, tenant.ID, id); err != nil {
			return nil, err
		}
		current, err := s.labelByID(txCtx, tenant.ID, id)
		if err != nil {
			return nil, err
		}
		imageID, err := s.storeOwnerImage(txCtx, labelImages, ownerImageRef(tenant, current.ID, current.PublicID), variants)
		if err != nil {
			return nil, err
		}
		if err := s.queriesFor(txCtx).UpdateLabelEyeCatchImageID(txCtx, dbmodels.UpdateLabelEyeCatchImageIDParams{
			TenantID:        tenant.ID,
			ID:              current.ID,
			EyeCatchImageID: uuid.NullUUID{UUID: imageID, Valid: true},
		}); err != nil {
			return nil, s.internalDBError(ctx, "failed to point the label at its eye catch image", err, "tenant_id", tenant.ID.String(), "label_id", current.ID.String())
		}
		if err := s.writeLabelUpdated(txCtx, tenant.ID, current.PublicID); err != nil {
			return nil, err
		}
		return labelRevalidateTags(tenant.ID.String()), nil
	}); err != nil {
		return nil, err
	}

	label, err := s.labelWithEyeCatchVariants(ctx, tenant.ID, id)
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.UploadLabelEyeCatchImageResponse{Label: label}, nil
}

func (s *adminServer) DeleteLabelEyeCatchImage(
	ctx context.Context,
	req *publiraadminv1.DeleteLabelEyeCatchImageRequest,
) (*publiraadminv1.DeleteLabelEyeCatchImageResponse, error) {
	if _, err := s.requireTenantEditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	id, err := parseRecordID(req.LabelId, "label_id")
	if err != nil {
		return nil, err
	}

	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		if err := s.lockLabelByID(txCtx, tenant.ID, id); err != nil {
			return nil, err
		}
		current, err := s.labelByID(txCtx, tenant.ID, id)
		if err != nil {
			return nil, err
		}
		if !current.EyeCatchImageID.Valid {
			return nil, nil
		}
		// The image row stays behind, unreferenced, for the orphan image sweep
		// to take with its objects.
		if err := s.queriesFor(txCtx).UpdateLabelEyeCatchImageID(txCtx, dbmodels.UpdateLabelEyeCatchImageIDParams{
			TenantID: tenant.ID,
			ID:       current.ID,
		}); err != nil {
			return nil, s.internalDBError(ctx, "failed to clear the label eye catch image", err, "tenant_id", tenant.ID.String(), "label_id", current.ID.String())
		}
		if err := s.writeLabelUpdated(txCtx, tenant.ID, current.PublicID); err != nil {
			return nil, err
		}
		return labelRevalidateTags(tenant.ID.String()), nil
	}); err != nil {
		return nil, err
	}

	label, err := s.labelWithEyeCatchVariants(ctx, tenant.ID, id)
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.DeleteLabelEyeCatchImageResponse{Label: label}, nil
}

// writeLabelUpdated writes the entry of a change to a label, on the querier
// txCtx carries, under the action UpdateLabel files every save under.
func (s *adminServer) writeLabelUpdated(txCtx context.Context, tenantID uuid.UUID, labelPublicID string) error {
	sessionCtx, ok := rpcmiddleware.SessionContextFromContext(txCtx)
	if !ok {
		return nil
	}
	return s.writeChangeAudit(txCtx, s.queriesFor(txCtx), auditlog.TenantEntry{
		TenantID:    tenantID,
		ActorUserID: sessionCtx.User.ID,
		ActorRole:   sessionCtx.Role,
		Action:      "label_updated",
		TargetType:  "label",
		TargetID:    labelPublicID,
		Outcome:     auditlog.OutcomeSuccess,
		ClientIP:    clientip.FromContext(txCtx),
	})
}
