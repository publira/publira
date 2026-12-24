// Package platformstorage resolves the object store every process uses from
// the platform's saved storage configuration. The row is reread once
// [RefreshInterval] has passed, and the client built from it is rebuilt only
// when the row has changed.
//
// It also saves that configuration and tests the store it addresses. The
// platform API's PlatformStorageSettingsService and publiractl storage are
// adapters over [Save] and [Tester]. A refusal of what the caller asked for is
// a [*fielderr.Invalid] naming the field at fault, [ErrConflict], or
// [ErrNotSaved]; any other error is the database's or the store's.
package platformstorage

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"strings"
	"sync"
	"time"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/storage"
	"github.com/publira/publira/server/internal/storage/gcs"
	s3storage "github.com/publira/publira/server/internal/storage/s3"
	"github.com/publira/publira/server/internal/storagesettings"
)

// RefreshInterval is how long a Resolver keeps answering from one read of the
// row, and so how long a change saved in the Platform Console takes to reach
// every process.
const RefreshInterval = 30 * time.Second

// ErrSecretManagerUnavailable is what a configuration with a saved access key
// or service account key resolves to in a process started without the
// encryption keys that decrypt it.
var ErrSecretManagerUnavailable = errors.New("platform storage names a saved key, but this process has no secret encryption keys to decrypt it")

// Querier reads the saved configuration.
type Querier interface {
	GetPlatformStorageConfig(ctx context.Context) (dbmodels.PlatformStorageConfig, error)
}

// SecretManager decrypts the stored secret access key or service account key.
type SecretManager interface {
	DecryptString(b secretcrypto.Binding, value string) (string, error)
}

// Snapshot is one saved configuration with its secret decrypted.
type Snapshot struct {
	Settings    storagesettings.Settings
	Credentials storagesettings.Credentials
	Revision    int64
}

// S3Config is the client configuration an S3 snapshot addresses.
func (s Snapshot) S3Config() s3storage.Config {
	return s3storage.Config{
		Bucket:          s.Settings.Bucket,
		Region:          s.Settings.Region,
		Endpoint:        s.Settings.Endpoint,
		PublicBaseURL:   s.Settings.PublicBaseURL,
		AccessKeyID:     s.Credentials.AccessKeyID,
		SecretAccessKey: s.Credentials.SecretAccessKey,
		ForcePathStyle:  s.Settings.ForcePathStyle,
	}
}

// GCSConfig is the client configuration a Cloud Storage snapshot addresses.
func (s Snapshot) GCSConfig() gcs.Config {
	return gcs.Config{
		Bucket:            s.Settings.Bucket,
		PublicBaseURL:     s.Settings.PublicBaseURL,
		ServiceAccountKey: s.Credentials.ServiceAccountKey,
	}
}

// Build turns a snapshot into whatever the process stores or reads with.
type Build[T any] func(ctx context.Context, snapshot Snapshot) (T, error)

// Config is what a Resolver reads with.
type Config struct {
	Queries Querier
	// Secrets decrypts a saved access key or service account key. Nil is a
	// process started without encryption keys, which can still use a
	// configuration that saves none.
	Secrets SecretManager
	// Interval overrides RefreshInterval. Zero keeps the default; a negative
	// value rereads the row on every call.
	Interval time.Duration
	Logger   *slog.Logger
}

// Resolved is the value built from one saved configuration.
type Resolved[T any] struct {
	Value  T
	Bucket string
	// Version names the saved row the value was built from, and changes with
	// every save.
	Version string
}

// Resolver answers the value built from the current configuration.
type Resolver[T any] struct {
	queries  Querier
	secrets  SecretManager
	build    Build[T]
	interval time.Duration
	now      func() time.Time
	logger   *slog.Logger

	mu sync.Mutex
	// read says the row has been read at least once, successfully.
	read bool
	// configured is false while the last read found no row, or one that could
	// not be built from.
	configured bool
	// buildErr is why the last row read could not be built from.
	buildErr   error
	key        version
	value      T
	bucket     string
	nextReadAt time.Time
}

// version identifies one saved row. The revision moves with every write, and
// the update time covers a row deleted and saved again from revision one.
type version struct {
	revision  int64
	updatedAt time.Time
}

func (v version) same(other version) bool {
	return v.revision == other.revision && v.updatedAt.Equal(other.updatedAt)
}

func (v version) String() string {
	return fmt.Sprintf("%d.%d", v.revision, v.updatedAt.UnixNano())
}

func New[T any](cfg Config, build Build[T]) *Resolver[T] {
	interval := cfg.Interval
	switch {
	case interval == 0:
		interval = RefreshInterval
	case interval < 0:
		interval = 0
	}
	logger := cfg.Logger
	if logger == nil {
		logger = slog.Default()
	}
	return &Resolver[T]{
		queries:  cfg.Queries,
		secrets:  cfg.Secrets,
		build:    build,
		interval: interval,
		now:      time.Now,
		logger:   logger,
	}
}

// Resolve answers the value built from the current configuration, or
// [storage.ErrNotConfigured] while nothing is saved.
// A failed reread keeps the last answer; a saved row that cannot be built
// from is answered as its error, never with the configuration it replaced, and
// is built again only once the interval has passed.
func (r *Resolver[T]) Resolve(ctx context.Context) (Resolved[T], error) {
	r.mu.Lock()
	defer r.mu.Unlock()

	now := r.now()
	if !r.read || !now.Before(r.nextReadAt) {
		row, found, err := r.readRow(ctx)
		switch {
		case err != nil && !r.read:
			return Resolved[T]{}, err
		case err != nil:
			r.logger.WarnContext(ctx, "serving the last platform storage configuration read", "error", err)
		case !found:
			r.clear(true, nil)
		default:
			if buildErr := r.rebuild(ctx, row); buildErr != nil {
				// A build cut off by its caller says nothing about the row, so
				// it is not held against the callers that follow.
				if ctx.Err() != nil {
					r.clear(false, nil)
					return Resolved[T]{}, buildErr
				}
				r.clear(true, buildErr)
			}
		}
		r.nextReadAt = now.Add(r.interval)
	}
	if r.buildErr != nil {
		return Resolved[T]{}, r.buildErr
	}
	if !r.configured {
		return Resolved[T]{}, storage.ErrNotConfigured
	}
	return Resolved[T]{Value: r.value, Bucket: r.bucket, Version: r.key.String()}, nil
}

// clear drops the value held. read says whether the row was read, and buildErr
// why nothing could be built from it.
func (r *Resolver[T]) clear(read bool, buildErr error) {
	var zero T
	r.read, r.buildErr = read, buildErr
	r.configured, r.key, r.value, r.bucket = false, version{}, zero, ""
}

func (r *Resolver[T]) readRow(ctx context.Context) (dbmodels.PlatformStorageConfig, bool, error) {
	if r.queries == nil {
		return dbmodels.PlatformStorageConfig{}, false, errors.New("platformstorage: queries is nil")
	}
	row, err := r.queries.GetPlatformStorageConfig(ctx)
	if errors.Is(err, sql.ErrNoRows) {
		return dbmodels.PlatformStorageConfig{}, false, nil
	}
	if err != nil {
		return dbmodels.PlatformStorageConfig{}, false, fmt.Errorf("read platform storage configuration: %w", err)
	}
	return row, true, nil
}

// rebuild builds from row unless the value held was built from the same row.
func (r *Resolver[T]) rebuild(ctx context.Context, row dbmodels.PlatformStorageConfig) error {
	key := version{revision: row.Revision, updatedAt: row.UpdatedAt}
	if r.read && r.configured && r.key.same(key) {
		return nil
	}
	snapshot, err := r.snapshot(row)
	if err != nil {
		return err
	}
	value, err := r.build(ctx, snapshot)
	if err != nil {
		return fmt.Errorf("build object storage client: %w", err)
	}
	r.read, r.buildErr = true, nil
	r.configured, r.key, r.value, r.bucket = true, key, value, snapshot.Settings.Bucket
	r.logger.InfoContext(ctx, "platform storage configuration loaded",
		"backend", snapshot.Settings.Backend,
		"bucket", snapshot.Settings.Bucket,
		"revision", snapshot.Revision,
		"ambient_credentials", snapshot.Credentials.Ambient(),
	)
	return nil
}

func (r *Resolver[T]) snapshot(row dbmodels.PlatformStorageConfig) (Snapshot, error) {
	stored := storagesettings.FromConfig(row)
	snapshot := Snapshot{Settings: stored.Settings, Revision: stored.Revision}
	if !stored.HasSecretAccessKey && !stored.HasServiceAccountKey {
		return snapshot, nil
	}
	if r.secrets == nil {
		return Snapshot{}, ErrSecretManagerUnavailable
	}
	if stored.HasServiceAccountKey {
		key, err := r.secrets.DecryptString(storagesettings.ServiceAccountKeyBinding, strings.TrimSpace(row.ServiceAccountKeyEncrypted.String))
		if err != nil {
			return Snapshot{}, fmt.Errorf("decrypt platform storage service account key: %w", err)
		}
		snapshot.Credentials = storagesettings.Credentials{ServiceAccountKey: key}
		return snapshot, nil
	}
	secret, err := r.secrets.DecryptString(storagesettings.SecretBinding, strings.TrimSpace(row.SecretAccessKeyEncrypted.String))
	if err != nil {
		return Snapshot{}, fmt.Errorf("decrypt platform storage secret access key: %w", err)
	}
	snapshot.Credentials = storagesettings.Credentials{AccessKeyID: stored.AccessKeyID, SecretAccessKey: secret}
	return snapshot, nil
}

// Store is the bucket a saved configuration addresses, whichever backend
// reaches it.
type Store interface {
	storage.Provider
	storage.Opener
	storage.Reclaimer
}

// NewStorage is the Build that makes the uploader and reclaimer for the
// backend the snapshot names.
func NewStorage(ctx context.Context, snapshot Snapshot) (Store, error) {
	if snapshot.Settings.Backend == storagesettings.BackendGCS {
		return gcs.New(ctx, snapshot.GCSConfig())
	}
	return s3storage.New(ctx, snapshot.S3Config())
}

// Provider is a [storage.Provider] that uploads to the bucket resolved for
// each call.
type Provider struct {
	Resolver *Resolver[Store]
}

// Upload implements storage.Provider.
func (p Provider) Upload(ctx context.Context, req storage.UploadRequest) (storage.UploadResult, error) {
	store, err := p.Pin(ctx)
	if err != nil {
		return storage.UploadResult{}, err
	}
	return store.Upload(ctx, req)
}

// Pin implements storage.Pinner.
func (p Provider) Pin(ctx context.Context) (storage.Provider, error) {
	resolved, err := p.Resolver.Resolve(ctx)
	if err != nil {
		return nil, err
	}
	return resolved.Value, nil
}

// Open implements storage.Opener.
func (p Provider) Open(ctx context.Context, objectKey string) (io.ReadCloser, error) {
	resolved, err := p.Resolver.Resolve(ctx)
	if err != nil {
		return nil, err
	}
	return resolved.Value.Open(ctx, objectKey)
}

// Reclaimers is a [storage.ReclaimerSource] over the resolved bucket.
type Reclaimers struct {
	Resolver *Resolver[Store]
}

// Reclaimer implements storage.ReclaimerSource.
func (r Reclaimers) Reclaimer(ctx context.Context) (storage.Reclaimer, string, error) {
	resolved, err := r.Resolver.Resolve(ctx)
	if err != nil {
		return nil, "", err
	}
	return resolved.Value, resolved.Bucket, nil
}

// ConnectionTester tests a configuration with the tester of the backend it
// names, as [storagesettings.Tester].
type ConnectionTester struct {
	S3  storagesettings.Tester
	GCS storagesettings.Tester
}

// NewConnectionTester tests every backend against the store it names.
func NewConnectionTester() ConnectionTester {
	return ConnectionTester{S3: s3storage.NewConnectionTester(), GCS: gcs.NewConnectionTester()}
}

// TestConnection implements storagesettings.Tester.
func (t ConnectionTester) TestConnection(
	ctx context.Context,
	settings storagesettings.Settings,
	credentials storagesettings.Credentials,
) ([]storagesettings.Check, error) {
	if storagesettings.Normalize(settings).Backend == storagesettings.BackendGCS {
		return t.GCS.TestConnection(ctx, settings, credentials)
	}
	return t.S3.TestConnection(ctx, settings, credentials)
}
