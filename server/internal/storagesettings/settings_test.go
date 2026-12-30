package storagesettings_test

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"strings"
	"testing"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretupdate"
	"github.com/publira/publira/server/internal/storagesettings"
	"github.com/publira/publira/server/internal/testutil"
)

func testEncryptor(t *testing.T) *secretcrypto.Manager {
	t.Helper()
	manager, err := secretcrypto.NewManager(map[string][]byte{"k1": bytes.Repeat([]byte{7}, 32)}, "k1")
	if err != nil {
		t.Fatalf("secretcrypto.NewManager: %v", err)
	}
	return manager
}

func validSettings() storagesettings.Settings {
	return storagesettings.Settings{
		Bucket:         "publira-objects",
		Region:         "ap-northeast-1",
		Endpoint:       "https://s3.example.com",
		ForcePathStyle: true,
		PublicBaseURL:  "https://cdn.example.com/objects",
	}
}

func TestNormalizeTrimsAndDropsTrailingSlashes(t *testing.T) {
	t.Parallel()

	normalized := storagesettings.Normalize(storagesettings.Settings{
		Bucket:        "  publira-objects ",
		Region:        " ap-northeast-1 ",
		Endpoint:      " https://s3.example.com/ ",
		PublicBaseURL: "https://cdn.example.com/objects//",
	})

	want := storagesettings.Settings{
		Backend:       storagesettings.BackendS3,
		Bucket:        "publira-objects",
		Region:        "ap-northeast-1",
		Endpoint:      "https://s3.example.com",
		PublicBaseURL: "https://cdn.example.com/objects",
	}
	if normalized != want {
		t.Fatalf("Normalize() = %+v, want %+v", normalized, want)
	}
}

func TestValidateAcceptsAConfigurationThatAddressesABucket(t *testing.T) {
	t.Parallel()

	if err := storagesettings.Validate(validSettings()); err != nil {
		t.Fatalf("Validate(): %v", err)
	}
	// A bucket on AWS names neither an endpoint nor a base URL.
	minimal := storagesettings.Settings{Bucket: "publira-objects", Region: "ap-northeast-1"}
	if err := storagesettings.Validate(minimal); err != nil {
		t.Fatalf("Validate(minimal): %v", err)
	}
	// An @ in the path is part of an object prefix, not a username.
	atInPath := validSettings()
	atInPath.PublicBaseURL = "https://cdn.example.com/objects@2x"
	if err := storagesettings.Validate(atInPath); err != nil {
		t.Fatalf("Validate(@ in the path): %v", err)
	}
}

func TestValidateRefusesAConfigurationNothingCouldBeStoredIn(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name  string
		apply func(*storagesettings.Settings)
		field string
		want  string
	}{
		{name: "no bucket", apply: func(s *storagesettings.Settings) { s.Bucket = "" }, field: storagesettings.FieldBucket, want: "bucket is required"},
		{name: "bucket too short", apply: func(s *storagesettings.Settings) { s.Bucket = "ab" }, field: storagesettings.FieldBucket, want: "between"},
		{name: "bucket in upper case", apply: func(s *storagesettings.Settings) { s.Bucket = "Publira-Objects" }, field: storagesettings.FieldBucket, want: "lowercase"},
		{name: "bucket with consecutive dots", apply: func(s *storagesettings.Settings) { s.Bucket = "publira..objects" }, field: storagesettings.FieldBucket, want: "consecutive dots"},
		{name: "bucket ending in a hyphen", apply: func(s *storagesettings.Settings) { s.Bucket = "publira-objects-" }, field: storagesettings.FieldBucket, want: "start and end"},
		{name: "bucket as an IP address", apply: func(s *storagesettings.Settings) { s.Bucket = "192.168.0.1" }, field: storagesettings.FieldBucket, want: "IP address"},
		{name: "no region", apply: func(s *storagesettings.Settings) { s.Region = "" }, field: storagesettings.FieldRegion, want: "region is required"},
		{name: "endpoint that does not parse", apply: func(s *storagesettings.Settings) { s.Endpoint = "https://[s3.example.com" }, field: storagesettings.FieldEndpoint, want: "must be a valid URL"},
		{name: "endpoint without a scheme", apply: func(s *storagesettings.Settings) { s.Endpoint = "s3.example.com" }, field: storagesettings.FieldEndpoint, want: "must be an http or https URL"},
		{name: "endpoint with a query", apply: func(s *storagesettings.Settings) { s.Endpoint = "https://s3.example.com?a=1" }, field: storagesettings.FieldEndpoint, want: "must not carry a query or a fragment"},
		{name: "endpoint with a fragment", apply: func(s *storagesettings.Settings) { s.Endpoint = "https://s3.example.com#a" }, field: storagesettings.FieldEndpoint, want: "must not carry a query or a fragment"},
		{name: "public base URL without a host", apply: func(s *storagesettings.Settings) { s.PublicBaseURL = "https:///objects" }, field: storagesettings.FieldPublicBaseURL, want: "must name a host"},
		{name: "endpoint with a username and a password", apply: func(s *storagesettings.Settings) { s.Endpoint = "https://user:pass@s3.example.com" }, field: storagesettings.FieldEndpoint, want: "must not carry a username or a password"},
		{name: "endpoint with a username only", apply: func(s *storagesettings.Settings) { s.Endpoint = "https://user@s3.example.com" }, field: storagesettings.FieldEndpoint, want: "must not carry a username or a password"},
		{name: "endpoint with an empty userinfo", apply: func(s *storagesettings.Settings) { s.Endpoint = "https://@s3.example.com" }, field: storagesettings.FieldEndpoint, want: "must not carry a username or a password"},
		{name: "public base URL with a username and a password", apply: func(s *storagesettings.Settings) { s.PublicBaseURL = "https://user:pass@cdn.example.com/objects" }, field: storagesettings.FieldPublicBaseURL, want: "must not carry a username or a password"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			settings := validSettings()
			tc.apply(&settings)
			err := storagesettings.Validate(settings)
			if err == nil {
				t.Fatalf("Validate(%+v) = nil, want an error", settings)
			}
			if got := fielderr.Field(err); got != tc.field {
				t.Fatalf("Validate() field = %q (%v), want %q", got, err, tc.field)
			}
			if !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("Validate() error = %q, want it to mention %q", err, tc.want)
			}
		})
	}
}

func TestValidateCredentialPairRefusesHalfACredential(t *testing.T) {
	t.Parallel()

	if err := storagesettings.ValidateCredentialPair("", false); err != nil {
		t.Fatalf("ValidateCredentialPair(ambient): %v", err)
	}
	if err := storagesettings.ValidateCredentialPair("AKIAEXAMPLE", true); err != nil {
		t.Fatalf("ValidateCredentialPair(explicit): %v", err)
	}
	if err := storagesettings.ValidateCredentialPair("AKIAEXAMPLE", false); !errors.Is(err, storagesettings.ErrSecretAccessKeyMissing) {
		t.Fatalf("ValidateCredentialPair(id only) = %v, want ErrSecretAccessKeyMissing", err)
	}
	if err := storagesettings.ValidateCredentialPair("", true); !errors.Is(err, storagesettings.ErrAccessKeyIDRequired) {
		t.Fatalf("ValidateCredentialPair(secret only) = %v, want ErrAccessKeyIDRequired", err)
	}
}

func TestCredentialsKeepTheSecretOutOfEveryRendering(t *testing.T) {
	t.Parallel()

	credentials := storagesettings.Credentials{AccessKeyID: "AKIAEXAMPLE", SecretAccessKey: "s3cr3t-value"}
	logs := &bytes.Buffer{}
	slog.New(slog.NewTextHandler(logs, nil)).Info("storage", "credentials", credentials)

	for _, rendered := range []string{
		fmt.Sprintf("%v", credentials),
		fmt.Sprintf("%+v", credentials),
		fmt.Sprintf("%#v", credentials),
		logs.String(),
	} {
		if strings.Contains(rendered, "s3cr3t-value") {
			t.Fatalf("rendering %q carries the secret access key", rendered)
		}
	}
}

func TestCredentialsAreAmbientWhenNeitherHalfIsGiven(t *testing.T) {
	t.Parallel()

	if !(storagesettings.Credentials{}).Ambient() {
		t.Fatal("the zero credential is not ambient")
	}
	if (storagesettings.Credentials{AccessKeyID: "AKIAEXAMPLE"}).Ambient() {
		t.Fatal("a credential naming an access key id is ambient")
	}
}

func TestEncryptUpdatedSecretKeepsReplacesAndClearsTheStoredSecret(t *testing.T) {
	t.Parallel()

	encryptor := testEncryptor(t)
	stored, err := encryptor.EncryptString(storagesettings.SecretBinding, "stored-secret")
	if err != nil {
		t.Fatalf("EncryptString: %v", err)
	}

	unchanged, err := storagesettings.EncryptUpdatedSecret(stored, secretupdate.Unchanged, "", encryptor)
	if err != nil {
		t.Fatalf("EncryptUpdatedSecret(unchanged): %v", err)
	}
	if unchanged != stored {
		t.Fatalf("EncryptUpdatedSecret(unchanged) = %q, want the stored ciphertext", unchanged)
	}

	replaced, err := storagesettings.EncryptUpdatedSecret(stored, secretupdate.Replace, "new-secret", encryptor)
	if err != nil {
		t.Fatalf("EncryptUpdatedSecret(replace): %v", err)
	}
	if !secretcrypto.IsEncryptedEnvelope(replaced) {
		t.Fatalf("EncryptUpdatedSecret(replace) = %q, want an encrypted envelope", replaced)
	}
	plaintext, err := encryptor.DecryptString(storagesettings.SecretBinding, replaced)
	if err != nil {
		t.Fatalf("DecryptString: %v", err)
	}
	if plaintext != "new-secret" {
		t.Fatalf("the replaced secret decrypts to %q, want %q", plaintext, "new-secret")
	}

	cleared, err := storagesettings.EncryptUpdatedSecret(stored, secretupdate.Clear, "", encryptor)
	if err != nil {
		t.Fatalf("EncryptUpdatedSecret(clear): %v", err)
	}
	if cleared != "" {
		t.Fatalf("EncryptUpdatedSecret(clear) = %q, want nothing stored", cleared)
	}
}

func TestEncryptUpdatedSecretRefusesAReplacementWithNoSecret(t *testing.T) {
	t.Parallel()

	_, err := storagesettings.EncryptUpdatedSecret("", secretupdate.Replace, "   ", testEncryptor(t))
	if !errors.Is(err, storagesettings.ErrSecretAccessKeyRequired) {
		t.Fatalf("EncryptUpdatedSecret(replace, blank) = %v, want ErrSecretAccessKeyRequired", err)
	}
	if _, err := storagesettings.EncryptUpdatedSecret("", secretupdate.Replace, "secret", nil); !errors.Is(err, secretcrypto.ErrUnavailable) {
		t.Fatalf("EncryptUpdatedSecret(no manager) = %v, want secretcrypto.ErrUnavailable", err)
	}
}

func TestResolveSecretForTestAnswersTheStoredSecretAndTheAmbientCredential(t *testing.T) {
	t.Parallel()

	encryptor := testEncryptor(t)
	stored, err := encryptor.EncryptString(storagesettings.SecretBinding, "stored-secret")
	if err != nil {
		t.Fatalf("EncryptString: %v", err)
	}

	secret, err := storagesettings.ResolveSecretForTest(stored, secretupdate.Unchanged, "", encryptor)
	if err != nil {
		t.Fatalf("ResolveSecretForTest(unchanged): %v", err)
	}
	if secret != "stored-secret" {
		t.Fatalf("ResolveSecretForTest(unchanged) = %q, want the stored secret", secret)
	}

	// Nothing stored is the ambient credential rather than a missing value:
	// the test then signs the way every process does.
	secret, err = storagesettings.ResolveSecretForTest("", secretupdate.Unchanged, "", encryptor)
	if err != nil {
		t.Fatalf("ResolveSecretForTest(nothing stored): %v", err)
	}
	if secret != "" {
		t.Fatalf("ResolveSecretForTest(nothing stored) = %q, want no secret", secret)
	}

	secret, err = storagesettings.ResolveSecretForTest(stored, secretupdate.Replace, "typed-secret", encryptor)
	if err != nil {
		t.Fatalf("ResolveSecretForTest(replace): %v", err)
	}
	if secret != "typed-secret" {
		t.Fatalf("ResolveSecretForTest(replace) = %q, want the secret the request carried", secret)
	}
}

func TestFromConfigReadsASavedRowWithoutItsSecret(t *testing.T) {
	t.Parallel()

	stored := storagesettings.FromConfig(dbmodels.PlatformStorageConfig{
		Backend:                  "s3",
		Bucket:                   "publira-objects",
		Region:                   sql.NullString{String: "ap-northeast-1", Valid: true},
		Endpoint:                 sql.NullString{String: "https://s3.example.com", Valid: true},
		ForcePathStyle:           true,
		PublicBaseUrl:            sql.NullString{},
		AccessKeyID:              sql.NullString{String: "AKIAEXAMPLE", Valid: true},
		SecretAccessKeyEncrypted: sql.NullString{String: "enc:v1:k1:nonce:ciphertext", Valid: true},
		Revision:                 4,
	})

	want := storagesettings.Stored{
		Settings: storagesettings.Settings{
			Backend:        storagesettings.BackendS3,
			Bucket:         "publira-objects",
			Region:         "ap-northeast-1",
			Endpoint:       "https://s3.example.com",
			ForcePathStyle: true,
		},
		AccessKeyID:        "AKIAEXAMPLE",
		HasSecretAccessKey: true,
		Revision:           4,
	}
	if stored != want {
		t.Fatalf("FromConfig() = %+v, want %+v", stored, want)
	}
}

func TestConfigParamsLeavesAnAbsentValueNull(t *testing.T) {
	t.Parallel()

	params := storagesettings.ConfigParams(storagesettings.Settings{
		Bucket: "publira-objects",
		Region: "ap-northeast-1",
	}, "", "", "")

	if params.Endpoint.Valid || params.PublicBaseUrl.Valid || params.AccessKeyID.Valid || params.SecretAccessKeyEncrypted.Valid ||
		params.ServiceAccountKeyEncrypted.Valid {
		t.Fatalf("ConfigParams() = %+v, want every absent value null", params)
	}
	if params.Backend != "s3" || params.Bucket != "publira-objects" || params.Region.String != "ap-northeast-1" {
		t.Fatalf("ConfigParams() = %+v, want an S3 row with the bucket and region it was given", params)
	}
}

// A Cloud Storage bucket has no region, and the NULL in its place is what
// keeps the release before from reading the row as an S3 configuration.
func TestConfigParamsLeavesTheRegionOfACloudStorageBucketNull(t *testing.T) {
	t.Parallel()

	params := storagesettings.ConfigParams(storagesettings.Settings{
		Backend: storagesettings.BackendGCS,
		Bucket:  "publira-objects",
	}, "", "", "enc:v2:k1:sealed")

	if params.Backend != "gcs" || params.Region.Valid {
		t.Fatalf("ConfigParams() = %+v, want a gcs row with no region", params)
	}
	if params.ServiceAccountKeyEncrypted.String != "enc:v2:k1:sealed" {
		t.Fatalf("ConfigParams() = %+v, want the sealed service account key", params)
	}
}

func TestFromConfigReadsACloudStorageRowWithoutItsKey(t *testing.T) {
	t.Parallel()

	stored := storagesettings.FromConfig(dbmodels.PlatformStorageConfig{
		Backend:                    "gcs",
		Bucket:                     "publira_objects",
		PublicBaseUrl:              sql.NullString{String: "https://cdn.example.com", Valid: true},
		ServiceAccountKeyEncrypted: sql.NullString{String: "enc:v2:k1:sealed", Valid: true},
		Revision:                   2,
	})

	want := storagesettings.Stored{
		Settings: storagesettings.Settings{
			Backend:       storagesettings.BackendGCS,
			Bucket:        "publira_objects",
			PublicBaseURL: "https://cdn.example.com",
		},
		HasServiceAccountKey: true,
		Revision:             2,
	}
	if stored != want {
		t.Fatalf("FromConfig() = %+v, want %+v", stored, want)
	}
}

func TestFailedAnswersTheFirstRefusedCheck(t *testing.T) {
	t.Parallel()

	checks := []storagesettings.Check{
		{Operation: storagesettings.OperationPutObject},
		{Operation: storagesettings.OperationGetObject, Reason: "STORAGE_TEST_PERMISSION"},
		{Operation: storagesettings.OperationDeleteObject, Reason: "STORAGE_TEST_UNKNOWN"},
	}
	failed, ok := storagesettings.Failed(checks)
	if !ok {
		t.Fatal("Failed() found no refused check")
	}
	if failed.Operation != storagesettings.OperationGetObject {
		t.Fatalf("Failed() = %+v, want the get", failed)
	}
	if _, ok := storagesettings.Failed(checks[:1]); ok {
		t.Fatal("Failed() reported a refusal among checks that all succeeded")
	}
}

func TestValidateKeptSecretRefusesTheStoredSecretUnderAnotherAccessKeyID(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name            string
		storedID        string
		accessKeyID     string
		mode            secretupdate.Mode
		hasStoredSecret bool
		wantErr         bool
	}{
		{name: "the same id kept", storedID: "AKIAOLD", accessKeyID: "AKIAOLD", mode: secretupdate.Unchanged, hasStoredSecret: true},
		{name: "a new id with the stored secret", storedID: "AKIAOLD", accessKeyID: "AKIANEW", mode: secretupdate.Unchanged, hasStoredSecret: true, wantErr: true},
		{name: "a new id with no mode stated", storedID: "AKIAOLD", accessKeyID: "AKIANEW", mode: secretupdate.Unspecified, hasStoredSecret: true, wantErr: true},
		{name: "a new id with a new secret", storedID: "AKIAOLD", accessKeyID: "AKIANEW", mode: secretupdate.Replace, hasStoredSecret: true},
		{name: "a new id with nothing stored", storedID: "", accessKeyID: "AKIANEW", mode: secretupdate.Unchanged},
		{name: "the id cleared", storedID: "AKIAOLD", accessKeyID: "", mode: secretupdate.Unchanged, hasStoredSecret: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			err := storagesettings.ValidateKeptSecret(tc.storedID, tc.accessKeyID, tc.mode, tc.hasStoredSecret)
			if tc.wantErr && !errors.Is(err, storagesettings.ErrAccessKeyIDChanged) {
				t.Fatalf("ValidateKeptSecret() = %v, want ErrAccessKeyIDChanged", err)
			}
			if !tc.wantErr && err != nil {
				t.Fatalf("ValidateKeptSecret(): %v", err)
			}
		})
	}
}

func validGCSSettings() storagesettings.Settings {
	return storagesettings.Settings{
		Backend:       storagesettings.BackendGCS,
		Bucket:        "publira_objects.example.com",
		PublicBaseURL: "https://cdn.example.com/objects",
	}
}

func TestValidateAcceptsACloudStorageBucket(t *testing.T) {
	t.Parallel()

	if err := storagesettings.Validate(validGCSSettings()); err != nil {
		t.Fatalf("Validate(): %v", err)
	}
	// A name with dots may run past 63 characters, as long as no part does.
	long := validGCSSettings()
	long.Bucket = strings.Repeat("a", 63) + "." + strings.Repeat("b", 63)
	if err := storagesettings.Validate(long); err != nil {
		t.Fatalf("Validate(long dotted name): %v", err)
	}
}

func TestValidateRefusesACloudStorageBucketWithS3Values(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name  string
		apply func(*storagesettings.Settings)
		field string
	}{
		{name: "a region", apply: func(s *storagesettings.Settings) { s.Region = "asia-northeast1" }, field: storagesettings.FieldRegion},
		{name: "an endpoint", apply: func(s *storagesettings.Settings) { s.Endpoint = "https://storage.googleapis.com" }, field: storagesettings.FieldEndpoint},
		{name: "path style", apply: func(s *storagesettings.Settings) { s.ForcePathStyle = true }, field: storagesettings.FieldForcePathStyle},
		{name: "an upper-case bucket", apply: func(s *storagesettings.Settings) { s.Bucket = "Publira" }, field: storagesettings.FieldBucket},
		{name: "a part past 63 characters", apply: func(s *storagesettings.Settings) { s.Bucket = strings.Repeat("a", 64) + ".b" }, field: storagesettings.FieldBucket},
		{name: "an undotted name past 63 characters", apply: func(s *storagesettings.Settings) { s.Bucket = strings.Repeat("a", 64) }, field: storagesettings.FieldBucket},
		{name: "a bucket ending in an underscore", apply: func(s *storagesettings.Settings) { s.Bucket = "publira_" }, field: storagesettings.FieldBucket},
		{name: "an unknown backend", apply: func(s *storagesettings.Settings) { s.Backend = "azure" }, field: storagesettings.FieldBackend},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			settings := validGCSSettings()
			tc.apply(&settings)
			var invalid *fielderr.Invalid
			if err := storagesettings.Validate(settings); !errors.As(err, &invalid) || invalid.Field != tc.field {
				t.Fatalf("Validate(%+v) = %v, want a refusal of %s", settings, err, tc.field)
			}
		})
	}
}

// An underscore is a Cloud Storage name, and the S3 rules still refuse it.
func TestValidateHoldsAnS3BucketToS3Names(t *testing.T) {
	t.Parallel()

	settings := validSettings()
	settings.Bucket = "publira_objects"
	if err := storagesettings.Validate(settings); err == nil {
		t.Fatal("Validate(S3 bucket with an underscore) = nil, want a refusal")
	}
}

func TestValidateCredentialsForRefusesTheOtherBackendsCredential(t *testing.T) {
	t.Parallel()

	key := testutil.ServiceAccountJSON(t, "publira-test", "storage@publira-test.iam.gserviceaccount.com")
	for _, tc := range []struct {
		name        string
		backend     storagesettings.Backend
		accessKeyID string
		secretMode  secretupdate.Mode
		keyMode     secretupdate.Mode
		key         string
		field       string
	}{
		{name: "an access key on gcs", backend: storagesettings.BackendGCS, accessKeyID: "AKIAEXAMPLE", field: storagesettings.FieldAccessKeyID},
		{name: "a secret access key on gcs", backend: storagesettings.BackendGCS, secretMode: secretupdate.Replace, field: storagesettings.FieldSecretAccessKey},
		{name: "a service account key on s3", backend: storagesettings.BackendS3, keyMode: secretupdate.Replace, key: key, field: storagesettings.FieldServiceAccountKey},
		{name: "a service account key with no backend", keyMode: secretupdate.Replace, key: key, field: storagesettings.FieldServiceAccountKey},
		{name: "a key that is not one", backend: storagesettings.BackendGCS, keyMode: secretupdate.Replace, key: `{"type":"authorized_user"}`, field: storagesettings.FieldServiceAccountKey},
		{name: "a stored s3 secret kept on gcs", backend: storagesettings.BackendGCS, secretMode: secretupdate.Unchanged},
		{name: "a stored service account key kept on s3", backend: storagesettings.BackendS3, keyMode: secretupdate.Unchanged},
		{name: "a service account key on gcs", backend: storagesettings.BackendGCS, keyMode: secretupdate.Replace, key: key},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			err := storagesettings.ValidateCredentialsFor(tc.backend, tc.accessKeyID, tc.secretMode, tc.keyMode, tc.key)
			if tc.field == "" {
				if err != nil {
					t.Fatalf("ValidateCredentialsFor(): %v", err)
				}
				return
			}
			var invalid *fielderr.Invalid
			if !errors.As(err, &invalid) || invalid.Field != tc.field {
				t.Fatalf("ValidateCredentialsFor() = %v, want a refusal of %s", err, tc.field)
			}
		})
	}
}

func TestValidateServiceAccountKeyRefusesAnythingButAServiceAccountKey(t *testing.T) {
	t.Parallel()

	key := testutil.ServiceAccountJSON(t, "publira-test", "storage@publira-test.iam.gserviceaccount.com")
	if err := storagesettings.ValidateServiceAccountKey(key); err != nil {
		t.Fatalf("ValidateServiceAccountKey(service account key): %v", err)
	}

	var fields map[string]string
	if err := json.Unmarshal([]byte(key), &fields); err != nil {
		t.Fatalf("decode key: %v", err)
	}
	with := func(name, value string) string {
		changed := maps.Clone(fields)
		changed[name] = value
		encoded, err := json.Marshal(changed)
		if err != nil {
			t.Fatalf("encode key: %v", err)
		}
		return string(encoded)
	}
	for name, invalid := range map[string]string{
		"not JSON":                "service-account-key",
		"an external account":     with("type", "external_account"),
		"no client email":         with("client_email", " "),
		"another token endpoint":  with("token_uri", "https://attacker.example.com/token"),
		"no private key":          with("private_key", ""),
		"a private key not PEM":   with("private_key", "MIIEvQIBADANBgkqhkiG9w0BAQEFAASC"),
		"a key past the size cap": with("client_id", strings.Repeat("1", storagesettings.MaxServiceAccountKeyBytes)),
	} {
		err := storagesettings.ValidateServiceAccountKey(invalid)
		if !errors.Is(err, storagesettings.ErrInvalidServiceAccountKey) {
			t.Fatalf("ValidateServiceAccountKey(%s) = %v, want ErrInvalidServiceAccountKey", name, err)
		}
		if strings.Contains(err.Error(), "attacker") {
			t.Fatalf("ValidateServiceAccountKey(%s) = %q, which repeats a value from the key", name, err)
		}
	}
}

func TestServiceAccountKeyIsSealedForItsOwnColumn(t *testing.T) {
	t.Parallel()

	encryptor := testEncryptor(t)
	encrypted, err := storagesettings.EncryptUpdatedServiceAccountKey("", secretupdate.Replace, " {\"type\":\"service_account\"} ", encryptor)
	if err != nil {
		t.Fatalf("EncryptUpdatedServiceAccountKey(replace): %v", err)
	}
	if _, err := encryptor.DecryptString(storagesettings.SecretBinding, encrypted); err == nil {
		t.Fatal("the service account key opened as a secret access key")
	}
	key, err := storagesettings.ResolveServiceAccountKeyForTest(encrypted, secretupdate.Unchanged, "", encryptor)
	if err != nil {
		t.Fatalf("ResolveServiceAccountKeyForTest(unchanged): %v", err)
	}
	if key != `{"type":"service_account"}` {
		t.Fatalf("ResolveServiceAccountKeyForTest(unchanged) = %q, want the trimmed key", key)
	}
	if _, err := storagesettings.EncryptUpdatedServiceAccountKey(encrypted, secretupdate.Replace, " ", encryptor); !errors.Is(err, storagesettings.ErrServiceAccountKeyRequired) {
		t.Fatalf("EncryptUpdatedServiceAccountKey(blank) = %v, want ErrServiceAccountKeyRequired", err)
	}
	cleared, err := storagesettings.EncryptUpdatedServiceAccountKey(encrypted, secretupdate.Clear, "", encryptor)
	if err != nil || cleared != "" {
		t.Fatalf("EncryptUpdatedServiceAccountKey(clear) = %q, %v, want nothing stored", cleared, err)
	}
}

func TestCredentialsKeepTheServiceAccountKeyOutOfFormatting(t *testing.T) {
	t.Parallel()

	credentials := storagesettings.Credentials{ServiceAccountKey: "private-key-material"}
	if credentials.Ambient() {
		t.Fatal("Ambient() = true for a credential holding a service account key")
	}
	for _, formatted := range []string{fmt.Sprintf("%v", credentials), fmt.Sprintf("%+v", credentials), fmt.Sprintf("%#v", credentials)} {
		if strings.Contains(formatted, "private-key-material") {
			t.Fatalf("formatting Credentials = %q, which carries the key", formatted)
		}
	}
}
