// Package gcs stores objects in a Google Cloud Storage bucket through Cloud
// Storage's own JSON API, signing as a service account: one whose key the
// configuration holds, or the one each process finds for itself through
// Application Default Credentials.
package gcs

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"

	gcstorage "cloud.google.com/go/storage"
	"golang.org/x/sync/errgroup"
	"google.golang.org/api/iterator"
	"google.golang.org/api/option"

	"github.com/publira/publira/server/internal/storage"
)

// Provider is the name an upload records as its storage provider.
const Provider = "gcs"

const (
	defaultUploadTimeout = 15 * time.Second
	// defaultReclaimTimeout bounds one listing page or one delete batch of the
	// orphan sweep, as it does for the S3 backend.
	defaultReclaimTimeout = 30 * time.Second
	// deleteBatchSize is how many keys one bounded round of deletes takes.
	// Cloud Storage has no multi-object delete, so a batch is this many
	// requests, deleteConcurrency of them in flight at a time.
	deleteBatchSize   = 1000
	deleteConcurrency = 16
	// defaultListPageSize is the page a listing asks for when the caller names
	// no limit: the most Cloud Storage answers in one page, as S3 does.
	defaultListPageSize = 1000
)

// listAttributes are the object attributes a listing asks for: all the sweep
// reads, and far less than a full object resource.
var listAttributes = []string{"Name", "Updated", "Size"}

// Config addresses one bucket.
type Config struct {
	Bucket        string
	PublicBaseURL string
	// ServiceAccountKey is the JSON key requests are signed with. Leave it
	// empty to sign with Application Default Credentials.
	ServiceAccountKey string
	// Options are added after the credential, for a test that points the
	// client at an emulator.
	Options []option.ClientOption
}

// Storage is the bucket cfg addresses, as a [storage.Provider],
// [storage.Opener], and [storage.Reclaimer].
type Storage struct {
	bucket         *gcstorage.BucketHandle
	name           string
	publicBaseURL  string
	uploadTimeout  time.Duration
	reclaimTimeout time.Duration
}

func New(ctx context.Context, cfg Config) (*Storage, error) {
	client, err := NewClient(ctx, cfg)
	if err != nil {
		return nil, err
	}
	return &Storage{
		bucket:         client.Bucket(cfg.Bucket),
		name:           cfg.Bucket,
		publicBaseURL:  strings.TrimRight(strings.TrimSpace(cfg.PublicBaseURL), "/"),
		uploadTimeout:  defaultUploadTimeout,
		reclaimTimeout: defaultReclaimTimeout,
	}, nil
}

// ErrNotServiceAccountKey refuses a saved key of any type but a service
// account key.
var ErrNotServiceAccountKey = errors.New("the saved key is not a service account key")

// NewClient builds the Cloud Storage client cfg signs with. A saved key is
// accepted only as a service account key, so a key of another type cannot
// make the client read a file or run a command to find its token. The type is
// read here rather than left to option.WithAuthCredentialsJSON, whose type
// argument the auth library it hands the key to does not check.
func NewClient(ctx context.Context, cfg Config) (*gcstorage.Client, error) {
	options := make([]option.ClientOption, 0, len(cfg.Options)+1)
	if key := strings.TrimSpace(cfg.ServiceAccountKey); key != "" {
		var parsed struct {
			Type string `json:"type"`
		}
		if err := json.Unmarshal([]byte(key), &parsed); err != nil || parsed.Type != string(option.ServiceAccount) {
			return nil, ErrNotServiceAccountKey
		}
		options = append(options, option.WithAuthCredentialsJSON(option.ServiceAccount, []byte(key)))
	}
	options = append(options, cfg.Options...)
	client, err := gcstorage.NewClient(ctx, options...)
	if err != nil {
		return nil, fmt.Errorf("create cloud storage client: %w", err)
	}
	return client, nil
}

func (s *Storage) Upload(ctx context.Context, req storage.UploadRequest) (storage.UploadResult, error) {
	key := strings.TrimLeft(req.ObjectKey, "/")
	if key == "" {
		return storage.UploadResult{}, errors.New("object key is required")
	}
	uploadCtx, cancel := context.WithTimeout(ctx, s.uploadTimeout)
	defer cancel()

	if err := Put(uploadCtx, s.bucket, key, req.ContentType, req.Data); err != nil {
		return storage.UploadResult{}, err
	}
	url := fmt.Sprintf("gs://%s/%s", s.name, key)
	if s.publicBaseURL != "" {
		url = s.publicBaseURL + "/" + key
	}
	return storage.UploadResult{
		Provider:  Provider,
		ObjectKey: key,
		URL:       url,
		SizeBytes: int64(len(req.Data)),
	}, nil
}

// Put writes data under key in one request. A writer whose context ends
// before Close abandons the upload, so the object is either all there or not
// written at all.
func Put(ctx context.Context, bucket *gcstorage.BucketHandle, key, contentType string, data []byte) error {
	w := bucket.Object(key).NewWriter(ctx)
	w.ContentType = contentType
	if _, err := io.Copy(w, bytes.NewReader(data)); err != nil {
		_ = w.Close()
		return fmt.Errorf("put object to cloud storage: %w", err)
	}
	if err := w.Close(); err != nil {
		return fmt.Errorf("put object to cloud storage: %w", err)
	}
	return nil
}

// Open reads the object stored under objectKey. The body is read for as long
// as the caller takes, so no timeout of this package's bounds it: ctx does.
func (s *Storage) Open(ctx context.Context, objectKey string) (io.ReadCloser, error) {
	r, err := s.Read(ctx, objectKey)
	if err != nil {
		return nil, err
	}
	return r, nil
}

// Read is [Storage.Open] with the attributes Cloud Storage answered the read
// with, which the image routes serve the object under.
func (s *Storage) Read(ctx context.Context, objectKey string) (*gcstorage.Reader, error) {
	key := strings.TrimLeft(objectKey, "/")
	if key == "" {
		return nil, errors.New("object key is required")
	}
	r, err := s.bucket.Object(key).NewReader(ctx)
	if errors.Is(err, gcstorage.ErrObjectNotExist) {
		return nil, storage.ErrObjectNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("get object from cloud storage: %w", err)
	}
	return r, nil
}

// List returns one page of the objects stored under req.Prefix. The cursor is
// Cloud Storage's own page token, so a resumed listing never repeats or skips
// a key.
func (s *Storage) List(ctx context.Context, req storage.ListRequest) (storage.ListResult, error) {
	listCtx, cancel := context.WithTimeout(ctx, s.reclaimTimeout)
	defer cancel()

	query := &gcstorage.Query{Prefix: strings.TrimLeft(req.Prefix, "/")}
	if err := query.SetAttrSelection(listAttributes); err != nil {
		return storage.ListResult{}, fmt.Errorf("list objects in cloud storage: %w", err)
	}
	pageSize := int(req.Limit)
	if pageSize <= 0 {
		pageSize = defaultListPageSize
	}
	pager := iterator.NewPager(s.bucket.Objects(listCtx, query), pageSize, req.Cursor)
	var page []*gcstorage.ObjectAttrs
	next, err := pager.NextPage(&page)
	if err != nil {
		return storage.ListResult{}, fmt.Errorf("list objects in cloud storage: %w", err)
	}

	result := storage.ListResult{Objects: make([]storage.Object, 0, len(page)), NextCursor: next}
	for _, object := range page {
		result.Objects = append(result.Objects, storage.Object{
			ObjectKey:    object.Name,
			LastModified: object.Updated,
			SizeBytes:    object.Size,
		})
	}
	return result, nil
}

// Delete removes every object in objectKeys, in batches of deleteBatchSize. A
// key that is already gone is not an error — the caller's whole job is
// removing what nothing points at, and a concurrent run reaching the same key
// first is the expected way that happens.
func (s *Storage) Delete(ctx context.Context, objectKeys []string) error {
	for start := 0; start < len(objectKeys); start += deleteBatchSize {
		end := min(start+deleteBatchSize, len(objectKeys))
		if err := s.deleteBatch(ctx, objectKeys[start:end]); err != nil {
			return err
		}
	}
	return nil
}

func (s *Storage) deleteBatch(ctx context.Context, objectKeys []string) error {
	deleteCtx, cancel := context.WithTimeout(ctx, s.reclaimTimeout)
	defer cancel()

	group, groupCtx := errgroup.WithContext(deleteCtx)
	group.SetLimit(deleteConcurrency)
	for _, key := range objectKeys {
		group.Go(func() error {
			return DeleteObject(groupCtx, s.bucket, key)
		})
	}
	return group.Wait()
}

// DeleteObject removes the object under key, answering nil when there is
// none.
func DeleteObject(ctx context.Context, bucket *gcstorage.BucketHandle, key string) error {
	err := bucket.Object(key).Delete(ctx)
	if err == nil || errors.Is(err, gcstorage.ErrObjectNotExist) {
		return nil
	}
	return fmt.Errorf("delete object %q in cloud storage: %w", key, err)
}
