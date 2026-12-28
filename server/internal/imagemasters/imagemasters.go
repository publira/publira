// Package imagemasters stores the master of an upload beside its variants and
// says how a variant's row names it.
package imagemasters

import (
	"context"
	"database/sql"
	"strings"

	"github.com/publira/publira/server/internal/imageproc"
	"github.com/publira/publira/server/internal/storage"
)

// ObjectPrefix is the part of the bucket the masters are stored under, in the
// directories their variants have under tenants/. It is outside that prefix
// because the orphan image sweep of the release before this one walks it, and
// would delete every master a day old: it does not read the columns that name
// them.
const ObjectPrefix = "image-masters/"

const variantPrefix = "tenants/"

// Columns are the master_* columns of a row of an <owner>_image_variants
// table: the object the variant was cut from, and the part of it, in its
// pixels, that the variant shows. All are NULL for a variant without a master.
type Columns struct {
	ObjectKey, ContentType sql.NullString
	X, Y, Width, Height    sql.NullInt32
}

// Upload stores the masters variants were cut from, each one once, and answers
// the columns of each variant, in order. objectKey gives the key a variant of
// that label has, which a master takes under [ObjectPrefix].
// The objects have to go to the store the variants go to, because a row names
// one store for both.
func Upload(
	ctx context.Context,
	variants []imageproc.Variant,
	objectKey func(label, extension string) string,
	upload func(context.Context, storage.UploadRequest) (storage.UploadResult, error),
) ([]Columns, error) {
	stored := map[*imageproc.Master]string{}
	columns := make([]Columns, len(variants))
	for i, variant := range variants {
		master := variant.Master
		if master == nil {
			continue
		}
		key, ok := stored[master]
		if !ok {
			uploaded, err := upload(ctx, storage.UploadRequest{
				ObjectKey:   ObjectPrefix + strings.TrimPrefix(objectKey(imageproc.MasterLabel, master.Extension), variantPrefix),
				ContentType: master.ContentType,
				Data:        master.Data,
			})
			if err != nil {
				return nil, err
			}
			key = uploaded.ObjectKey
			stored[master] = key
		}
		part := variant.MasterPart
		columns[i] = Columns{
			ObjectKey:   sql.NullString{String: key, Valid: true},
			ContentType: sql.NullString{String: master.ContentType, Valid: true},
			X:           sql.NullInt32{Int32: int32(part.X), Valid: true},
			Y:           sql.NullInt32{Int32: int32(part.Y), Valid: true},
			Width:       sql.NullInt32{Int32: int32(part.Width), Valid: true},
			Height:      sql.NullInt32{Int32: int32(part.Height), Valid: true},
		}
	}
	return columns, nil
}
