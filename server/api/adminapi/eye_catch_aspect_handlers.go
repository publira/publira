package adminapi

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/api/protomapper"
	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/clientip"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/imageproc"
	"github.com/publira/publira/server/internal/ownerimages"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
)

// An eye-catch holds one image per aspect ratio, and the ratios are
// independent: nothing records where a ratio's image came from, and no ratio
// stands in for another. Uploading an image for one ratio replaces that
// ratio's rows and leaves the rest untouched; uploading a whole eye-catch
// crops all four out of the one image at that moment and stores each as its
// own ratio, keeping no reference back to what it was cropped from.

// resolveEyeCatchAspect reads the requested ratio, naming the ratios that do
// exist when it is not one of them: the caller is a console picking from a
// fixed set, so a miss is a bug worth reading in the error.
func resolveEyeCatchAspect(variantType string) (imageproc.EyeCatchAspect, error) {
	aspects := imageproc.EyeCatchAspects()
	if aspect, ok := imageproc.LookupEyeCatchAspect(strings.TrimSpace(variantType)); ok {
		return aspect, nil
	}
	known := make([]string, 0, len(aspects))
	for _, candidate := range aspects {
		known = append(known, candidate.VariantType)
	}
	return imageproc.EyeCatchAspect{}, rpcerrors.NewFieldViolationError(
		connect.CodeInvalidArgument,
		fmt.Errorf("variant_type must be one of %s", strings.Join(known, ", ")),
		"variant_type",
	)
}

// imageCropRect carries the requested rectangle into imageproc. A nil message
// keeps the centre crop. Every upload an editor can frame goes through it,
// whatever shape the image is cut to afterwards.
func imageCropRect(crop *publirattypesv1.ImageCropRect) *imageproc.CropRect {
	if crop == nil {
		return nil
	}
	return &imageproc.CropRect{
		X:      int(crop.GetX()),
		Y:      int(crop.GetY()),
		Width:  int(crop.GetWidth()),
		Height: int(crop.GetHeight()),
	}
}

// eyeCatchAspectBuildError reports a rejected upload against the field that
// caused it: the rectangle when the rectangle is at fault, and the image
// otherwise. Blaming image_data for a bad selection would ask an editor to
// replace a file that is fine.
func (s *adminServer) eyeCatchAspectBuildError(ctx context.Context, err error, tenantID uuid.UUID) error {
	field := "image_data"
	if errors.Is(err, imageproc.ErrInvalidCrop) {
		field = "crop"
	}
	return s.uploadedImageError(ctx, err, tenantID, field)
}

// aspectImageUpload is the part of a ratio upload's request that is the same
// whichever record it is for.
type aspectImageUpload interface {
	GetVariantType() string
	GetImageData() []byte
	GetImageContentType() string
	GetCrop() *publirattypesv1.ImageCropRect
}

// aspectImageHolder is the record a ratio upload is for, as one read of it
// found it: the image whose ratio is replaced, and the tags of the cached
// answers that show it.
type aspectImageHolder struct {
	id       uuid.UUID
	publicID string
	imageID  uuid.NullUUID
	tags     []string
}

// aspectImageOwner is what uploadAspectImage has to be told of the kind of
// record it replaces a ratio of.
type aspectImageOwner struct {
	images      ownerimages.Owner[Querier]
	auditTarget string
	auditAction string
	// noImage is the refusal of a record that has no image to replace a ratio
	// of.
	noImage string
	read    func(ctx context.Context) (aspectImageHolder, error)
	// readLocked takes the lock every image write on the record serializes
	// behind, and then reads the record as a separate statement.
	readLocked func(txCtx context.Context) (aspectImageHolder, error)
	// afterReplace is whatever else the upload changes, in its transaction.
	// Nil means nothing.
	afterReplace func(txCtx context.Context) error
}

// uploadAspectImage replaces one ratio of the image a record already has. The
// ratio is cut before the transaction, so a refused image costs no write and
// the cut does not run while the record's row is held.
func (s *adminServer) uploadAspectImage(ctx context.Context, tenant dbmodels.Tenant, upload aspectImageUpload, owner aspectImageOwner) error {
	aspect, err := resolveEyeCatchAspect(upload.GetVariantType())
	if err != nil {
		return err
	}
	image, err := normalizeUploadedImage(upload.GetImageData(), upload.GetImageContentType(), "image_data", "image_content_type")
	if err != nil {
		return err
	}
	if image == nil {
		return rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("image_data is required"), "image_data")
	}
	if s.storage == nil {
		return connect.NewError(connect.CodeInternal, "storage provider is not configured")
	}

	current, err := owner.read(ctx)
	if err != nil {
		return err
	}
	// A ratio image replaces one slot of an existing image. Creating the image
	// from a single ratio would leave the other three with nothing at all, so
	// the image has to be there first.
	if !current.imageID.Valid {
		return connect.NewError(connect.CodeFailedPrecondition, owner.noImage)
	}
	variants, err := s.imageProcessor.EyeCatchAspect(ctx, image.Data, image.ContentType, aspect.VariantType, imageCropRect(upload.GetCrop()))
	if err != nil {
		return s.eyeCatchAspectBuildError(ctx, err, tenant.ID)
	}

	return s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		// Two uploads racing on the same ratio would both clear it and then
		// both insert the same (image, ratio, width), and the loser fails its
		// unique index after it has already written its objects. The lock
		// serializes them; the record is re-read behind it, because a
		// replacement of the whole image may have repointed it since the read
		// above.
		locked, err := owner.readLocked(txCtx)
		if err != nil {
			return nil, err
		}
		if !locked.imageID.Valid {
			return nil, connect.NewError(connect.CodeFailedPrecondition, owner.noImage)
		}
		if err := s.replaceOwnerImageType(txCtx, owner.images, ownerImageRef(tenant, locked.id, locked.publicID), locked.imageID.UUID, aspect.VariantType, variants); err != nil {
			return nil, err
		}
		if owner.afterReplace != nil {
			if err := owner.afterReplace(txCtx); err != nil {
				return nil, err
			}
		}
		if err := s.writeEyeCatchAspectAudit(txCtx, tenant.ID, owner.auditTarget, locked.publicID, owner.auditAction, aspect.VariantType); err != nil {
			return nil, err
		}
		return locked.tags, nil
	})
}

func (s *adminServer) UploadSeriesEyeCatchAspectImage(
	ctx context.Context,
	req *publiraadminv1.UploadSeriesEyeCatchAspectImageRequest,
) (*publiraadminv1.UploadSeriesEyeCatchAspectImageResponse, error) {
	if _, err := s.requireTenantEditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	id, err := parseRecordID(req.SeriesId, "series_id")
	if err != nil {
		return nil, err
	}
	if err := s.uploadAspectImage(ctx, tenant, req, aspectImageOwner{
		images:      seriesImages,
		auditTarget: "series",
		auditAction: "series_eye_catch_aspect_image_uploaded",
		noImage:     "series has no eye catch image yet",
		read: func(ctx context.Context) (aspectImageHolder, error) {
			row, err := s.seriesByID(ctx, tenant.ID, id)
			return seriesAspectImageHolder(tenant.ID, row), err
		},
		readLocked: func(txCtx context.Context) (aspectImageHolder, error) {
			row, err := s.lockSeriesEyeCatch(txCtx, tenant.ID, id)
			return seriesAspectImageHolder(tenant.ID, row), err
		},
	}); err != nil {
		return nil, err
	}

	series, err := s.seriesWithEyeCatchVariants(ctx, tenant.ID, id)
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.UploadSeriesEyeCatchAspectImageResponse{Series: series}, nil
}

func seriesAspectImageHolder(tenantID uuid.UUID, row dbmodels.GetSeriesByIDForTenantRow) aspectImageHolder {
	return aspectImageHolder{id: row.ID, publicID: row.PublicID, imageID: row.EyeCatchImageID, tags: seriesEyeCatchRevalidateTags(tenantID, row)}
}

// seriesWithEyeCatchVariants re-reads the series so the response carries the
// variant list delivery would now serve.
func (s *adminServer) seriesWithEyeCatchVariants(ctx context.Context, tenantID, seriesID uuid.UUID) (*publirattypesv1.Series, error) {
	row, err := s.queriesFor(ctx).GetSeriesByIDForTenant(ctx, dbmodels.GetSeriesByIDForTenantParams{TenantID: tenantID, ID: seriesID})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get series after eye catch aspect upload", err, "tenant_id", tenantID.String(), "series_id", seriesID.String())
	}
	creatorsBySeriesID, err := s.seriesCreatorsBySeriesIDs(ctx, tenantID, []uuid.UUID{row.ID})
	if err != nil {
		return nil, err
	}
	series, err := protomapper.SeriesFromGetSeriesByIDForTenantRow(row)
	if err != nil {
		return nil, s.internalError(ctx, "series listing holds a value this build does not know", err, "tenant_id", tenantID.String(), "series_id", seriesID.String())
	}
	series.Creators = creatorsBySeriesID[row.ID]
	if row.EyeCatchImageID.Valid {
		variantsByImageID, variantErr := s.ownerImageVariants(ctx, seriesImages, tenantID, []uuid.UUID{row.EyeCatchImageID.UUID})
		if variantErr != nil {
			return nil, variantErr
		}
		series.EyeCatchImageVariants = variantsByImageID[row.EyeCatchImageID.UUID]
	}
	return series, nil
}

func (s *adminServer) UploadLabelEyeCatchAspectImage(
	ctx context.Context,
	req *publiraadminv1.UploadLabelEyeCatchAspectImageRequest,
) (*publiraadminv1.UploadLabelEyeCatchAspectImageResponse, error) {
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
	if err := s.uploadAspectImage(ctx, tenant, req, aspectImageOwner{
		images:      labelImages,
		auditTarget: "label",
		auditAction: "label_eye_catch_aspect_image_uploaded",
		noImage:     "label has no eye catch image yet",
		read: func(ctx context.Context) (aspectImageHolder, error) {
			row, err := s.labelByID(ctx, tenant.ID, id)
			return labelAspectImageHolder(tenant.ID, row), err
		},
		readLocked: func(txCtx context.Context) (aspectImageHolder, error) {
			if err := s.lockLabelByID(txCtx, tenant.ID, id); err != nil {
				return aspectImageHolder{}, err
			}
			row, err := s.labelByID(txCtx, tenant.ID, id)
			return labelAspectImageHolder(tenant.ID, row), err
		},
	}); err != nil {
		return nil, err
	}

	label, err := s.labelWithEyeCatchVariants(ctx, tenant.ID, id)
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.UploadLabelEyeCatchAspectImageResponse{Label: label}, nil
}

func labelAspectImageHolder(tenantID uuid.UUID, row dbmodels.GetLabelByIDForTenantRow) aspectImageHolder {
	return aspectImageHolder{id: row.ID, publicID: row.PublicID, imageID: row.EyeCatchImageID, tags: labelRevalidateTags(tenantID.String())}
}

func (s *adminServer) labelWithEyeCatchVariants(ctx context.Context, tenantID, id uuid.UUID) (*publirattypesv1.Label, error) {
	row, err := s.labelByID(ctx, tenantID, id)
	if err != nil {
		return nil, err
	}
	var variants []*publirattypesv1.SeriesEyeCatchVariant
	if row.EyeCatchImageID.Valid {
		variantsByImageID, variantErr := s.ownerImageVariants(ctx, labelImages, tenantID, []uuid.UUID{row.EyeCatchImageID.UUID})
		if variantErr != nil {
			return nil, variantErr
		}
		variants = variantsByImageID[row.EyeCatchImageID.UUID]
	}
	return adminLabel(row.ID, protomapper.LabelWithImage(row.PublicID, row.Name, row.EyeCatchImageUpdatedAt, variants)), nil
}

// writeEyeCatchAspectAudit writes the entry of a ratio upload on the querier
// txCtx carries, so it commits with the upload or not at all. The change is
// filed under the entity it belongs to, with the ratio in the target so a
// reader can tell which slot moved.
func (s *adminServer) writeEyeCatchAspectAudit(txCtx context.Context, tenantID uuid.UUID, targetType, entityPublicID, action, variantType string) error {
	sessionCtx, ok := rpcmiddleware.SessionContextFromContext(txCtx)
	if !ok {
		return nil
	}
	return s.writeChangeAudit(txCtx, s.queriesFor(txCtx), auditlog.TenantEntry{
		TenantID:    tenantID,
		ActorUserID: sessionCtx.User.ID,
		ActorRole:   sessionCtx.Role,
		Action:      action,
		TargetType:  targetType,
		TargetID:    fmt.Sprintf("%s/%s", entityPublicID, variantType),
		Outcome:     auditlog.OutcomeSuccess,
		ClientIP:    clientip.FromContext(txCtx),
	})
}

func (s *adminServer) UploadGenreEyeCatchAspectImage(
	ctx context.Context,
	req *publiraadminv1.UploadGenreEyeCatchAspectImageRequest,
) (*publiraadminv1.UploadGenreEyeCatchAspectImageResponse, error) {
	if _, err := s.requireTenantEditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	id, err := parseRecordID(req.GenreId, "genre_id")
	if err != nil {
		return nil, err
	}
	if err := s.uploadAspectImage(ctx, tenant, req, aspectImageOwner{
		images:      genreImages,
		auditTarget: "genre",
		auditAction: "genre_eye_catch_aspect_image_uploaded",
		noImage:     "genre has no eye catch image yet",
		read: func(ctx context.Context) (aspectImageHolder, error) {
			row, err := s.genreByID(ctx, tenant.ID, id)
			return genreAspectImageHolder(tenant.ID, row), err
		},
		readLocked: func(txCtx context.Context) (aspectImageHolder, error) {
			if err := s.lockGenreByID(txCtx, tenant.ID, id); err != nil {
				return aspectImageHolder{}, err
			}
			row, err := s.genreByID(txCtx, tenant.ID, id)
			return genreAspectImageHolder(tenant.ID, row), err
		},
	}); err != nil {
		return nil, err
	}

	genre, err := s.genreWithEyeCatch(ctx, tenant.ID, id)
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.UploadGenreEyeCatchAspectImageResponse{Genre: genre}, nil
}

func genreAspectImageHolder(tenantID uuid.UUID, row dbmodels.GetGenreByIDForTenantRow) aspectImageHolder {
	return aspectImageHolder{id: row.ID, publicID: row.PublicID, imageID: row.EyeCatchImageID, tags: genreRevalidateTags(tenantID.String())}
}
