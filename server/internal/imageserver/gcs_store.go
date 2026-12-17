package imageserver

import (
	"context"
	"errors"

	"github.com/publira/publira/server/internal/storage"
	"github.com/publira/publira/server/internal/storage/gcs"
)

// GCSStore reads objects from a Cloud Storage bucket.
type GCSStore struct {
	storage *gcs.Storage
}

func NewGCSStore(storage *gcs.Storage) *GCSStore {
	return &GCSStore{storage: storage}
}

func (s *GCSStore) GetObject(ctx context.Context, key string) (ObjectResult, error) {
	r, err := s.storage.Read(ctx, key)
	if errors.Is(err, storage.ErrObjectNotFound) {
		return ObjectResult{}, ErrObjectNotFound
	}
	if err != nil {
		return ObjectResult{}, err
	}
	return ObjectResult{
		Body:          r,
		ContentType:   r.Attrs.ContentType,
		ContentLength: r.Attrs.Size,
	}, nil
}
