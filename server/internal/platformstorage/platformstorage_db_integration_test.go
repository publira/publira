package platformstorage_test

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"slices"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"

	"github.com/publira/publira/server/internal/auditlog"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/platformstorage"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretupdate"
	"github.com/publira/publira/server/internal/storage"
	"github.com/publira/publira/server/internal/storage/gcs"
	s3storage "github.com/publira/publira/server/internal/storage/s3"
	"github.com/publira/publira/server/internal/storagesettings"
	"github.com/publira/publira/server/internal/testutil"
)

const secondBucket = "publira-test-moved"

// An operator who moves the platform to another bucket moves every process
// with it: the next upload after a reread lands in the bucket now saved, with
// no process environment edited in between. The tenant console's pool reads
// the row, as the image server's does.
func TestDBProviderFollowsTheSavedBucket(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	s3 := testutil.StartRustFS(t)
	s3.CreateBucket(t)
	s3.CreateNamedBucket(t, secondBucket)

	resolver := platformstorage.New(platformstorage.Config{
		Queries:  dbmodels.New(pg.OpenAdminDB(t)),
		Interval: -1,
	}, platformstorage.NewStorage)
	provider := platformstorage.Provider{Resolver: resolver}
	ctx := context.Background()

	if _, err := provider.Upload(ctx, storage.UploadRequest{ObjectKey: "tenants/x/before.txt", Data: []byte("x")}); err == nil {
		t.Fatal("Upload succeeded before any storage was saved")
	}

	s3.SavePlatformStorage(t, pg.DB, s3.Bucket)
	if _, err := provider.Upload(ctx, storage.UploadRequest{ObjectKey: "tenants/x/first.txt", ContentType: "text/plain", Data: []byte("first")}); err != nil {
		t.Fatalf("Upload to the first bucket: %v", err)
	}

	s3.SavePlatformStorage(t, pg.DB, secondBucket)
	if _, err := provider.Upload(ctx, storage.UploadRequest{ObjectKey: "tenants/x/second.txt", ContentType: "text/plain", Data: []byte("second")}); err != nil {
		t.Fatalf("Upload to the second bucket: %v", err)
	}

	// A pinned store stays where it was pinned, so the variants of one image
	// cannot be split across a save.
	pinned, err := storage.Pin(ctx, provider)
	if err != nil {
		t.Fatalf("Pin: %v", err)
	}
	s3.SavePlatformStorage(t, pg.DB, s3.Bucket)
	if _, err := pinned.Upload(ctx, storage.UploadRequest{ObjectKey: "tenants/x/pinned.txt", ContentType: "text/plain", Data: []byte("pinned")}); err != nil {
		t.Fatalf("Upload through the pinned store: %v", err)
	}
	s3.SavePlatformStorage(t, pg.DB, secondBucket)

	assertKeys(t, s3, s3.Bucket, "tenants/x/first.txt")
	assertKeys(t, s3, secondBucket, "tenants/x/pinned.txt", "tenants/x/second.txt")

	// The sweep resolves the same bucket, named for its log.
	reclaimer, bucket, err := platformstorage.Reclaimers{Resolver: platformstorage.New(platformstorage.Config{
		Queries: dbmodels.New(pg.OpenContentStatsDB(t)),
	}, platformstorage.NewStorage)}.Reclaimer(ctx)
	if err != nil {
		t.Fatalf("Reclaimer: %v", err)
	}
	if bucket != secondBucket {
		t.Fatalf("Reclaimer bucket = %q, want %q", bucket, secondBucket)
	}
	page, err := reclaimer.List(ctx, storage.ListRequest{Prefix: "tenants/x/"})
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	if len(page.Objects) != 2 {
		t.Fatalf("List = %+v, want the two objects in %s", page.Objects, secondBucket)
	}
}

func assertKeys(t *testing.T, env *testutil.RustFSEnv, bucket string, want ...string) {
	t.Helper()
	store, err := s3storage.New(context.Background(), s3storage.Config{
		Bucket:         bucket,
		Region:         env.Region,
		Endpoint:       env.Endpoint,
		ForcePathStyle: true,
	})
	if err != nil {
		t.Fatalf("s3.New(%s): %v", bucket, err)
	}
	page, err := store.List(context.Background(), storage.ListRequest{Prefix: "tenants/x/"})
	if err != nil {
		t.Fatalf("List %s: %v", bucket, err)
	}
	got := make([]string, 0, len(page.Objects))
	for _, object := range page.Objects {
		got = append(got, object.ObjectKey)
	}
	if len(got) != len(want) {
		t.Fatalf("%s holds %v, want %v", bucket, got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("%s holds %v, want %v", bucket, got, want)
		}
	}
}

// The Platform Console tests the settings on its form, and publiractl storage
// test the saved ones; given the same settings, the store answers each with
// the same checks, whether it takes the probe or refuses it.
func TestDBTheConsoleAndTheSavedSettingsRunTheSameChecks(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	db := pg.OpenPlatformDB(t)
	s3 := testutil.StartRustFS(t)
	s3.CreateNamedBucket(t, "platformstorage-checks")
	encryptor, err := secretcrypto.NewManager(map[string][]byte{"k1": bytes.Repeat([]byte{1}, 32)}, "k1")
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	q := dbmodels.New(db)
	tester := platformstorage.Tester{Encryptor: encryptor, Store: s3storage.NewConnectionTester(), Recorder: auditlog.New(q, slog.Default())}
	ctx := context.Background()

	for _, tc := range []struct {
		bucket string
		want   []storagesettings.Check
	}{
		{
			bucket: "platformstorage-checks",
			want: []storagesettings.Check{
				{Operation: storagesettings.OperationPutObject},
				{Operation: storagesettings.OperationGetObject},
				{Operation: storagesettings.OperationListObjects},
				{Operation: storagesettings.OperationDeleteObject},
			},
		},
		{
			// The refused write ends the run: the later operations have no
			// object to work on.
			bucket: "platformstorage-missing",
			want: []storagesettings.Check{
				{Operation: storagesettings.OperationPutObject, Reason: rpcerrors.ReasonStorageTestBucketNotFound},
			},
		},
	} {
		settings := storagesettings.Settings{Bucket: tc.bucket, Region: s3.Region, Endpoint: s3.Endpoint, ForcePathStyle: true}
		if _, err := platformstorage.Save(ctx, db, slog.Default(), encryptor, auditlog.SystemPlatformActor, platformstorage.SaveParams{
			Settings:        settings,
			AccessKeyID:     s3.AccessKey,
			SecretMode:      secretupdate.Replace,
			SecretAccessKey: s3.SecretKey,
		}); err != nil {
			t.Fatalf("Save %s: %v", tc.bucket, err)
		}
		console, err := tester.Test(ctx, q, auditlog.SystemPlatformActor, platformstorage.TestParams{
			Settings:    settings,
			AccessKeyID: s3.AccessKey,
			SecretMode:  secretupdate.Unchanged,
		})
		if err != nil {
			t.Fatalf("Test %s: %v", tc.bucket, err)
		}
		saved, err := tester.TestSaved(ctx, q, auditlog.SystemPlatformActor)
		if err != nil {
			t.Fatalf("TestSaved %s: %v", tc.bucket, err)
		}
		if !slices.Equal(console, tc.want) {
			t.Fatalf("%s: the console's checks = %+v, want %+v", tc.bucket, console, tc.want)
		}
		if !slices.Equal(saved, tc.want) {
			t.Fatalf("%s: the saved settings' checks = %+v, want %+v", tc.bucket, saved, tc.want)
		}
	}
}

func TestDBTestSavedWithNothingSaved(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	q := dbmodels.New(pg.OpenPlatformDB(t))
	tester := platformstorage.Tester{Store: s3storage.NewConnectionTester(), Recorder: auditlog.New(q, slog.Default())}

	if _, err := tester.TestSaved(context.Background(), q, auditlog.SystemPlatformActor); !errors.Is(err, platformstorage.ErrNotSaved) {
		t.Fatalf("TestSaved = %v, want ErrNotSaved", err)
	}
}

// With a Cloud Storage bucket saved, uploads go to it and the orphan sweep
// lists and deletes in it, built from the saved row as every process builds
// it.
func TestDBProviderAndReclaimersUseASavedCloudStorageBucket(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	env := testutil.StartFakeGCS(t)
	bucket := env.CreateBucket(t)
	ctx := context.Background()

	if _, err := platformstorage.Save(ctx, pg.OpenPlatformDB(t), slog.Default(), nil, auditlog.SystemPlatformActor, platformstorage.SaveParams{
		Settings: storagesettings.Settings{Backend: storagesettings.BackendGCS, Bucket: bucket},
	}); err != nil {
		t.Fatalf("Save: %v", err)
	}
	// The emulator is reached through options no saved row carries, so the
	// build adds them to the configuration the snapshot names.
	build := func(ctx context.Context, snapshot platformstorage.Snapshot) (platformstorage.Store, error) {
		if snapshot.Settings.Backend != storagesettings.BackendGCS || !snapshot.Credentials.Ambient() {
			t.Fatalf("snapshot = %+v, want a Cloud Storage bucket signed with Application Default Credentials", snapshot.Settings)
		}
		cfg := snapshot.GCSConfig()
		cfg.Options = env.Options()
		return gcs.New(ctx, cfg)
	}

	provider := platformstorage.Provider{Resolver: platformstorage.New(platformstorage.Config{Queries: dbmodels.New(pg.OpenAdminDB(t))}, build)}
	uploaded, err := provider.Upload(ctx, storage.UploadRequest{ObjectKey: "tenants/x/a.txt", ContentType: "text/plain", Data: []byte("a")})
	if err != nil {
		t.Fatalf("Upload: %v", err)
	}
	if uploaded.Provider != "gcs" {
		t.Fatalf("Upload provider = %q, want gcs", uploaded.Provider)
	}

	reclaimer, name, err := platformstorage.Reclaimers{Resolver: platformstorage.New(platformstorage.Config{
		Queries: dbmodels.New(pg.OpenContentStatsDB(t)),
	}, build)}.Reclaimer(ctx)
	if err != nil {
		t.Fatalf("Reclaimer: %v", err)
	}
	if name != bucket {
		t.Fatalf("Reclaimer bucket = %q, want %q", name, bucket)
	}
	page, err := reclaimer.List(ctx, storage.ListRequest{Prefix: "tenants/x/"})
	if err != nil || len(page.Objects) != 1 || page.Objects[0].ObjectKey != "tenants/x/a.txt" {
		t.Fatalf("List = %+v, %v, want the uploaded object", page.Objects, err)
	}
	if err := reclaimer.Delete(ctx, []string{"tenants/x/a.txt"}); err != nil {
		t.Fatalf("Delete: %v", err)
	}
	if _, err := provider.Open(ctx, "tenants/x/a.txt"); !errors.Is(err, storage.ErrObjectNotFound) {
		t.Fatalf("Open after Delete error = %v, want %v", err, storage.ErrObjectNotFound)
	}
}

// A save of one backend drops the other's credential, and a service account
// key is stored sealed for its own column.
func TestDBSaveKeepsOnlyTheCredentialOfTheSavedBackend(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	db := pg.OpenPlatformDB(t)
	ctx := context.Background()
	encryptor, err := secretcrypto.NewManager(map[string][]byte{"k1": bytes.Repeat([]byte{1}, 32)}, "k1")
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	save := func(p platformstorage.SaveParams) dbmodels.PlatformStorageConfig {
		t.Helper()
		saved, err := platformstorage.Save(ctx, db, slog.Default(), encryptor, auditlog.SystemPlatformActor, p)
		if err != nil {
			t.Fatalf("Save(%+v): %v", p.Settings, err)
		}
		return saved
	}
	key := testutil.ServiceAccountJSON(t, "publira-test", "storage@publira-test.iam.gserviceaccount.com")
	gcsSettings := storagesettings.Settings{Backend: storagesettings.BackendGCS, Bucket: "publira_objects"}

	save(platformstorage.SaveParams{
		Settings:        storagesettings.Settings{Bucket: "publira-objects", Region: "us-east-1"},
		AccessKeyID:     "AKIAEXAMPLE",
		SecretMode:      secretupdate.Replace,
		SecretAccessKey: "secret",
	})
	saved := save(platformstorage.SaveParams{
		Settings:              gcsSettings,
		SecretMode:            secretupdate.Unchanged,
		ServiceAccountKeyMode: secretupdate.Replace,
		ServiceAccountKey:     key,
	})
	if saved.Backend != "gcs" || saved.Region.Valid || saved.AccessKeyID.Valid || saved.SecretAccessKeyEncrypted.Valid {
		t.Fatalf("saved = %+v, want a gcs row with no region and no access key", saved)
	}
	if opened, err := encryptor.DecryptString(storagesettings.ServiceAccountKeyBinding, saved.ServiceAccountKeyEncrypted.String); err != nil || opened != key {
		t.Fatalf("the stored key opens to %d bytes, %v; want the key given, sealed for its column", len(opened), err)
	}

	// Saving the same key again, or keeping it, writes nothing.
	if again := save(platformstorage.SaveParams{Settings: gcsSettings, ServiceAccountKeyMode: secretupdate.Replace, ServiceAccountKey: key}); again.Revision != saved.Revision {
		t.Fatalf("a save repeating the key moved the revision to %d", again.Revision)
	}

	saved = save(platformstorage.SaveParams{
		Settings:              storagesettings.Settings{Bucket: "publira-objects", Region: "us-east-1"},
		ServiceAccountKeyMode: secretupdate.Unchanged,
	})
	if saved.Backend != "s3" || saved.ServiceAccountKeyEncrypted.Valid {
		t.Fatalf("saved = %+v, want an s3 row with no service account key", saved)
	}

	// Keeping a key on Cloud Storage when none is saved signs with Application
	// Default Credentials.
	if saved = save(platformstorage.SaveParams{Settings: gcsSettings, ServiceAccountKeyMode: secretupdate.Unchanged}); saved.ServiceAccountKeyEncrypted.Valid {
		t.Fatalf("saved = %+v, want no key", saved)
	}
}

// The release before reads region into a value that cannot hold NULL, and
// saves a whole S3 row over whatever is stored. Against a Cloud Storage row,
// the first fails and the second is refused, so it never sends a Cloud
// Storage bucket's objects to an S3 endpoint, nor leaves S3 values on a row
// that names Cloud Storage.
func TestDBThePreviousReleaseRefusesACloudStorageRow(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	db := pg.OpenPlatformDB(t)
	ctx := context.Background()
	if _, err := platformstorage.Save(ctx, db, slog.Default(), nil, auditlog.SystemPlatformActor, platformstorage.SaveParams{
		Settings: storagesettings.Settings{Backend: storagesettings.BackendGCS, Bucket: "publira_objects"},
	}); err != nil {
		t.Fatalf("Save: %v", err)
	}

	var bucket, region string
	if err := db.QueryRowContext(ctx, `SELECT bucket, region FROM platform_storage_config WHERE singleton = TRUE`).Scan(&bucket, &region); err == nil {
		t.Fatalf("a read of region into a string = %q, want it refused", region)
	}
	_, err := db.ExecContext(ctx, `UPDATE platform_storage_config
		SET bucket = 'publira-objects', region = 'us-east-1', endpoint = NULL, force_path_style = FALSE,
			public_base_url = NULL, access_key_id = NULL, secret_access_key_encrypted = NULL,
			revision = revision + 1, updated_at = NOW()
		WHERE singleton = TRUE`)
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.Code != "23514" || pgErr.ConstraintName != "platform_storage_config_gcs_values_check" {
		t.Fatalf("an S3 save over the row error = %v, want the gcs values check to refuse it", err)
	}
}
