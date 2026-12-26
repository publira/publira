package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"strings"

	"github.com/publira/publira/server/internal/auditlog"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/platformstorage"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretupdate"
	"github.com/publira/publira/server/internal/storagesettings"
)

var storageGroup = commandGroup{
	name:    "storage",
	summary: "Save and test the object store every process stores and reads images in",
	commands: []command{
		{name: "set", summary: "Save the flags given over the platform's object store, keeping every other setting", setup: setupStorageSet},
		{name: "show", summary: "Print the saved object store, without the secret access key", setup: setupStorageShow},
		{name: "test", summary: "Put, get, list, and delete a probe object in the saved object store", setup: setupStorageTest},
	},
}

// storageFlags names the flag each refused field is given through.
var storageFlags = map[string]string{
	storagesettings.FieldBackend:           "--backend",
	storagesettings.FieldBucket:            "--bucket",
	storagesettings.FieldRegion:            "--region",
	storagesettings.FieldEndpoint:          "--endpoint",
	storagesettings.FieldForcePathStyle:    "--force-path-style",
	storagesettings.FieldPublicBaseURL:     "--public-base-url",
	storagesettings.FieldAccessKeyID:       "--access-key-id",
	storagesettings.FieldSecretAccessKey:   "--secret-access-key-stdin",
	storagesettings.FieldServiceAccountKey: "--service-account-key-file",
}

// backendUsage is how a flag names the backends it takes.
func backendUsage() string {
	names := make([]string, 0, len(storagesettings.Backends))
	for _, backend := range storagesettings.Backends {
		names = append(names, string(backend))
	}
	return strings.Join(names, ", ")
}

// storageError names the flag behind what platformstorage refused.
func storageError(err error) error {
	if flag := storageFlags[fielderr.Field(err)]; flag != "" {
		return fmt.Errorf("%s: %w", flag, err)
	}
	return err
}

// storageOperations are the checks of a connection test in the order it runs
// them, named as the S3 API names them.
var storageOperations = []struct {
	operation storagesettings.Operation
	name      string
}{
	{storagesettings.OperationPutObject, "PutObject"},
	{storagesettings.OperationGetObject, "GetObject"},
	{storagesettings.OperationListObjects, "ListObjects"},
	{storagesettings.OperationDeleteObject, "DeleteObject"},
}

var errServiceAccountKeyFlags = errors.New("--no-service-account-key cannot be given with a service account key")

func setupStorageSet(f *commandFlags) func(context.Context, *commandEnv) error {
	backend := f.String("backend", "", "the API the bucket is reached through, one of "+backendUsage()+`; left out, the saved one, or s3 when none is saved`)
	bucket := f.String("bucket", "", "the bucket images are stored in")
	region := f.String("region", "", "the bucket's region, on s3")
	endpoint := f.String("endpoint", "", `the store's URL, for an s3 store other than Amazon S3; "" goes back to the region's Amazon S3 endpoint`)
	forcePathStyle := f.Bool("force-path-style", false, "address an s3 bucket in the URL path rather than the host name; =false goes back to the host name")
	publicBaseURL := f.String("public-base-url", "", `the URL stored objects are readable from, when something serves them directly; "" removes it`)
	accessKeyID := f.String("access-key-id", "", `the access key requests to s3 are signed with; "" removes it and its secret, so every process signs with its own AWS credential`)
	secret := f.KeepableSecret("secret-access-key", "secret access key")
	key := f.OptionalSecret("service-account-key", "service account key", "the saved one is kept, and with none saved every process signs with its own\nGoogle credential, found through Application Default Credentials")
	noKey := f.Bool("no-service-account-key", false, "remove the saved service account key, so every process signs with its own Google credential")
	named := func(err error) error {
		return secret.refusal(err, storagesettings.FieldSecretAccessKey, func(err error) error {
			return key.refusal(err, storagesettings.FieldServiceAccountKey, storageError)
		})
	}
	return func(ctx context.Context, env *commandEnv) error {
		if *noKey && key.given() {
			return errServiceAccountKeyFlags
		}
		db, err := env.openPlatformDB()
		if err != nil {
			return err
		}
		defer db.Close() //nolint:errcheck
		config, found, err := platformstorage.Get(ctx, dbmodels.New(db))
		if err != nil {
			return err
		}
		// Only a flag given changes anything: the others keep what is saved,
		// and a revision moved on since this read refuses the save.
		base := storagesettings.Stored{Settings: storagesettings.Settings{Backend: storagesettings.BackendS3}}
		if found {
			base = storagesettings.FromConfig(config)
		}
		given := f.given()
		settings, keyID := base.Settings, base.AccessKeyID
		if given["backend"] {
			settings.Backend = storagesettings.Backend(strings.TrimSpace(*backend))
			if settings.Backend != base.Settings.Backend {
				// Another backend's values are not this one's to keep.
				settings, keyID = storagesettings.Settings{Backend: settings.Backend}, ""
				base = storagesettings.Stored{Settings: settings, Revision: base.Revision}
			}
		}
		if given["bucket"] {
			settings.Bucket = *bucket
		}
		if given["region"] {
			settings.Region = *region
		}
		if given["endpoint"] {
			settings.Endpoint = *endpoint
		}
		if given["force-path-style"] {
			settings.ForcePathStyle = *forcePathStyle
		}
		if given["public-base-url"] {
			settings.PublicBaseURL = *publicBaseURL
		}
		if given["access-key-id"] {
			keyID = *accessKeyID
		}
		params := platformstorage.SaveParams{
			Settings:              settings,
			AccessKeyID:           strings.TrimSpace(keyID),
			SecretMode:            secretupdate.Clear,
			ServiceAccountKeyMode: secretupdate.Clear,
			ExpectedRevision:      &base.Revision,
		}
		if secret.given() {
			params.SecretMode = secretupdate.Replace
		}
		if key.given() {
			params.ServiceAccountKeyMode = secretupdate.Replace
		}
		// A flag the backend has no use for is refused before any secret is
		// read. The key itself is checked once it is.
		if err := params.Validate(); err != nil {
			return named(err)
		}
		if *noKey && settings.Backend != storagesettings.BackendGCS {
			return fmt.Errorf("--no-service-account-key: %s %w", storagesettings.FieldServiceAccountKey, storagesettings.ErrNotUsedByBackend)
		}
		// A secret no flag replaces stays with the access key id or the
		// backend it was saved for, and goes with them.
		params.SecretMode, params.ServiceAccountKeyMode = secretupdate.Clear, secretupdate.Clear
		if params.AccessKeyID != "" {
			params.SecretMode = secretupdate.Unchanged
		}
		if base.HasServiceAccountKey && !*noKey {
			params.ServiceAccountKeyMode = secretupdate.Unchanged
		}

		var secrets secretcrypto.SecretManager
		switch {
		case settings.Backend == storagesettings.BackendGCS:
			// Without a key to save there is nothing to encrypt: the saved
			// one is kept, or the processes sign with Application Default
			// Credentials.
			if key.given() {
				manager, err := env.secretManager()
				if err != nil {
					return err
				}
				secrets = manager
				value, err := key.read(ctx, env.console)
				if err != nil {
					return err
				}
				params.ServiceAccountKeyMode, params.ServiceAccountKey = secretupdate.Replace, value
				if err := params.Validate(); err != nil {
					return named(err)
				}
			}
		// Without an access key id the processes sign with the ambient
		// credential, so there is no secret to ask for or to encrypt.
		case params.AccessKeyID != "":
			manager, err := env.secretManager()
			if err != nil {
				return err
			}
			secrets = manager
			if params.SecretAccessKey, err = secret.read(ctx, env.console); err != nil {
				return err
			}
			if params.SecretAccessKey != "" {
				params.SecretMode = secretupdate.Replace
			}
		case secret.given():
			return named(storagesettings.ValidateCredentialPair("", true))
		}

		refuseUnsealed(secrets, db)
		saved, err := platformstorage.Save(ctx, db, env.logger, secrets, auditlog.SystemPlatformActor, params)
		if err != nil {
			return named(err)
		}
		_, err = fmt.Fprintf(env.stdout, "Saved the object store %s, revision %d\n", saved.Bucket, saved.Revision)
		return err
	}
}

func setupStorageShow(_ *commandFlags) func(context.Context, *commandEnv) error {
	return func(ctx context.Context, env *commandEnv) error {
		db, err := env.openPlatformDB()
		if err != nil {
			return err
		}
		defer db.Close() //nolint:errcheck
		config, found, err := platformstorage.Get(ctx, dbmodels.New(db))
		if err != nil {
			return err
		}
		if !found {
			_, err = fmt.Fprintln(env.stdout, "No object store is saved")
			return err
		}
		stored := storagesettings.FromConfig(config)
		orElse := func(value, fallback string) string {
			if value == "" {
				return fallback
			}
			return value
		}
		var b strings.Builder
		fmt.Fprintf(&b, "Backend:\t%s\n", stored.Settings.Backend)
		if stored.Settings.Backend == storagesettings.BackendGCS {
			serviceAccountKey := "none, each process's Application Default Credentials"
			if stored.HasServiceAccountKey {
				serviceAccountKey = "saved"
			}
			fmt.Fprintf(&b, "Bucket:\t%s\n", stored.Settings.Bucket)
			fmt.Fprintf(&b, "Public base URL:\t%s\n", orElse(stored.Settings.PublicBaseURL, "none"))
			fmt.Fprintf(&b, "Service account key:\t%s\n", serviceAccountKey)
			fmt.Fprintf(&b, "Revision:\t%d\n", stored.Revision)
			fmt.Fprintf(&b, "Updated:\t%s\n", formatTime(config.UpdatedAt))
			return printTable(env.stdout, b.String())
		}
		forcePathStyle, secretAccessKey := "no", "not saved"
		if stored.Settings.ForcePathStyle {
			forcePathStyle = "yes"
		}
		if stored.HasSecretAccessKey {
			secretAccessKey = "saved"
		}
		fmt.Fprintf(&b, "Bucket:\t%s\n", stored.Settings.Bucket)
		fmt.Fprintf(&b, "Region:\t%s\n", stored.Settings.Region)
		fmt.Fprintf(&b, "Endpoint:\t%s\n", orElse(stored.Settings.Endpoint, "the region's Amazon S3 endpoint"))
		fmt.Fprintf(&b, "Force path style:\t%s\n", forcePathStyle)
		fmt.Fprintf(&b, "Public base URL:\t%s\n", orElse(stored.Settings.PublicBaseURL, "none"))
		fmt.Fprintf(&b, "Access key ID:\t%s\n", orElse(stored.AccessKeyID, "none, each process's own AWS credential"))
		fmt.Fprintf(&b, "Secret access key:\t%s\n", secretAccessKey)
		fmt.Fprintf(&b, "Revision:\t%d\n", stored.Revision)
		fmt.Fprintf(&b, "Updated:\t%s\n", formatTime(config.UpdatedAt))
		return printTable(env.stdout, b.String())
	}
}

func setupStorageTest(_ *commandFlags) func(context.Context, *commandEnv) error {
	return func(ctx context.Context, env *commandEnv) error {
		// Saved settings that sign with the ambient credential hold no secret
		// or key, and test without the keys that would decrypt one.
		var secrets secretcrypto.SecretManager
		manager, err := env.secretManager()
		switch {
		case err == nil:
			secrets = manager
		case !errors.Is(err, errNoEncryptionKeys):
			return err
		}

		db, err := env.openPlatformDB()
		if err != nil {
			return err
		}
		defer db.Close() //nolint:errcheck
		refuseUnsealed(secrets, db)
		q := dbmodels.New(db)
		tester := platformstorage.Tester{
			Encryptor: secrets,
			Store:     platformstorage.NewConnectionTester(),
			Recorder:  auditlog.New(q, env.logger),
		}
		checks, err := tester.TestSaved(ctx, q, auditlog.SystemPlatformActor)
		if errors.Is(err, secretcrypto.ErrUnavailable) {
			return errNoEncryptionKeys
		}
		if err != nil {
			return err
		}

		return printStorageChecks(env.stdout, checks)
	}
}

// printStorageChecks prints one line per check of a connection test, and
// refuses a test any check failed.
func printStorageChecks(w io.Writer, checks []storagesettings.Check) error {
	reasons := make(map[storagesettings.Operation]string, len(checks))
	for _, check := range checks {
		reasons[check.Operation] = "ok"
		if !check.Succeeded() {
			reasons[check.Operation] = "failed: " + check.Reason
		}
	}
	var b strings.Builder
	for _, op := range storageOperations {
		fmt.Fprintf(&b, "%s\t%s\n", op.name, orSkipped(reasons[op.operation]))
	}
	if err := printTable(w, b.String()); err != nil {
		return err
	}
	if failed, ok := storagesettings.Failed(checks); ok {
		return fmt.Errorf("the object store refused the connection test (%s)", failed.Reason)
	}
	return nil
}

// orSkipped is a check the test never reached, because the probe object it
// would have worked on could not be written.
func orSkipped(result string) string {
	if result == "" {
		return "skipped"
	}
	return result
}
