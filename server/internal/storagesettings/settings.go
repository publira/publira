// Package storagesettings holds the platform's object store configuration: the
// values that address one bucket, S3-compatible or on Google Cloud Storage,
// the credential that signs for it, and what a connection test found when it
// exercised it.
//
// The secret access key and the service account key never leave this package
// in the clear except through [ResolveSecretForTest] and
// [ResolveServiceAccountKeyForTest], which hand them to the connection test
// alone. Reads meant for a caller carry [Stored], which says whether a secret
// is held and never what it is.
package storagesettings

import (
	"crypto/rsa"
	"crypto/x509"
	"database/sql"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/url"
	"strings"

	"golang.org/x/oauth2/google"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretupdate"
)

// The fields a refusal names, as a [*fielderr.Invalid].
const (
	FieldBackend           = "backend"
	FieldBucket            = "bucket"
	FieldRegion            = "region"
	FieldEndpoint          = "endpoint"
	FieldForcePathStyle    = "force_path_style"
	FieldPublicBaseURL     = "public_base_url"
	FieldAccessKeyID       = "access_key_id"
	FieldSecretAccessKey   = "secret_access_key"
	FieldServiceAccountKey = "service_account_key"
)

const (
	minBucketNameLength = 3
	maxBucketNameLength = 63
	// maxGCSBucketNameLength is the length a Cloud Storage bucket name with
	// dots in it may reach, each dot-separated part still at most
	// maxBucketNameLength.
	maxGCSBucketNameLength = 222
	// MaxServiceAccountKeyBytes bounds a service account key. One Google Cloud
	// downloads is about 2.3 KiB, so anything near this is not one.
	MaxServiceAccountKeyBytes = 16 << 10
)

// Backend is the stored name of the API a bucket is reached through.
type Backend string

const (
	// BackendS3 is an S3-compatible store, signed with an access key or the
	// AWS credential each process finds for itself. Every configuration saved
	// before there was a choice is one.
	BackendS3 Backend = "s3"
	// BackendGCS is Google Cloud Storage through its own JSON API, signed as a
	// service account, with a saved key or through Application Default
	// Credentials.
	BackendGCS Backend = "gcs"
)

// Backends lists every backend a save accepts, in the order an error names
// them.
var Backends = []Backend{BackendS3, BackendGCS}

// Known reports whether b is one of [Backends].
func (b Backend) Known() bool {
	for _, known := range Backends {
		if b == known {
			return true
		}
	}
	return false
}

var (
	ErrSecretManagerUnavailable  = errors.New("secret manager is not configured")
	ErrSecretAccessKeyRequired   = errors.New("secret_access_key is required to replace the stored one")
	ErrAccessKeyIDRequired       = errors.New("access_key_id is required alongside a secret access key")
	ErrSecretAccessKeyMissing    = errors.New("secret_access_key is required alongside an access key id")
	ErrAccessKeyIDChanged        = errors.New("secret_access_key must be replaced when access_key_id changes")
	ErrServiceAccountKeyRequired = errors.New("service_account_key is required to replace the stored one")
	// ErrInvalidServiceAccountKey refuses a key no request could be signed
	// with. Its message never repeats a value from the key.
	ErrInvalidServiceAccountKey = errors.New("service_account_key is not a Google service account key")
	// ErrNotUsedByBackend refuses a value the chosen backend has no use for,
	// which a save would otherwise drop without saying so.
	ErrNotUsedByBackend = errors.New("is not used by this backend")
)

// SecretManager encrypts and decrypts the stored secret access key.
type SecretManager interface {
	EncryptString(b secretcrypto.Binding, plaintext string) (string, error)
	DecryptString(b secretcrypto.Binding, value string) (string, error)
}

// Settings addresses one bucket. Nothing here is secret, so it is what a read
// answers with and what a log line may carry. That is why [Validate] refuses
// a URL with a username or a password in it: the endpoint and the public base
// URL are stored in the clear and shown back, and the public base URL is
// handed to every reader in the address of an image.
type Settings struct {
	// Backend is empty only before [Normalize], which reads it as BackendS3.
	Backend Backend
	Bucket  string
	// Region, Endpoint, and ForcePathStyle address an S3-compatible store and
	// are empty on BackendGCS.
	Region string
	// Endpoint is empty for a bucket on AWS, where the SDK resolves the
	// address from the region.
	Endpoint       string
	ForcePathStyle bool
	// PublicBaseURL is where a stored object is readable from, empty when
	// nothing serves one directly.
	PublicBaseURL string
}

// Credentials signs requests to the bucket. The zero value is the ambient
// credential: whatever each process finds for itself.
type Credentials struct {
	// AccessKeyID and SecretAccessKey sign for an S3-compatible store.
	AccessKeyID     string
	SecretAccessKey string
	// ServiceAccountKey is the JSON key a Cloud Storage bucket is signed for
	// with.
	ServiceAccountKey string
}

// Ambient reports the credential that names no key of its own.
func (c Credentials) Ambient() bool {
	return strings.TrimSpace(c.AccessKeyID) == "" && strings.TrimSpace(c.SecretAccessKey) == "" &&
		strings.TrimSpace(c.ServiceAccountKey) == ""
}

// String, GoString and LogValue keep the secret access key and the service
// account key out of whatever
// formats a Credentials, which is how a mistaken %v or log argument stops
// being a leak.
func (c Credentials) String() string {
	return "storagesettings.Credentials{redacted}"
}

func (c Credentials) GoString() string {
	return c.String()
}

func (c Credentials) LogValue() slog.Value {
	return slog.StringValue("redacted")
}

// Stored is a saved configuration as a caller reads it back.
type Stored struct {
	Settings    Settings
	AccessKeyID string
	// HasSecretAccessKey says a secret is held without saying what it is.
	HasSecretAccessKey bool
	// HasServiceAccountKey says the same of a service account key.
	HasServiceAccountKey bool
	// Revision is zero for a platform that has saved no configuration at all.
	Revision int64
}

// Normalize trims what an operator typed and drops the trailing slash a base
// URL is written with either way, so two spellings of one address are stored
// as one value. No backend is BackendS3, which is what a caller that predates
// the choice means.
func Normalize(settings Settings) Settings {
	settings.Backend = Backend(strings.TrimSpace(string(settings.Backend)))
	if settings.Backend == "" {
		settings.Backend = BackendS3
	}
	settings.Bucket = strings.TrimSpace(settings.Bucket)
	settings.Region = strings.TrimSpace(settings.Region)
	settings.Endpoint = strings.TrimRight(strings.TrimSpace(settings.Endpoint), "/")
	settings.PublicBaseURL = strings.TrimRight(strings.TrimSpace(settings.PublicBaseURL), "/")
	return settings
}

// NormalizeCredentials trims every part of the credential. The secrets are
// left otherwise untouched: what an operator pasted is what signs the
// requests.
func NormalizeCredentials(credentials Credentials) Credentials {
	credentials.AccessKeyID = strings.TrimSpace(credentials.AccessKeyID)
	credentials.SecretAccessKey = strings.TrimSpace(credentials.SecretAccessKey)
	credentials.ServiceAccountKey = strings.TrimSpace(credentials.ServiceAccountKey)
	return credentials
}

// Validate reports the first value that names no bucket anything could be
// stored in. It is the whole reason a saved row can be trusted to address
// something, so it runs before every write and before every test.
func Validate(settings Settings) error {
	settings = Normalize(settings)
	switch settings.Backend {
	case BackendS3:
	case BackendGCS:
		return validateGCS(settings)
	default:
		return invalid(FieldBackend, "backend must be one of "+backendNames())
	}
	if err := validateBucketName(settings.Bucket); err != nil {
		return &fielderr.Invalid{Field: FieldBucket, Err: err}
	}
	if settings.Region == "" {
		return invalid(FieldRegion, "region is required")
	}
	if strings.ContainsAny(settings.Region, " \t") {
		return invalid(FieldRegion, "region must not contain whitespace")
	}
	if err := validateAbsoluteURL(FieldEndpoint, settings.Endpoint); err != nil {
		return err
	}
	return validateAbsoluteURL(FieldPublicBaseURL, settings.PublicBaseURL)
}

// validateGCS holds a Cloud Storage bucket to Cloud Storage's own naming
// rules, and refuses the values only an S3-compatible store reads.
func validateGCS(settings Settings) error {
	if err := validateGCSBucketName(settings.Bucket); err != nil {
		return &fielderr.Invalid{Field: FieldBucket, Err: err}
	}
	switch {
	case settings.Region != "":
		return notUsed(FieldRegion)
	case settings.Endpoint != "":
		return notUsed(FieldEndpoint)
	case settings.ForcePathStyle:
		return notUsed(FieldForcePathStyle)
	}
	return validateAbsoluteURL(FieldPublicBaseURL, settings.PublicBaseURL)
}

// ValidateCredentialsFor refuses a credential the backend has no use for: an
// access key or a replaced secret access key on Cloud Storage, and a replaced
// service account key on an S3-compatible store. A replaced service account
// key is also refused when it is not one. Keeping or clearing the other
// backend's secret is not refused, since a save of one backend drops the
// other's either way.
func ValidateCredentialsFor(
	backend Backend,
	accessKeyID string,
	secretMode secretupdate.Mode,
	serviceAccountKeyMode secretupdate.Mode,
	serviceAccountKey string,
) error {
	if backend == "" {
		backend = BackendS3
	}
	if backend != BackendGCS {
		if serviceAccountKeyMode == secretupdate.Replace {
			return notUsed(FieldServiceAccountKey)
		}
		return nil
	}
	switch {
	case strings.TrimSpace(accessKeyID) != "":
		return notUsed(FieldAccessKeyID)
	case secretMode == secretupdate.Replace:
		return notUsed(FieldSecretAccessKey)
	case serviceAccountKeyMode == secretupdate.Replace && strings.TrimSpace(serviceAccountKey) != "":
		if err := ValidateServiceAccountKey(serviceAccountKey); err != nil {
			return &fielderr.Invalid{Field: FieldServiceAccountKey, Err: err}
		}
	}
	return nil
}

// ValidateServiceAccountKey checks that key is the JSON key of a Google
// service account with an RSA private key, without asking Google anything. Any
// other kind of Google credential is refused: an external account or an
// authorized user names where a token comes from, down to a command to run
// or a file to read, which a saved setting has no business deciding. A key
// that passes can still have been revoked, which the connection test finds.
func ValidateServiceAccountKey(key string) error {
	key = strings.TrimSpace(key)
	if len(key) > MaxServiceAccountKeyBytes {
		return fmt.Errorf("%w: larger than %d bytes", ErrInvalidServiceAccountKey, MaxServiceAccountKeyBytes)
	}
	var parsed struct {
		Type        string `json:"type"`
		ClientEmail string `json:"client_email"`
		PrivateKey  string `json:"private_key"`
		TokenURI    string `json:"token_uri"`
	}
	if err := json.Unmarshal([]byte(key), &parsed); err != nil {
		return fmt.Errorf("%w: not a JSON object", ErrInvalidServiceAccountKey)
	}
	if parsed.Type != string(google.ServiceAccount) {
		return fmt.Errorf("%w: type is not %q", ErrInvalidServiceAccountKey, google.ServiceAccount)
	}
	if strings.TrimSpace(parsed.ClientEmail) == "" {
		return fmt.Errorf("%w: client_email is missing", ErrInvalidServiceAccountKey)
	}
	// The token endpoint is where the key's signed assertion is sent, so a key
	// naming another one would hand it to whoever answers there.
	if tokenURI := strings.TrimSpace(parsed.TokenURI); tokenURI != "" && tokenURI != google.JWTTokenURL {
		return fmt.Errorf("%w: token_uri is not %s", ErrInvalidServiceAccountKey, google.JWTTokenURL)
	}
	if !isRSAPrivateKey(parsed.PrivateKey) {
		return fmt.Errorf("%w: private_key is not a PEM-encoded RSA key", ErrInvalidServiceAccountKey)
	}
	return nil
}

func isRSAPrivateKey(value string) bool {
	block, _ := pem.Decode([]byte(value))
	if block == nil {
		return false
	}
	if parsed, err := x509.ParsePKCS8PrivateKey(block.Bytes); err == nil {
		_, ok := parsed.(*rsa.PrivateKey)
		return ok
	}
	_, err := x509.ParsePKCS1PrivateKey(block.Bytes)
	return err == nil
}

func notUsed(field string) error {
	return &fielderr.Invalid{Field: field, Err: fmt.Errorf("%s %w", field, ErrNotUsedByBackend)}
}

func backendNames() string {
	names := make([]string, 0, len(Backends))
	for _, backend := range Backends {
		names = append(names, string(backend))
	}
	return strings.Join(names, ", ")
}

func invalid(field, message string) error {
	return &fielderr.Invalid{Field: field, Err: errors.New(message)}
}

// ValidateCredentialPair refuses half a credential. An access key id without
// its secret cannot sign, and a secret without an id says nothing about who is
// signing, so a configuration holding one of the two is neither explicit nor
// ambient.
func ValidateCredentialPair(accessKeyID string, hasSecretAccessKey bool) error {
	accessKeyID = strings.TrimSpace(accessKeyID)
	switch {
	case accessKeyID == "" && hasSecretAccessKey:
		return &fielderr.Invalid{Field: FieldAccessKeyID, Err: ErrAccessKeyIDRequired}
	case accessKeyID != "" && !hasSecretAccessKey:
		return &fielderr.Invalid{Field: FieldSecretAccessKey, Err: ErrSecretAccessKeyMissing}
	default:
		return nil
	}
}

// ValidateKeptSecret refuses to keep the stored secret under an access key id
// other than the one it was stored with, which would pair a new id with a key
// that was never issued for it.
func ValidateKeptSecret(storedAccessKeyID, accessKeyID string, mode secretupdate.Mode, hasStoredSecret bool) error {
	if !mode.Keeps() {
		return nil
	}
	accessKeyID = strings.TrimSpace(accessKeyID)
	if !hasStoredSecret || accessKeyID == "" {
		return nil
	}
	if accessKeyID != strings.TrimSpace(storedAccessKeyID) {
		return &fielderr.Invalid{Field: FieldSecretAccessKey, Err: ErrAccessKeyIDChanged}
	}
	return nil
}

// FromConfig reads a saved row.
func FromConfig(config dbmodels.PlatformStorageConfig) Stored {
	return Stored{
		Settings: Settings{
			Backend:        Backend(config.Backend),
			Bucket:         config.Bucket,
			Region:         nullStringValue(config.Region),
			Endpoint:       nullStringValue(config.Endpoint),
			ForcePathStyle: config.ForcePathStyle,
			PublicBaseURL:  nullStringValue(config.PublicBaseUrl),
		},
		AccessKeyID:          nullStringValue(config.AccessKeyID),
		HasSecretAccessKey:   strings.TrimSpace(nullStringValue(config.SecretAccessKeyEncrypted)) != "",
		HasServiceAccountKey: strings.TrimSpace(nullStringValue(config.ServiceAccountKeyEncrypted)) != "",
		Revision:             config.Revision,
	}
}

// ConfigParams is the row that stores settings alongside the credential the
// caller resolved. The insert takes the same fields, so its params convert
// from these. Each backend's credential is the caller's to clear on the other.
func ConfigParams(settings Settings, accessKeyID, secretAccessKeyEncrypted, serviceAccountKeyEncrypted string) dbmodels.UpdatePlatformStorageConfigParams {
	settings = Normalize(settings)
	return dbmodels.UpdatePlatformStorageConfigParams{
		Backend:                    string(settings.Backend),
		Bucket:                     settings.Bucket,
		Region:                     nullableString(settings.Region),
		Endpoint:                   nullableString(settings.Endpoint),
		ForcePathStyle:             settings.ForcePathStyle,
		PublicBaseUrl:              nullableString(settings.PublicBaseURL),
		AccessKeyID:                nullableString(accessKeyID),
		SecretAccessKeyEncrypted:   nullableString(secretAccessKeyEncrypted),
		ServiceAccountKeyEncrypted: nullableString(serviceAccountKeyEncrypted),
	}
}

// SecretBinding is what the platform's secret access key is sealed for.
var SecretBinding = secretcrypto.ForPlatform(secretcrypto.PurposePlatformStorageSecretKey)

// ServiceAccountKeyBinding is what the platform's service account key is
// sealed for.
var ServiceAccountKeyBinding = secretcrypto.ForPlatform(secretcrypto.PurposePlatformStorageServiceAccountKey)

// sealedSecret is one of the two secrets a configuration can hold: what it is
// sealed for, what it is called in an error, and the error a replacement that
// holds nothing is refused with.
type sealedSecret struct {
	binding  secretcrypto.Binding
	name     string
	required error
}

var (
	secretAccessKey   = sealedSecret{binding: SecretBinding, name: "secret access key", required: ErrSecretAccessKeyRequired}
	serviceAccountKey = sealedSecret{binding: ServiceAccountKeyBinding, name: "service account key", required: ErrServiceAccountKeyRequired}
)

// EncryptUpdatedSecret answers what the secret column holds after a save:
// the ciphertext already there, a newly encrypted one, or nothing at all when
// the operator chose the ambient credential.
func EncryptUpdatedSecret(existingEncrypted string, mode secretupdate.Mode, newSecret string, mgr SecretManager) (string, error) {
	return secretAccessKey.encryptUpdated(existingEncrypted, mode, newSecret, mgr)
}

// EncryptUpdatedServiceAccountKey is [EncryptUpdatedSecret] for the service
// account key column.
func EncryptUpdatedServiceAccountKey(existingEncrypted string, mode secretupdate.Mode, newKey string, mgr SecretManager) (string, error) {
	return serviceAccountKey.encryptUpdated(existingEncrypted, mode, newKey, mgr)
}

func (s sealedSecret) encryptUpdated(existingEncrypted string, mode secretupdate.Mode, newSecret string, mgr SecretManager) (string, error) {
	resolved, err := secretupdate.Resolve(mode, newSecret, s.required)
	if err != nil {
		return "", err
	}
	switch resolved {
	case secretupdate.Replace:
		if mgr == nil {
			return "", ErrSecretManagerUnavailable
		}
		encrypted, err := mgr.EncryptString(s.binding, strings.TrimSpace(newSecret))
		if err != nil {
			return "", fmt.Errorf("encrypt %s: %w", s.name, err)
		}
		return encrypted, nil
	case secretupdate.Clear:
		return "", nil
	default:
		return existingEncrypted, nil
	}
}

// ResolveSecretForTest answers the secret access key a connection test signs
// with. It and [ResolveServiceAccountKeyForTest] are the paths that return
// stored key material in the clear, and they hand it straight to the test.
func ResolveSecretForTest(existingEncrypted string, mode secretupdate.Mode, newSecret string, mgr SecretManager) (string, error) {
	return secretAccessKey.resolveForTest(existingEncrypted, mode, newSecret, mgr)
}

// ResolveServiceAccountKeyForTest is [ResolveSecretForTest] for the service
// account key.
func ResolveServiceAccountKeyForTest(existingEncrypted string, mode secretupdate.Mode, newKey string, mgr SecretManager) (string, error) {
	return serviceAccountKey.resolveForTest(existingEncrypted, mode, newKey, mgr)
}

func (s sealedSecret) resolveForTest(existingEncrypted string, mode secretupdate.Mode, newSecret string, mgr SecretManager) (string, error) {
	resolved, err := secretupdate.Resolve(mode, newSecret, s.required)
	if err != nil {
		return "", err
	}
	switch resolved {
	case secretupdate.Replace:
		return strings.TrimSpace(newSecret), nil
	case secretupdate.Clear:
		return "", nil
	default:
		existingEncrypted = strings.TrimSpace(existingEncrypted)
		if existingEncrypted == "" {
			return "", nil
		}
		if mgr == nil {
			return "", ErrSecretManagerUnavailable
		}
		secret, err := mgr.DecryptString(s.binding, existingEncrypted)
		if err != nil {
			return "", fmt.Errorf("decrypt %s: %w", s.name, err)
		}
		return secret, nil
	}
}

// validateBucketName holds S3's own naming rules. A provider that accepts a
// name outside them still leaves Publira addressing it through the SDK, which
// does not.
func validateBucketName(bucket string) error {
	if bucket == "" {
		return errors.New("bucket is required")
	}
	if len(bucket) < minBucketNameLength || len(bucket) > maxBucketNameLength {
		return fmt.Errorf("bucket must be between %d and %d characters", minBucketNameLength, maxBucketNameLength)
	}
	if net.ParseIP(bucket) != nil {
		return errors.New("bucket must not be formatted as an IP address")
	}
	if strings.Contains(bucket, "..") {
		return errors.New("bucket must not contain consecutive dots")
	}
	for _, r := range bucket {
		if (r < 'a' || r > 'z') && (r < '0' || r > '9') && r != '-' && r != '.' {
			return errors.New("bucket must hold only lowercase letters, digits, dots, and hyphens")
		}
	}
	if !isBucketNameEdge(rune(bucket[0])) || !isBucketNameEdge(rune(bucket[len(bucket)-1])) {
		return errors.New("bucket must start and end with a lowercase letter or a digit")
	}
	return nil
}

// validateGCSBucketName holds Cloud Storage's naming rules: lowercase
// letters, digits, hyphens, underscores, and dots, at most 63 characters, or
// 222 when dots split it into parts of at most 63 each. Google refuses a name
// that starts with "goog" or holds "google" as well, which it reports when the
// bucket is created rather than here.
func validateGCSBucketName(bucket string) error {
	if bucket == "" {
		return errors.New("bucket is required")
	}
	limit := maxBucketNameLength
	if strings.Contains(bucket, ".") {
		limit = maxGCSBucketNameLength
	}
	if len(bucket) < minBucketNameLength || len(bucket) > limit {
		return fmt.Errorf("bucket must be between %d and %d characters", minBucketNameLength, limit)
	}
	for part := range strings.SplitSeq(bucket, ".") {
		if part == "" {
			return errors.New("bucket must not contain consecutive dots")
		}
		if len(part) > maxBucketNameLength {
			return fmt.Errorf("each dot-separated part of bucket must be at most %d characters", maxBucketNameLength)
		}
	}
	if net.ParseIP(bucket) != nil {
		return errors.New("bucket must not be formatted as an IP address")
	}
	for _, r := range bucket {
		if (r < 'a' || r > 'z') && (r < '0' || r > '9') && r != '-' && r != '_' && r != '.' {
			return errors.New("bucket must hold only lowercase letters, digits, hyphens, underscores, and dots")
		}
	}
	if !isBucketNameEdge(rune(bucket[0])) || !isBucketNameEdge(rune(bucket[len(bucket)-1])) {
		return errors.New("bucket must start and end with a lowercase letter or a digit")
	}
	return nil
}

func isBucketNameEdge(r rune) bool {
	return (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9')
}

func validateAbsoluteURL(field, value string) error {
	if value == "" {
		return nil
	}
	parsed, err := url.Parse(value)
	if err != nil {
		return invalid(field, field+" must be a valid URL")
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return invalid(field, field+" must be an http or https URL")
	}
	if parsed.Host == "" {
		return invalid(field, field+" must name a host")
	}
	if parsed.RawQuery != "" || parsed.Fragment != "" {
		return invalid(field, field+" must not carry a query or a fragment")
	}
	if parsed.User != nil {
		return invalid(field, field+" must not carry a username or a password")
	}
	return nil
}

func nullableString(value string) sql.NullString {
	if strings.TrimSpace(value) == "" {
		return sql.NullString{}
	}
	return sql.NullString{String: value, Valid: true}
}

func nullStringValue(value sql.NullString) string {
	if !value.Valid {
		return ""
	}
	return value.String
}
