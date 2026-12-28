package adminapi

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/api/protomapper"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/imageproc"
	"github.com/publira/publira/server/internal/imageprocessor"
	"github.com/publira/publira/server/internal/ownerimages"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
)

// Each aggregate an admin RPC stores an image for is an ownerimages.Owner over
// its own generated queries. What tells two of them apart is here; what they
// do with those queries is in ownerimages.

var genreImages = ownerimages.Owner[Querier]{
	Collection: "genres",
	CreateImage: func(ctx context.Context, q Querier, image ownerimages.Image) error {
		_, err := q.CreateGenreImage(ctx, dbmodels.CreateGenreImageParams{ID: image.ID, TenantID: image.TenantID, GenreID: image.OwnerID})
		return err
	},
	CreateVariant: func(ctx context.Context, q Querier, v ownerimages.Variant) error {
		_, err := q.CreateGenreImageVariant(ctx, dbmodels.CreateGenreImageVariantParams{
			ID: v.ID, TenantID: v.TenantID, GenreImageID: v.ImageID, VariantType: v.VariantType, Label: v.Label,
			StorageProvider: v.StorageProvider, ObjectKey: v.ObjectKey, ContentType: v.ContentType,
			FileSizeBytes: v.FileSizeBytes, Width: v.Width, Height: v.Height,
			MasterObjectKey: v.Master.ObjectKey, MasterContentType: v.Master.ContentType,
			MasterX: v.Master.X, MasterY: v.Master.Y, MasterWidth: v.Master.Width, MasterHeight: v.Master.Height,
		})
		return err
	},
	ListVariants: func(ctx context.Context, q Querier, tenantID uuid.UUID, imageIDs []uuid.UUID) ([]ownerimages.Variant, error) {
		rows, err := q.ListGenreImageVariantsByImageIDs(ctx, dbmodels.ListGenreImageVariantsByImageIDsParams{TenantID: tenantID, ImageIds: imageIDs})
		return mapRows(rows, func(row dbmodels.ListGenreImageVariantsByImageIDsRow) ownerimages.Variant {
			return ownerimages.Variant{ID: row.ID, ImageID: row.GenreImageID, VariantType: row.VariantType, Label: row.Label, ContentType: row.ContentType, FileSizeBytes: row.FileSizeBytes, Width: row.Width, Height: row.Height}
		}), err
	},
	DeleteVariantsOfType: func(ctx context.Context, q Querier, tenantID, imageID uuid.UUID, variantType string) error {
		_, err := q.DeleteGenreImageVariantsByType(ctx, dbmodels.DeleteGenreImageVariantsByTypeParams{TenantID: tenantID, GenreImageID: imageID, VariantType: variantType})
		return err
	},
	TouchImage: func(ctx context.Context, q Querier, tenantID, imageID uuid.UUID) error {
		return q.TouchGenreImage(ctx, dbmodels.TouchGenreImageParams{TenantID: tenantID, ID: imageID})
	},
}

var seriesImages = ownerimages.Owner[Querier]{
	Collection: "series",
	CreateImage: func(ctx context.Context, q Querier, image ownerimages.Image) error {
		_, err := q.CreateSeriesImage(ctx, dbmodels.CreateSeriesImageParams{ID: image.ID, TenantID: image.TenantID, SeriesID: image.OwnerID})
		return err
	},
	CreateVariant: func(ctx context.Context, q Querier, v ownerimages.Variant) error {
		_, err := q.CreateSeriesImageVariant(ctx, dbmodels.CreateSeriesImageVariantParams{
			ID: v.ID, TenantID: v.TenantID, SeriesImageID: v.ImageID, VariantType: v.VariantType, Label: v.Label,
			StorageProvider: v.StorageProvider, ObjectKey: v.ObjectKey, ContentType: v.ContentType,
			FileSizeBytes: v.FileSizeBytes, Width: v.Width, Height: v.Height,
			MasterObjectKey: v.Master.ObjectKey, MasterContentType: v.Master.ContentType,
			MasterX: v.Master.X, MasterY: v.Master.Y, MasterWidth: v.Master.Width, MasterHeight: v.Master.Height,
		})
		return err
	},
	ListVariants: func(ctx context.Context, q Querier, tenantID uuid.UUID, imageIDs []uuid.UUID) ([]ownerimages.Variant, error) {
		rows, err := q.ListSeriesImageVariantsByImageIDs(ctx, dbmodels.ListSeriesImageVariantsByImageIDsParams{TenantID: tenantID, ImageIds: imageIDs})
		return mapRows(rows, func(row dbmodels.ListSeriesImageVariantsByImageIDsRow) ownerimages.Variant {
			return ownerimages.Variant{ID: row.ID, ImageID: row.SeriesImageID, VariantType: row.VariantType, Label: row.Label, ContentType: row.ContentType, FileSizeBytes: row.FileSizeBytes, Width: row.Width, Height: row.Height}
		}), err
	},
	DeleteVariantsOfType: func(ctx context.Context, q Querier, tenantID, imageID uuid.UUID, variantType string) error {
		_, err := q.DeleteSeriesImageVariantsByType(ctx, dbmodels.DeleteSeriesImageVariantsByTypeParams{TenantID: tenantID, SeriesImageID: imageID, VariantType: variantType})
		return err
	},
	TouchImage: func(ctx context.Context, q Querier, tenantID, imageID uuid.UUID) error {
		return q.TouchSeriesImage(ctx, dbmodels.TouchSeriesImageParams{TenantID: tenantID, ID: imageID})
	},
}

var labelImages = ownerimages.Owner[Querier]{
	Collection: "labels",
	CreateImage: func(ctx context.Context, q Querier, image ownerimages.Image) error {
		_, err := q.CreateLabelImage(ctx, dbmodels.CreateLabelImageParams{ID: image.ID, TenantID: image.TenantID, LabelID: image.OwnerID})
		return err
	},
	CreateVariant: func(ctx context.Context, q Querier, v ownerimages.Variant) error {
		_, err := q.CreateLabelImageVariant(ctx, dbmodels.CreateLabelImageVariantParams{
			ID: v.ID, TenantID: v.TenantID, LabelImageID: v.ImageID, VariantType: v.VariantType, Label: v.Label,
			StorageProvider: v.StorageProvider, ObjectKey: v.ObjectKey, ContentType: v.ContentType,
			FileSizeBytes: v.FileSizeBytes, Width: v.Width, Height: v.Height,
			MasterObjectKey: v.Master.ObjectKey, MasterContentType: v.Master.ContentType,
			MasterX: v.Master.X, MasterY: v.Master.Y, MasterWidth: v.Master.Width, MasterHeight: v.Master.Height,
		})
		return err
	},
	ListVariants: func(ctx context.Context, q Querier, tenantID uuid.UUID, imageIDs []uuid.UUID) ([]ownerimages.Variant, error) {
		rows, err := q.ListLabelImageVariantsByImageIDs(ctx, dbmodels.ListLabelImageVariantsByImageIDsParams{TenantID: tenantID, ImageIds: imageIDs})
		return mapRows(rows, func(row dbmodels.ListLabelImageVariantsByImageIDsRow) ownerimages.Variant {
			return ownerimages.Variant{ID: row.ID, ImageID: row.LabelImageID, VariantType: row.VariantType, Label: row.Label, ContentType: row.ContentType, FileSizeBytes: row.FileSizeBytes, Width: row.Width, Height: row.Height}
		}), err
	},
	DeleteVariantsOfType: func(ctx context.Context, q Querier, tenantID, imageID uuid.UUID, variantType string) error {
		_, err := q.DeleteLabelImageVariantsByType(ctx, dbmodels.DeleteLabelImageVariantsByTypeParams{TenantID: tenantID, LabelImageID: imageID, VariantType: variantType})
		return err
	},
	TouchImage: func(ctx context.Context, q Querier, tenantID, imageID uuid.UUID) error {
		return q.TouchLabelImage(ctx, dbmodels.TouchLabelImageParams{TenantID: tenantID, ID: imageID})
	},
}

// creatorImages holds a creator's icon: one square, stored as its original
// cut, which nothing replaces one ratio at a time.
var creatorImages = ownerimages.Owner[Querier]{
	Collection: "creators",
	CreateImage: func(ctx context.Context, q Querier, image ownerimages.Image) error {
		_, err := q.CreateCreatorImage(ctx, dbmodels.CreateCreatorImageParams{ID: image.ID, TenantID: image.TenantID, CreatorID: image.OwnerID})
		return err
	},
	CreateVariant: func(ctx context.Context, q Querier, v ownerimages.Variant) error {
		_, err := q.CreateCreatorImageVariant(ctx, dbmodels.CreateCreatorImageVariantParams{
			ID: v.ID, TenantID: v.TenantID, CreatorImageID: v.ImageID, Label: v.Label,
			StorageProvider: v.StorageProvider, ObjectKey: v.ObjectKey, ContentType: v.ContentType,
			FileSizeBytes: v.FileSizeBytes, Width: v.Width, Height: v.Height,
		})
		return err
	},
}

// episodeEyeCatchImages is read by episode rather than by image, through
// fillEpisodeEyeCatches, so it lists nothing here.
var episodeEyeCatchImages = ownerimages.Owner[Querier]{
	Collection: protomapper.EpisodeEyeCatchCollection,
	CreateImage: func(ctx context.Context, q Querier, image ownerimages.Image) error {
		_, err := q.CreateEpisodeEyeCatchImage(ctx, dbmodels.CreateEpisodeEyeCatchImageParams{ID: image.ID, TenantID: image.TenantID, EpisodeID: image.OwnerID})
		return err
	},
	CreateVariant: func(ctx context.Context, q Querier, v ownerimages.Variant) error {
		_, err := q.CreateEpisodeEyeCatchImageVariant(ctx, dbmodels.CreateEpisodeEyeCatchImageVariantParams{
			ID: v.ID, TenantID: v.TenantID, EpisodeEyeCatchImageID: v.ImageID, VariantType: v.VariantType, Label: v.Label,
			StorageProvider: v.StorageProvider, ObjectKey: v.ObjectKey, ContentType: v.ContentType,
			FileSizeBytes: v.FileSizeBytes, Width: v.Width, Height: v.Height,
			MasterObjectKey: v.Master.ObjectKey, MasterContentType: v.Master.ContentType,
			MasterX: v.Master.X, MasterY: v.Master.Y, MasterWidth: v.Master.Width, MasterHeight: v.Master.Height,
		})
		return err
	},
	DeleteVariantsOfType: func(ctx context.Context, q Querier, tenantID, imageID uuid.UUID, variantType string) error {
		_, err := q.DeleteEpisodeEyeCatchImageVariantsByType(ctx, dbmodels.DeleteEpisodeEyeCatchImageVariantsByTypeParams{TenantID: tenantID, EpisodeEyeCatchImageID: imageID, VariantType: variantType})
		return err
	},
	TouchImage: func(ctx context.Context, q Querier, tenantID, imageID uuid.UUID) error {
		return q.TouchEpisodeEyeCatchImage(ctx, dbmodels.TouchEpisodeEyeCatchImageParams{TenantID: tenantID, ID: imageID})
	},
}

var volumeCoverImages = ownerimages.Owner[Querier]{
	Collection: protomapper.VolumeCoverCollection,
	CreateImage: func(ctx context.Context, q Querier, image ownerimages.Image) error {
		_, err := q.CreateVolumeCoverImage(ctx, dbmodels.CreateVolumeCoverImageParams{ID: image.ID, TenantID: image.TenantID, VolumeID: image.OwnerID})
		return err
	},
	CreateVariant: func(ctx context.Context, q Querier, v ownerimages.Variant) error {
		_, err := q.CreateVolumeCoverImageVariant(ctx, dbmodels.CreateVolumeCoverImageVariantParams{
			ID: v.ID, TenantID: v.TenantID, VolumeCoverImageID: v.ImageID, VariantType: v.VariantType, Label: v.Label,
			StorageProvider: v.StorageProvider, ObjectKey: v.ObjectKey, ContentType: v.ContentType,
			FileSizeBytes: v.FileSizeBytes, Width: v.Width, Height: v.Height,
			MasterObjectKey: v.Master.ObjectKey, MasterContentType: v.Master.ContentType,
			MasterX: v.Master.X, MasterY: v.Master.Y, MasterWidth: v.Master.Width, MasterHeight: v.Master.Height,
		})
		return err
	},
	ListVariants: func(ctx context.Context, q Querier, tenantID uuid.UUID, imageIDs []uuid.UUID) ([]ownerimages.Variant, error) {
		rows, err := q.ListVolumeCoverImageVariantsByImageIDs(ctx, dbmodels.ListVolumeCoverImageVariantsByImageIDsParams{TenantID: tenantID, ImageIds: imageIDs})
		return mapRows(rows, func(row dbmodels.ListVolumeCoverImageVariantsByImageIDsRow) ownerimages.Variant {
			return ownerimages.Variant{ID: row.ID, ImageID: row.VolumeCoverImageID, VariantType: row.VariantType, Label: row.Label, ContentType: row.ContentType, FileSizeBytes: row.FileSizeBytes, Width: row.Width, Height: row.Height}
		}), err
	},
}

var campaignBannerImages = ownerimages.Owner[Querier]{
	Collection: campaignBannerImagePath,
	CreateImage: func(ctx context.Context, q Querier, image ownerimages.Image) error {
		_, err := q.CreateCampaignBannerImage(ctx, dbmodels.CreateCampaignBannerImageParams{ID: image.ID, TenantID: image.TenantID, CampaignBannerID: image.OwnerID})
		return err
	},
	CreateVariant: func(ctx context.Context, q Querier, v ownerimages.Variant) error {
		_, err := q.CreateCampaignBannerImageVariant(ctx, dbmodels.CreateCampaignBannerImageVariantParams{
			ID: v.ID, TenantID: v.TenantID, CampaignBannerImageID: v.ImageID, VariantType: v.VariantType, Label: v.Label,
			StorageProvider: v.StorageProvider, ObjectKey: v.ObjectKey, ContentType: v.ContentType,
			FileSizeBytes: v.FileSizeBytes, Width: v.Width, Height: v.Height,
			MasterObjectKey: v.Master.ObjectKey, MasterContentType: v.Master.ContentType,
			MasterX: v.Master.X, MasterY: v.Master.Y, MasterWidth: v.Master.Width, MasterHeight: v.Master.Height,
		})
		return err
	},
	ListVariants: func(ctx context.Context, q Querier, tenantID uuid.UUID, imageIDs []uuid.UUID) ([]ownerimages.Variant, error) {
		rows, err := q.ListCampaignBannerImageVariantsByImageIDs(ctx, dbmodels.ListCampaignBannerImageVariantsByImageIDsParams{TenantID: tenantID, ImageIds: imageIDs})
		return mapRows(rows, func(row dbmodels.ListCampaignBannerImageVariantsByImageIDsRow) ownerimages.Variant {
			return ownerimages.Variant{ID: row.ID, ImageID: row.CampaignBannerImageID, VariantType: row.VariantType, Label: row.Label, ContentType: row.ContentType, FileSizeBytes: row.FileSizeBytes, Width: row.Width, Height: row.Height}
		}), err
	},
	DeleteVariantsOfType: func(ctx context.Context, q Querier, tenantID, imageID uuid.UUID, variantType string) error {
		_, err := q.DeleteCampaignBannerImageVariantsByType(ctx, dbmodels.DeleteCampaignBannerImageVariantsByTypeParams{TenantID: tenantID, CampaignBannerImageID: imageID, VariantType: variantType})
		return err
	},
	TouchImage: func(ctx context.Context, q Querier, tenantID, imageID uuid.UUID) error {
		return q.TouchCampaignBannerImage(ctx, dbmodels.TouchCampaignBannerImageParams{TenantID: tenantID, ID: imageID})
	},
}

// tenantBrandingImagesIn holds the tenant's own icon, logo, or sign-in image,
// which belong to no row but the tenant and differ only in the directory they
// are filed in.
func tenantBrandingImagesIn(collection string) ownerimages.Owner[Querier] {
	owner := tenantBrandingImages
	owner.Collection = collection
	return owner
}

var tenantBrandingImages = ownerimages.Owner[Querier]{
	CreateImage: func(ctx context.Context, q Querier, image ownerimages.Image) error {
		_, err := q.CreateTenantImage(ctx, dbmodels.CreateTenantImageParams{ID: image.ID, TenantID: image.TenantID})
		return err
	},
	CreateVariant: func(ctx context.Context, q Querier, v ownerimages.Variant) error {
		_, err := q.CreateTenantImageVariant(ctx, dbmodels.CreateTenantImageVariantParams{
			ID: v.ID, TenantID: v.TenantID, TenantImageID: v.ImageID, VariantType: v.VariantType, Label: v.Label,
			StorageProvider: v.StorageProvider, ObjectKey: v.ObjectKey, ContentType: v.ContentType,
			FileSizeBytes: v.FileSizeBytes, Width: v.Width, Height: v.Height,
		})
		return err
	},
}

func mapRows[Row, Out any](rows []Row, convert func(Row) Out) []Out {
	mapped := make([]Out, 0, len(rows))
	for _, row := range rows {
		mapped = append(mapped, convert(row))
	}
	return mapped
}

// ownerImageRef names the owner row an image is stored for, under the tenant
// the request acts on.
func ownerImageRef(tenant dbmodels.Tenant, ownerID uuid.UUID, ownerPublicID string) ownerimages.Ref {
	return ownerimages.Ref{TenantID: tenant.ID, TenantPublicID: tenant.PublicID, OwnerID: ownerID, OwnerPublicID: ownerPublicID}
}

// storeOwnerImage stores variants as a new image of the owner ref names, on
// the queries of the transaction ctx carries, and answers its id.
func (s *adminServer) storeOwnerImage(ctx context.Context, owner ownerimages.Owner[Querier], ref ownerimages.Ref, variants []imageproc.Variant) (uuid.UUID, error) {
	imageID, err := ownerimages.Store(ctx, s.queriesFor(ctx), s.storage, owner, ref, variants)
	if err != nil {
		return uuid.Nil, s.ownerImageError(ctx, "failed to store "+owner.Collection+" image", err, ref)
	}
	return imageID, nil
}

// storeOptionalOwnerImage is storeOwnerImage for a request whose image is
// optional: no variants means no upload, and answers no image.
func (s *adminServer) storeOptionalOwnerImage(ctx context.Context, owner ownerimages.Owner[Querier], ref ownerimages.Ref, variants []imageproc.Variant) (uuid.NullUUID, error) {
	if len(variants) == 0 {
		return uuid.NullUUID{}, nil
	}
	imageID, err := s.storeOwnerImage(ctx, owner, ref, variants)
	if err != nil {
		return uuid.NullUUID{}, err
	}
	return uuid.NullUUID{UUID: imageID, Valid: true}, nil
}

// replaceOwnerImageType replaces one ratio of the owner's image with variants,
// on the queries of the transaction ctx carries, which holds the owner's row
// lock.
func (s *adminServer) replaceOwnerImageType(ctx context.Context, owner ownerimages.Owner[Querier], ref ownerimages.Ref, imageID uuid.UUID, variantType string, variants []imageproc.Variant) error {
	if err := ownerimages.ReplaceType(ctx, s.queriesFor(ctx), s.storage, owner, ref, imageID, variantType, variants); err != nil {
		return s.ownerImageError(ctx, "failed to replace "+owner.Collection+" image variants of type "+variantType, err, ref, "image_id", imageID.String())
	}
	return nil
}

// ownerImageVariants reads the variants of every image in imageIDs, grouped by
// image, as the messages a response carries.
func (s *adminServer) ownerImageVariants(ctx context.Context, owner ownerimages.Owner[Querier], tenantID uuid.UUID, imageIDs []uuid.UUID) (map[uuid.UUID][]*publiratypesv1.SeriesEyeCatchVariant, error) {
	variants, err := ownerimages.Load(ctx, s.queriesFor(ctx), owner, tenantID, imageIDs)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list "+owner.Collection+" image variants", err, "tenant_id", tenantID.String())
	}
	return protomapper.EyeCatchVariants(protomapper.HostRelative, owner.Collection, variants), nil
}

// ownerImageError answers a failure to write an object the way every upload
// answers its storage, and a failure to write a row as an internal error.
func (s *adminServer) ownerImageError(ctx context.Context, msg string, err error, ref ownerimages.Ref, keyvals ...any) error {
	keyvals = append([]any{"tenant_id", ref.TenantID.String(), "owner_id", ref.OwnerID.String()}, keyvals...)
	if uploadErr, ok := errors.AsType[*ownerimages.UploadError](err); ok {
		return s.storageUploadError(ctx, msg, uploadErr.Unwrap(), keyvals...)
	}
	return s.internalDBError(ctx, msg, err, keyvals...)
}

type normalizedImage struct {
	ContentType string
	Data        []byte
}

// normalizeUploadedImage accepts an uploaded image and reports the content
// type to store it under, or nil when the request carried no image. A refusal
// names the field at fault, and the fields are arguments because each request
// names its own. The formats beyond JPEG, PNG, and WebP are those the image
// processing service reads, taken only where there is one.
func (s *adminServer) normalizeUploadedImage(data []byte, contentType, dataField, contentTypeField string) (*normalizedImage, error) {
	if len(data) == 0 {
		return nil, nil
	}
	if len(data) > maxUploadedImageBytes {
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, fmt.Errorf("%s exceeds 10MB", dataField), dataField)
	}

	normalizedContentType := strings.ToLower(strings.TrimSpace(strings.Split(contentType, ";")[0]))
	if normalizedContentType == "" {
		normalizedContentType = strings.ToLower(strings.TrimSpace(imageproc.DetectContentType(data)))
	}
	if !s.imageProcessor.Takes(normalizedContentType) {
		formats := "image/jpeg, image/png, or image/webp"
		if s.imageProcessor != nil {
			formats = "image/jpeg, image/png, image/webp, image/heic, image/avif, or image/jxl"
		}
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, fmt.Errorf("%s must be %s", contentTypeField, formats), contentTypeField)
	}

	return &normalizedImage{
		ContentType: normalizedContentType,
		Data:        data,
	}, nil
}

// uploadedImageError reports an upload no variants were made of against field,
// the one that caused it, or as internal when the image processing service is
// what failed.
func (s *adminServer) uploadedImageError(ctx context.Context, err error, tenantID uuid.UUID, field string) error {
	if errors.Is(err, imageprocessor.ErrNoRenditions) {
		return s.internalError(ctx, "failed to make the variants of an uploaded image", err, "tenant_id", tenantID.String())
	}
	return rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, field)
}
