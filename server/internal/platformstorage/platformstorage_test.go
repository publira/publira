package platformstorage

import (
	"context"
	"database/sql"
	"errors"
	"testing"
	"time"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/storage"
	"github.com/publira/publira/server/internal/storage/gcs"
	s3storage "github.com/publira/publira/server/internal/storage/s3"
	"github.com/publira/publira/server/internal/storagesettings"
	"github.com/publira/publira/server/internal/testutil"
)

type fakeQuerier struct {
	row   dbmodels.PlatformStorageConfig
	found bool
	err   error
	reads int
}

func (q *fakeQuerier) GetPlatformStorageConfig(context.Context) (dbmodels.PlatformStorageConfig, error) {
	q.reads++
	if q.err != nil {
		return dbmodels.PlatformStorageConfig{}, q.err
	}
	if !q.found {
		return dbmodels.PlatformStorageConfig{}, sql.ErrNoRows
	}
	return q.row, nil
}

func (q *fakeQuerier) save(bucket string, revision int64) {
	q.found = true
	q.row = dbmodels.PlatformStorageConfig{
		Singleton: true,
		Backend:   string(storagesettings.BackendS3),
		Bucket:    bucket,
		Region:    sql.NullString{String: "us-east-1", Valid: true},
		Revision:  revision,
		UpdatedAt: time.Date(2026, 9, 21, 0, 0, 0, 0, time.UTC).Add(time.Duration(revision) * time.Second),
	}
}

type fakeSecrets struct{}

func (fakeSecrets) EncryptString(secretcrypto.Binding, string) (string, error) {
	return "", errors.New("a resolver seals nothing")
}

// DecryptString opens a value only for the binding of the column it is
// stored in, as the real manager does.
func (fakeSecrets) DecryptString(b secretcrypto.Binding, value string) (string, error) {
	return "decrypted:" + string(b.Purpose) + ":" + value, nil
}

// recorder is a Build that answers the snapshot it was given, so a test can
// see both what was built and how many times.
type recorder struct {
	builds   []Snapshot
	attempts int
	err      error
}

func (r *recorder) build(ctx context.Context, snapshot Snapshot) (Snapshot, error) {
	r.attempts++
	if err := ctx.Err(); err != nil {
		return Snapshot{}, err
	}
	if r.err != nil {
		return Snapshot{}, r.err
	}
	r.builds = append(r.builds, snapshot)
	return snapshot, nil
}

type clock struct{ now time.Time }

func (c *clock) advance(d time.Duration) { c.now = c.now.Add(d) }

func newTestResolver(q *fakeQuerier, secrets secretcrypto.SecretManager, rec *recorder) (*Resolver[Snapshot], *clock) {
	c := &clock{now: time.Date(2026, 9, 21, 12, 0, 0, 0, time.UTC)}
	r := New(Config{Queries: q, Secrets: secrets, Interval: time.Minute}, rec.build)
	r.now = func() time.Time { return c.now }
	return r, c
}

func TestResolveAnswersNotConfiguredUntilARowIsSaved(t *testing.T) {
	q := &fakeQuerier{}
	rec := &recorder{}
	r, c := newTestResolver(q, nil, rec)

	if _, err := r.Resolve(context.Background()); !errors.Is(err, storage.ErrNotConfigured) {
		t.Fatalf("Resolve error = %v, want %v", err, storage.ErrNotConfigured)
	}

	q.save("publira-first", 1)
	if _, err := r.Resolve(context.Background()); !errors.Is(err, storage.ErrNotConfigured) {
		t.Fatalf("Resolve within the interval error = %v, want the cached %v", err, storage.ErrNotConfigured)
	}

	c.advance(time.Minute)
	got, err := r.Resolve(context.Background())
	if err != nil {
		t.Fatalf("Resolve after the interval: %v", err)
	}
	if got.Bucket != "publira-first" || got.Value.Settings.Bucket != "publira-first" {
		t.Fatalf("Resolve = %q (built for %q), want publira-first", got.Bucket, got.Value.Settings.Bucket)
	}
}

func TestResolveRebuildsOnlyWhenTheSavedRowChanges(t *testing.T) {
	q := &fakeQuerier{}
	q.save("publira-first", 1)
	rec := &recorder{}
	r, c := newTestResolver(q, nil, rec)

	var first Resolved[Snapshot]
	for range 3 {
		var err error
		if first, err = r.Resolve(context.Background()); err != nil {
			t.Fatalf("Resolve: %v", err)
		}
	}
	if q.reads != 1 {
		t.Fatalf("reads within the interval = %d, want 1", q.reads)
	}

	c.advance(time.Minute)
	if _, err := r.Resolve(context.Background()); err != nil {
		t.Fatalf("Resolve: %v", err)
	}
	if q.reads != 2 || len(rec.builds) != 1 {
		t.Fatalf("reads = %d, builds = %d, want the row reread and the client kept", q.reads, len(rec.builds))
	}

	q.save("publira-second", 2)
	c.advance(time.Minute)
	second, err := r.Resolve(context.Background())
	if err != nil {
		t.Fatalf("Resolve: %v", err)
	}
	if second.Bucket != "publira-second" || len(rec.builds) != 2 {
		t.Fatalf("bucket = %q, builds = %d, want a rebuild for publira-second", second.Bucket, len(rec.builds))
	}
	if second.Version == first.Version {
		t.Fatalf("Version = %q after a save, want it to differ from %q", second.Version, first.Version)
	}
}

func TestResolveServesTheLastBuildWhenARereadFails(t *testing.T) {
	q := &fakeQuerier{}
	q.save("publira-first", 1)
	rec := &recorder{}
	r, c := newTestResolver(q, nil, rec)

	if _, err := r.Resolve(context.Background()); err != nil {
		t.Fatalf("Resolve: %v", err)
	}

	q.err = errors.New("connection refused")
	c.advance(time.Minute)
	got, err := r.Resolve(context.Background())
	if err != nil || got.Bucket != "publira-first" {
		t.Fatalf("Resolve = %q, %v, want the last build of publira-first", got.Bucket, err)
	}
	// The failure waits out an interval too, so an outage is one query per
	// interval rather than one per upload.
	if _, err := r.Resolve(context.Background()); err != nil || q.reads != 2 {
		t.Fatalf("reads = %d, err = %v, want no second reread within the interval", q.reads, err)
	}
}

func TestResolveFailsWhenTheFirstReadFails(t *testing.T) {
	readErr := errors.New("connection refused")
	r, _ := newTestResolver(&fakeQuerier{err: readErr}, nil, &recorder{})

	if _, err := r.Resolve(context.Background()); !errors.Is(err, readErr) {
		t.Fatalf("Resolve error = %v, want %v", err, readErr)
	}
}

// A saved row that cannot be built from replaces nothing: answering with the
// configuration it replaced would leave an operator believing the change took.
func TestResolveDoesNotKeepTheOldBuildWhenTheNewRowFails(t *testing.T) {
	q := &fakeQuerier{}
	q.save("publira-first", 1)
	rec := &recorder{}
	r, c := newTestResolver(q, nil, rec)

	if _, err := r.Resolve(context.Background()); err != nil {
		t.Fatalf("Resolve: %v", err)
	}

	q.save("publira-second", 2)
	q.row.AccessKeyID = sql.NullString{String: "AKIAEXAMPLE", Valid: true}
	q.row.SecretAccessKeyEncrypted = sql.NullString{String: "ciphertext", Valid: true}
	c.advance(time.Minute)
	if _, err := r.Resolve(context.Background()); !errors.Is(err, ErrSecretManagerUnavailable) {
		t.Fatalf("Resolve error = %v, want %v", err, ErrSecretManagerUnavailable)
	}
	if _, err := r.Resolve(context.Background()); !errors.Is(err, ErrSecretManagerUnavailable) {
		t.Fatalf("second Resolve error = %v, want %v again", err, ErrSecretManagerUnavailable)
	}
}

func TestResolveHandsTheDecryptedCredentialToBuild(t *testing.T) {
	q := &fakeQuerier{}
	q.save("publira-first", 1)
	q.row.AccessKeyID = sql.NullString{String: "AKIAEXAMPLE", Valid: true}
	q.row.SecretAccessKeyEncrypted = sql.NullString{String: "ciphertext", Valid: true}
	rec := &recorder{}
	r, _ := newTestResolver(q, fakeSecrets{}, rec)

	resolved, err := r.Resolve(context.Background())
	if err != nil {
		t.Fatalf("Resolve: %v", err)
	}
	got := resolved.Value
	want := "decrypted:" + string(secretcrypto.PurposePlatformStorageSecretKey) + ":ciphertext"
	if got.Credentials.AccessKeyID != "AKIAEXAMPLE" || got.Credentials.SecretAccessKey != want {
		t.Fatalf("built with %q / %q, want the decrypted credential", got.Credentials.AccessKeyID, got.Credentials.SecretAccessKey)
	}
	if cfg := got.S3Config(); cfg.AccessKeyID != "AKIAEXAMPLE" || cfg.SecretAccessKey != want || cfg.Bucket != "publira-first" {
		t.Fatalf("S3Config = %+v, want the snapshot's bucket and credential", cfg)
	}
}

func TestResolveHandsTheDecryptedServiceAccountKeyToBuild(t *testing.T) {
	q := &fakeQuerier{found: true, row: dbmodels.PlatformStorageConfig{
		Singleton:                  true,
		Backend:                    string(storagesettings.BackendGCS),
		Bucket:                     "publira_objects",
		PublicBaseUrl:              sql.NullString{String: "https://cdn.example.com", Valid: true},
		ServiceAccountKeyEncrypted: sql.NullString{String: "sealed-key", Valid: true},
		Revision:                   1,
	}}
	rec := &recorder{}
	r, _ := newTestResolver(q, fakeSecrets{}, rec)

	resolved, err := r.Resolve(context.Background())
	if err != nil {
		t.Fatalf("Resolve: %v", err)
	}
	want := "decrypted:" + string(secretcrypto.PurposePlatformStorageServiceAccountKey) + ":sealed-key"
	cfg := resolved.Value.GCSConfig()
	if cfg.ServiceAccountKey != want || cfg.Bucket != "publira_objects" || cfg.PublicBaseURL != "https://cdn.example.com" {
		t.Fatalf("GCSConfig = %+v, want the bucket, base URL, and key decrypted for its own column", cfg)
	}

	// A process without the encryption keys refuses the row, as it refuses a
	// saved access key.
	r, _ = newTestResolver(q, nil, rec)
	if _, err := r.Resolve(context.Background()); !errors.Is(err, ErrSecretManagerUnavailable) {
		t.Fatalf("Resolve without keys error = %v, want %v", err, ErrSecretManagerUnavailable)
	}
}

func TestNewStorageBuildsTheBackendTheSnapshotNames(t *testing.T) {
	ctx := context.Background()
	key := testutil.ServiceAccountJSON(t, "publira-test", "storage@publira-test.iam.gserviceaccount.com")

	built, err := NewStorage(ctx, Snapshot{
		Settings:    storagesettings.Settings{Backend: storagesettings.BackendGCS, Bucket: "publira_objects"},
		Credentials: storagesettings.Credentials{ServiceAccountKey: key},
	})
	if err != nil {
		t.Fatalf("NewStorage(gcs): %v", err)
	}
	if _, ok := built.(*gcs.Storage); !ok {
		t.Fatalf("NewStorage(gcs) = %T, want *gcs.Storage", built)
	}

	built, err = NewStorage(ctx, Snapshot{
		Settings:    storagesettings.Settings{Backend: storagesettings.BackendS3, Bucket: "publira-objects", Region: "us-east-1"},
		Credentials: storagesettings.Credentials{AccessKeyID: "AKIAEXAMPLE", SecretAccessKey: "secret"},
	})
	if err != nil {
		t.Fatalf("NewStorage(s3): %v", err)
	}
	if _, ok := built.(*s3storage.Storage); !ok {
		t.Fatalf("NewStorage(s3) = %T, want *s3.Storage", built)
	}
}

type namedTester string

func (n namedTester) TestConnection(context.Context, storagesettings.Settings, storagesettings.Credentials) ([]storagesettings.Check, error) {
	return []storagesettings.Check{{Reason: string(n)}}, nil
}

func TestConnectionTesterTestsWithTheBackendTheSettingsName(t *testing.T) {
	tester := ConnectionTester{S3: namedTester("s3"), GCS: namedTester("gcs")}
	for backend, want := range map[storagesettings.Backend]string{
		"":                         "s3",
		storagesettings.BackendS3:  "s3",
		storagesettings.BackendGCS: "gcs",
	} {
		checks, err := tester.TestConnection(context.Background(), storagesettings.Settings{Backend: backend}, storagesettings.Credentials{})
		if err != nil {
			t.Fatalf("TestConnection(%q): %v", backend, err)
		}
		if checks[0].Reason != want {
			t.Fatalf("TestConnection(%q) ran the %s tester, want %s", backend, checks[0].Reason, want)
		}
	}
}

func TestResolveRetriesAFailedBuildOnceTheIntervalPasses(t *testing.T) {
	q := &fakeQuerier{}
	q.save("publira-first", 1)
	buildErr := errors.New("no region")
	rec := &recorder{err: buildErr}
	r, c := newTestResolver(q, nil, rec)

	for range 3 {
		if _, err := r.Resolve(context.Background()); !errors.Is(err, buildErr) {
			t.Fatalf("Resolve error = %v, want %v", err, buildErr)
		}
	}
	if q.reads != 1 || rec.attempts != 1 {
		t.Fatalf("reads = %d, build attempts = %d within the interval, want 1 of each", q.reads, rec.attempts)
	}

	rec.err = nil
	c.advance(time.Minute)
	if got, err := r.Resolve(context.Background()); err != nil || got.Bucket != "publira-first" {
		t.Fatalf("Resolve = %q, %v, want the build retried", got.Bucket, err)
	}
	if _, err := r.Resolve(context.Background()); err != nil || q.reads != 2 {
		t.Fatalf("reads = %d, err = %v, want the retried build held", q.reads, err)
	}
}

func TestResolveForgetsAFailedBuildWhenTheRowIsDeleted(t *testing.T) {
	q := &fakeQuerier{}
	q.save("publira-first", 1)
	rec := &recorder{err: errors.New("no region")}
	r, c := newTestResolver(q, nil, rec)

	if _, err := r.Resolve(context.Background()); !errors.Is(err, rec.err) {
		t.Fatalf("Resolve error = %v, want %v", err, rec.err)
	}
	q.found = false
	c.advance(time.Minute)
	if _, err := r.Resolve(context.Background()); !errors.Is(err, storage.ErrNotConfigured) {
		t.Fatalf("Resolve error = %v, want %v", err, storage.ErrNotConfigured)
	}
}

func TestResolveKeepsAFailedBuildWhenARereadFails(t *testing.T) {
	q := &fakeQuerier{}
	q.save("publira-first", 1)
	rec := &recorder{err: errors.New("no region")}
	r, c := newTestResolver(q, nil, rec)

	if _, err := r.Resolve(context.Background()); !errors.Is(err, rec.err) {
		t.Fatalf("Resolve error = %v, want %v", err, rec.err)
	}
	q.err = errors.New("connection refused")
	c.advance(time.Minute)
	for range 2 {
		if _, err := r.Resolve(context.Background()); !errors.Is(err, rec.err) {
			t.Fatalf("Resolve error = %v, want the last answer, %v", err, rec.err)
		}
	}
	if q.reads != 2 {
		t.Fatalf("reads = %d, want one reread within the interval", q.reads)
	}
}

// One request abandoned during a build must not fail every other request for
// an interval.
func TestResolveDoesNotHoldABuildItsCallerCutOff(t *testing.T) {
	q := &fakeQuerier{}
	q.save("publira-first", 1)
	r, _ := newTestResolver(q, nil, &recorder{})

	canceled, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := r.Resolve(canceled); !errors.Is(err, context.Canceled) {
		t.Fatalf("Resolve error = %v, want %v", err, context.Canceled)
	}
	if got, err := r.Resolve(context.Background()); err != nil || got.Bucket != "publira-first" {
		t.Fatalf("Resolve = %q, %v, want the row built for the next caller", got.Bucket, err)
	}
}

func TestProviderAndReclaimersAnswerNotConfigured(t *testing.T) {
	resolver := New(Config{Queries: &fakeQuerier{}}, NewStorage)

	if _, err := (Provider{Resolver: resolver}).Upload(context.Background(), storage.UploadRequest{ObjectKey: "k"}); !errors.Is(err, storage.ErrNotConfigured) {
		t.Fatalf("Upload error = %v, want %v", err, storage.ErrNotConfigured)
	}
	if _, err := (Provider{Resolver: resolver}).Pin(context.Background()); !errors.Is(err, storage.ErrNotConfigured) {
		t.Fatalf("Pin error = %v, want %v", err, storage.ErrNotConfigured)
	}
	if _, _, err := (Reclaimers{Resolver: resolver}).Reclaimer(context.Background()); !errors.Is(err, storage.ErrNotConfigured) {
		t.Fatalf("Reclaimer error = %v, want %v", err, storage.ErrNotConfigured)
	}
}
