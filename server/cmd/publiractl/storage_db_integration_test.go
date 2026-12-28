package main

import (
	"bytes"
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/imageserver"
	"github.com/publira/publira/server/internal/platformstorage"
	"github.com/publira/publira/server/internal/storage"
	s3storage "github.com/publira/publira/server/internal/storage/s3"
	"github.com/publira/publira/server/internal/testutil"
)

// storageCommand runs one storage command against the database
// PUBLIRA_PLATFORM_DB_URL names, and returns its exit code and what it printed.
func storageCommand(t *testing.T, stdin string, args ...string) (code int, stdout, stderr string) {
	t.Helper()
	var out, errOut bytes.Buffer
	code = runGroup(t.Context(), &storageGroup, args, pipedConsole(stdin, &errOut), &out)
	return code, out.String(), errOut.String()
}

func mustStorageCommand(t *testing.T, stdin string, args ...string) string {
	t.Helper()
	code, stdout, stderr := storageCommand(t, stdin, args...)
	if code != 0 {
		t.Fatalf("storage %s: exit code = %d\n%s", strings.Join(args, " "), code, stderr)
	}
	return stdout
}

// storageSetArgs saves bucket on the RustFS store.
func storageSetArgs(s3 *testutil.RustFSEnv, bucket string, extra ...string) []string {
	return append([]string{
		"set",
		"--bucket", bucket,
		"--region", s3.Region,
		"--endpoint", s3.Endpoint,
		"--force-path-style",
	}, extra...)
}

func storedSecretAccessKey(t *testing.T, pg *testutil.PostgresEnv) string {
	t.Helper()
	var encrypted string
	if err := pg.DB.QueryRowContext(context.Background(),
		`SELECT COALESCE(secret_access_key_encrypted, '') FROM platform_storage_config`,
	).Scan(&encrypted); err != nil {
		t.Fatalf("read platform_storage_config: %v", err)
	}
	return encrypted
}

func TestDBStorageSetKeepsTheSecretAndShowNeverPrintsIt(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	setEncryptionKeys(t)
	settings := []string{"set", "--bucket", "publira-objects", "--region", "ap-northeast-1"}

	if got := mustStorageCommand(t, "", "show"); got != "No object store is saved\n" {
		t.Fatalf("show before a save = %q", got)
	}
	if got := mustStorageCommand(t, testSecretValue+"\n", append(settings, "--access-key-id", "AKIAEXAMPLE", "--secret-access-key-stdin")...); got != "Saved the object store publira-objects, revision 1\n" {
		t.Fatalf("set = %q", got)
	}
	saved := storedSecretAccessKey(t, pg)
	// No --secret-access-key-stdin and no terminal to prompt on keeps the
	// saved one.
	mustStorageCommand(t, "", append(settings, "--access-key-id", "AKIAEXAMPLE", "--public-base-url", "https://cdn.example.com")...)
	if got := storedSecretAccessKey(t, pg); got != saved {
		t.Fatal("a set that gave no secret replaced the saved one")
	}

	show := mustStorageCommand(t, "", "show")
	if strings.Contains(show, testSecretValue) || strings.Contains(show, saved) {
		t.Fatalf("show printed the secret access key:\n%s", show)
	}
	for _, want := range []string{
		"Bucket:             publira-objects\n",
		"Public base URL:    https://cdn.example.com\n",
		"Access key ID:      AKIAEXAMPLE\n",
		"Secret access key:  saved\n",
		"Revision:           2\n",
	} {
		if !strings.Contains(show, want) {
			t.Fatalf("show = \n%s\nwant a line %q", show, want)
		}
	}

	// An empty access key signs with each process's own credential, and the
	// saved secret goes with it.
	mustStorageCommand(t, "", append(settings, "--access-key-id", "")...)
	if got := storedSecretAccessKey(t, pg); got != "" {
		t.Fatal(`a set with --access-key-id "" kept the secret access key`)
	}
	if show := mustStorageCommand(t, "", "show"); !strings.Contains(show, "Secret access key:  not saved\n") {
		t.Fatalf("show after the ambient credential = \n%s", show)
	}

	// Saving what is already saved changes nothing, so rerunning a setup
	// script leaves the revision and the audit log as they were.
	if got := mustStorageCommand(t, "", settings...); got != "Saved the object store publira-objects, revision 3\n" {
		t.Fatalf("an unchanged set = %q, want revision 3 again", got)
	}
	if got := platformActions(t, pg); got != "platform_storage_settings_updated,platform_storage_settings_updated,platform_storage_settings_updated" {
		t.Fatalf("audit actions = %s", got)
	}
}

// A refusal names the flag the Connect adapter names as a field, and nothing is
// written.
func TestDBStorageSetNamesTheRefusedFlag(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	setEncryptionKeys(t)

	for _, tc := range []struct {
		name  string
		stdin string
		args  []string
		want  string
	}{
		{name: "no bucket", args: []string{"--region", "us-east-1"}, want: "--bucket: bucket is required"},
		{name: "no region", args: []string{"--bucket", "publira-objects"}, want: "--region: region is required"},
		{
			name: "an endpoint that is no URL",
			args: []string{"--bucket", "publira-objects", "--region", "us-east-1", "--endpoint", "s3.example.com"},
			want: "--endpoint: endpoint must be an http or https URL",
		},
		{
			name: "a public base URL with a query",
			args: []string{"--bucket", "publira-objects", "--region", "us-east-1", "--public-base-url", "https://cdn.example.com/?v=1"},
			want: "--public-base-url: public_base_url must not carry a query or a fragment",
		},
		{
			name: "an access key with no secret",
			args: []string{"--bucket", "publira-objects", "--region", "us-east-1", "--access-key-id", "AKIAEXAMPLE"},
			want: "--secret-access-key-stdin: secret_access_key is required alongside an access key id",
		},
		{
			name:  "a secret with no access key",
			stdin: testSecretValue,
			args:  []string{"--bucket", "publira-objects", "--region", "us-east-1", "--secret-access-key-stdin"},
			want:  "--access-key-id: access_key_id is required alongside a secret access key",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			code, _, stderr := storageCommand(t, tc.stdin, append([]string{"set"}, tc.args...)...)
			if code != 1 || !strings.Contains(stderr, tc.want) {
				t.Fatalf("exit code = %d, stderr = %q; want 1 and %q", code, stderr, tc.want)
			}
		})
	}

	mustStorageCommand(t, testSecretValue, "set", "--bucket", "publira-objects", "--region", "us-east-1", "--access-key-id", "AKIAEXAMPLE", "--secret-access-key-stdin")
	code, _, stderr := storageCommand(t, "", "set", "--bucket", "publira-objects", "--region", "us-east-1", "--access-key-id", "AKIAOTHER")
	if want := "--secret-access-key-stdin: secret_access_key must be replaced when access_key_id changes"; code != 1 || !strings.Contains(stderr, want) {
		t.Fatalf("a new access key with the saved secret: exit code = %d, stderr = %q; want 1 and %q", code, stderr, want)
	}
	if got := platformActions(t, pg); got != "platform_storage_settings_updated" {
		t.Fatalf("audit actions = %s, want only the save that landed", got)
	}
}

// storage test signs with the saved secret, runs the Platform Console's four
// checks, and files each run.
func TestDBStorageTestRunsTheChecksAgainstTheSavedStore(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	setEncryptionKeys(t)
	s3 := testutil.StartRustFS(t)
	s3.CreateNamedBucket(t, "publiractl-storage-test")

	mustStorageCommand(t, s3.SecretKey, storageSetArgs(s3, "publiractl-storage-test", "--access-key-id", s3.AccessKey, "--secret-access-key-stdin")...)
	got := mustStorageCommand(t, "", "test")
	if want := "PutObject     ok\nGetObject     ok\nListObjects   ok\nDeleteObject  ok\n"; got != want {
		t.Fatalf("test = \n%s\nwant\n%s", got, want)
	}

	// A bucket the store does not have refuses the write, and nothing after it
	// has an object to work on.
	mustStorageCommand(t, "", storageSetArgs(s3, "publiractl-missing", "--access-key-id", s3.AccessKey)...)
	code, stdout, stderr := storageCommand(t, "", "test")
	if want := "PutObject     failed: STORAGE_TEST_BUCKET_NOT_FOUND\nGetObject     skipped\nListObjects   skipped\nDeleteObject  skipped\n"; code != 1 || stdout != want {
		t.Fatalf("test of a missing bucket: exit code = %d, stdout = \n%s\nwant 1 and\n%s", code, stdout, want)
	}
	if !strings.Contains(stderr, "the object store refused the connection test (STORAGE_TEST_BUCKET_NOT_FOUND)") {
		t.Fatalf("stderr = %q", stderr)
	}

	var outcomes string
	if err := pg.DB.QueryRowContext(context.Background(), `
		SELECT string_agg(outcome || ':' || COALESCE(reason, ''), ',' ORDER BY id)
		FROM platform_audit_logs WHERE action = 'platform_storage_connection_tested'
	`).Scan(&outcomes); err != nil {
		t.Fatalf("read the test entries: %v", err)
	}
	if outcomes != "success:,failure:STORAGE_TEST_BUCKET_NOT_FOUND" {
		t.Fatalf("test entries = %s", outcomes)
	}
}

func TestDBStorageTestWithNothingSaved(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)

	code, _, stderr := storageCommand(t, "", "test")
	if code != 1 || !strings.Contains(stderr, platformstorage.ErrNotSaved.Error()) {
		t.Fatalf("exit code = %d, stderr = %q; want 1 and %q", code, stderr, platformstorage.ErrNotSaved)
	}
}

// A running server uploads to, and serves its images from, the store storage
// set saves, and follow it to the next one without a restart.
// Both resolve the row as they do in production, only rereading it on every
// call rather than every platformstorage.RefreshInterval.
func TestDBStorageSetReachesRunningServers(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	s3 := testutil.StartRustFS(t)
	for key, value := range s3.DeploymentEnv() {
		t.Setenv(key, value)
	}
	s3.CreateNamedBucket(t, "publiractl-running-a")
	s3.CreateNamedBucket(t, "publiractl-running-b")
	ctx := context.Background()

	uploads := platformstorage.Provider{Resolver: platformstorage.New(platformstorage.Config{
		Queries:  dbmodels.New(pg.OpenPlatformDB(t)),
		Interval: -1,
	}, platformstorage.NewStorage)}
	images := platformstorage.New(platformstorage.Config{
		Queries:  dbmodels.New(pg.OpenAdminDB(t)),
		Interval: -1,
	}, func(ctx context.Context, snapshot platformstorage.Snapshot) (imageserver.ObjectStore, error) {
		client, err := s3storage.NewClient(ctx, snapshot.S3Config())
		if err != nil {
			return nil, err
		}
		return imageserver.NewS3Store(client, snapshot.Settings.Bucket), nil
	})
	roundTrip := func(key, body string) {
		t.Helper()
		if _, err := uploads.Upload(ctx, storage.UploadRequest{ObjectKey: key, ContentType: "text/plain", Data: []byte(body)}); err != nil {
			t.Fatalf("Upload %s: %v", key, err)
		}
		resolved, err := images.Resolve(ctx)
		if err != nil {
			t.Fatalf("resolve the image store: %v", err)
		}
		object, err := resolved.Value.GetObject(ctx, key)
		if err != nil {
			t.Fatalf("GetObject %s: %v", key, err)
		}
		defer object.Body.Close() //nolint:errcheck
		if got, err := io.ReadAll(object.Body); err != nil || string(got) != body {
			t.Fatalf("GetObject %s = %q, %v; want %q", key, got, err, body)
		}
	}

	if _, err := uploads.Upload(ctx, storage.UploadRequest{ObjectKey: "tenants/x/before.txt", Data: []byte("x")}); err == nil {
		t.Fatal("Upload succeeded before any object store was saved")
	}
	mustStorageCommand(t, "", storageSetArgs(s3, "publiractl-running-a")...)
	roundTrip("tenants/x/first.txt", "first")

	mustStorageCommand(t, "", storageSetArgs(s3, "publiractl-running-b")...)
	roundTrip("tenants/x/second.txt", "second")
	resolved, err := images.Resolve(ctx)
	if err != nil {
		t.Fatalf("resolve the image store: %v", err)
	}
	if _, err := resolved.Value.GetObject(ctx, "tenants/x/first.txt"); !errors.Is(err, imageserver.ErrObjectNotFound) {
		t.Fatalf("GetObject of the first bucket's object = %v, want ErrObjectNotFound from the second", err)
	}
}

func TestStorageSetHelpSaysWhenTheSecretIsAskedFor(t *testing.T) {
	var out, errOut bytes.Buffer
	if code := runGroup(t.Context(), &storageGroup, []string{"set", "--help"}, pipedConsole("", &errOut), &out); code != 0 {
		t.Fatalf("exit code = %d", code)
	}
	for _, want := range []string{
		`"" removes it and its secret, so every process signs with its own AWS credential`,
		"The saved secret access key is kept when it is left blank at the prompt",
		"The service account key is never asked for at the prompt",
	} {
		if !strings.Contains(errOut.String(), want) {
			t.Fatalf("help = \n%s\nwant %q", errOut.String(), want)
		}
	}
}

func storedServiceAccountKey(t *testing.T, pg *testutil.PostgresEnv) string {
	t.Helper()
	var encrypted string
	if err := pg.DB.QueryRowContext(context.Background(),
		`SELECT COALESCE(service_account_key_encrypted, '') FROM platform_storage_config`,
	).Scan(&encrypted); err != nil {
		t.Fatalf("read platform_storage_config: %v", err)
	}
	return encrypted
}

func TestDBStorageSetSavesACloudStorageBucketAndShowNeverPrintsItsKey(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	setEncryptionKeys(t)
	key := testutil.ServiceAccountJSON(t, "publira-test", "storage@publira-test.iam.gserviceaccount.com")
	keyFile := filepath.Join(t.TempDir(), "key.json")
	if err := os.WriteFile(keyFile, []byte(key), 0o600); err != nil {
		t.Fatalf("write key: %v", err)
	}
	settings := []string{"set", "--backend", "gcs", "--bucket", "publira_objects"}

	if got := mustStorageCommand(t, "", append(settings, "--service-account-key-file", keyFile)...); got != "Saved the object store publira_objects, revision 1\n" {
		t.Fatalf("set = %q", got)
	}
	if storedServiceAccountKey(t, pg) == "" {
		t.Fatal("set with --service-account-key-file saved no key")
	}
	show := mustStorageCommand(t, "", "show")
	if strings.Contains(show, "PRIVATE KEY") || strings.Contains(show, storedServiceAccountKey(t, pg)) {
		t.Fatalf("show printed the service account key:\n%s", show)
	}
	for _, want := range []string{
		"Backend:              gcs\n",
		"Bucket:               publira_objects\n",
		"Service account key:  saved\n",
	} {
		if !strings.Contains(show, want) {
			t.Fatalf("show = \n%s\nwant a line %q", show, want)
		}
	}
	if strings.Contains(show, "Region:") || strings.Contains(show, "Access key ID:") {
		t.Fatalf("show = \n%s\nwant none of the S3 values", show)
	}

	// Leaving the key out keeps the saved one, and --no-service-account-key
	// signs with each process's own Google credential.
	saved := storedServiceAccountKey(t, pg)
	mustStorageCommand(t, "", "set", "--public-base-url", "https://cdn.example.com")
	if storedServiceAccountKey(t, pg) != saved {
		t.Fatal("a set without a key replaced the saved one")
	}
	mustStorageCommand(t, "", "set", "--no-service-account-key")
	if storedServiceAccountKey(t, pg) != "" {
		t.Fatal("a set with --no-service-account-key kept the saved one")
	}
	if show := mustStorageCommand(t, "", "show"); !strings.Contains(show, "Service account key:  none, each process's Application Default Credentials\n") {
		t.Fatalf("show after Application Default Credentials = \n%s", show)
	}
}

func TestDBStorageSetRefusesTheOtherBackendsFlags(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	setEncryptionKeys(t)
	notAKey := filepath.Join(t.TempDir(), "key.json")
	if err := os.WriteFile(notAKey, []byte(`{"type":"authorized_user"}`), 0o600); err != nil {
		t.Fatalf("write key: %v", err)
	}

	for _, tc := range []struct {
		name  string
		stdin string
		args  []string
		want  string
	}{
		{name: "an unknown backend", args: []string{"--backend", "azure", "--bucket", "publira-objects"}, want: "--backend: backend must be one of s3, gcs"},
		{name: "a region on gcs", args: []string{"--backend", "gcs", "--bucket", "publira-objects", "--region", "us-east1"}, want: "--region: region is not used by this backend"},
		{name: "an access key on gcs", args: []string{"--backend", "gcs", "--bucket", "publira-objects", "--access-key-id", "AKIAEXAMPLE"}, want: "--access-key-id: access_key_id is not used by this backend"},
		{
			name:  "a secret access key on gcs",
			stdin: testSecretValue,
			args:  []string{"--backend", "gcs", "--bucket", "publira-objects", "--secret-access-key-stdin"},
			want:  "--secret-access-key-stdin: secret_access_key is not used by this backend",
		},
		{
			name: "a service account key on s3",
			args: []string{"--bucket", "publira-objects", "--region", "us-east-1", "--service-account-key-file", notAKey},
			want: "--service-account-key-file: service_account_key is not used by this backend",
		},
		{
			name: "a key that is not a service account key",
			args: []string{"--backend", "gcs", "--bucket", "publira-objects", "--service-account-key-file", notAKey},
			want: `--service-account-key-file: service_account_key is not a Google service account key: type is not "service_account"`,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			code, _, stderr := storageCommand(t, tc.stdin, append([]string{"set"}, tc.args...)...)
			if code != 1 || !strings.Contains(stderr, tc.want) {
				t.Fatalf("exit code = %d, stderr = %q; want 1 and %q", code, stderr, tc.want)
			}
		})
	}
	if got := platformActions(t, pg); got != "" {
		t.Fatalf("audit actions = %s, want nothing saved", got)
	}
}

// A set changes only what its flags name, and keeps the access key with its
// secret, which a set that named the access key alone would have to give
// again. An empty flag clears its setting.
func TestDBStorageSetKeepsWhatItsFlagsLeaveOut(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	setEncryptionKeys(t)
	mustStorageCommand(t, testSecretValue, "set",
		"--bucket", "publira-objects",
		"--region", "ap-northeast-1",
		"--endpoint", "https://s3.example.com",
		"--force-path-style",
		"--public-base-url", "https://cdn.example.com",
		"--access-key-id", "AKIAEXAMPLE",
		"--secret-access-key-stdin",
	)
	secret := storedSecretAccessKey(t, pg)

	if got := mustStorageCommand(t, "", "set", "--bucket", "publira-images"); got != "Saved the object store publira-images, revision 2\n" {
		t.Fatalf("set --bucket = %q", got)
	}
	show := mustStorageCommand(t, "", "show")
	for label, want := range map[string]string{
		"Bucket":            "publira-images",
		"Region":            "ap-northeast-1",
		"Endpoint":          "https://s3.example.com",
		"Force path style":  "yes",
		"Public base URL":   "https://cdn.example.com",
		"Access key ID":     "AKIAEXAMPLE",
		"Secret access key": "saved",
	} {
		if got := showValue(show, label); got != want {
			t.Fatalf("%s = %q after set --bucket, want %q kept\n%s", label, got, want, show)
		}
	}
	if storedSecretAccessKey(t, pg) != secret {
		t.Fatal("set --bucket replaced the saved secret access key")
	}

	mustStorageCommand(t, "", "set", "--endpoint", "", "--force-path-style=false", "--public-base-url", "")
	show = mustStorageCommand(t, "", "show")
	for label, want := range map[string]string{
		"Endpoint":          "the region's Amazon S3 endpoint",
		"Force path style":  "no",
		"Public base URL":   "none",
		"Access key ID":     "AKIAEXAMPLE",
		"Secret access key": "saved",
	} {
		if got := showValue(show, label); got != want {
			t.Fatalf("%s = %q after the empty flags, want %q\n%s", label, got, want, show)
		}
	}
}

// Naming another backend keeps none of the saved one's values, which it has
// no use for, so a switch needs only the new backend's flags.
func TestDBStorageSetToAnotherBackendKeepsNoneOfTheSavedOne(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	setEncryptionKeys(t)
	mustStorageCommand(t, testSecretValue, "set", "--bucket", "publira-objects", "--region", "ap-northeast-1", "--access-key-id", "AKIAEXAMPLE", "--secret-access-key-stdin")

	mustStorageCommand(t, "", "set", "--backend", "gcs", "--bucket", "publira_objects")
	show := mustStorageCommand(t, "", "show")
	if got := showValue(show, "Backend"); got != "gcs" {
		t.Fatalf("Backend = %q, want gcs\n%s", got, show)
	}
	if got := storedSecretAccessKey(t, pg); got != "" {
		t.Fatal("the switch to gcs kept the secret access key")
	}

	code, _, stderr := storageCommand(t, "", "set", "--no-service-account-key", "--backend", "s3", "--bucket", "publira-objects", "--region", "ap-northeast-1")
	if code != 1 || !strings.Contains(stderr, "--no-service-account-key: service_account_key is not used by this backend") {
		t.Fatalf("exit code = %d, stderr = %q; want --no-service-account-key refused on s3", code, stderr)
	}
}

// A set refuses to save over settings another session saved after it read
// them, and leaves that session's save as it was.
func TestDBStorageSetRefusesSettingsChangedSinceItReadThem(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	mustStorageCommand(t, "", "set", "--bucket", "publira-objects", "--region", "ap-northeast-1")

	code, stderr := runDuringAConcurrentSave(t, pg, "platform_storage_config", func() (int, string, string) {
		return storageCommand(t, "", "set", "--bucket", "publira-images")
	})
	if code != 1 || !strings.Contains(stderr, platformstorage.ErrConflict.Error()) {
		t.Fatalf("exit code = %d, stderr = %q; want the save refused as a conflict", code, stderr)
	}
	show := mustStorageCommand(t, "", "show")
	if got := showValue(show, "Bucket"); got != "publira-objects" {
		t.Fatalf("Bucket = %q, want the refused save to have written nothing\n%s", got, show)
	}
	if got := showValue(show, "Revision"); got != "2" {
		t.Fatalf("Revision = %q, want the concurrent save's 2\n%s", got, show)
	}
}
