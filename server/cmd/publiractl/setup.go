package main

import (
	"bufio"
	"context"
	"database/sql"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"slices"
	"strconv"
	"strings"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/catalogsearch/opensearchbackend"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dbroles"
	"github.com/publira/publira/server/internal/emailsettings"
	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/locale"
	"github.com/publira/publira/server/internal/logging"
	"github.com/publira/publira/server/internal/platformconfig"
	"github.com/publira/publira/server/internal/platformsearch"
	"github.com/publira/publira/server/internal/platformsmtp"
	"github.com/publira/publira/server/internal/platformstorage"
	"github.com/publira/publira/server/internal/platformtenants"
	"github.com/publira/publira/server/internal/revalidate"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretenv"
	"github.com/publira/publira/server/internal/secretupdate"
	internalsmtp "github.com/publira/publira/server/internal/smtp"
	"github.com/publira/publira/server/internal/sqldb"
	s3storage "github.com/publira/publira/server/internal/storage/s3"
	"github.com/publira/publira/server/internal/storagesettings"
	"github.com/publira/publira/server/internal/tenantmembers"
	"github.com/publira/publira/server/internal/tenantorigin"
	"github.com/publira/publira/server/internal/tenanttz"
	"github.com/publira/publira/server/internal/webpushsettings"
)

// setupCommand brings an install from an empty database to a tenant an
// administrator can sign in to. It holds the prompts and the order of the
// steps; every write goes through the package the step's own command uses.
var setupCommand = command{
	name:    "setup",
	summary: "Set up an install from an empty database to a tenant an administrator signs in to",
	setup:   setupSetup,
}

// setupFlags are setup's flags. A flag keeps the spelling of the command that
// saves the same value, unless another step's command spells one alike: those
// carry their step as a prefix.
type setupFlags struct {
	nonInteractive bool

	dbPasswords map[string]*secret

	defaultLocale, defaultTimezone, defaultCurrency string

	storage           storagesettings.Settings
	storageBackend    string
	accessKeyID       string
	secretAccessKey   *secret
	serviceAccountKey *secret
	createBucket      bool

	search         platformsearch.Settings
	searchEngine   string
	searchPassword *secret

	smtp         emailsettings.SMTPSettings
	smtpPort     string
	smtpPassword *secret
	smtpTestTo   string

	subject string

	tenantName, domain, adminDomain, tenantTimezone, tenantDefaultLocale string

	adminEmail, adminName string
	adminPassword         *secret
	generateAdminPassword bool
}

func setupSetup(f *commandFlags) func(context.Context, *commandEnv) error {
	fl := &setupFlags{}
	f.BoolVar(&fl.nonInteractive, "non-interactive", false, "ask for nothing, and exit 2 naming the first required value no flag gives and nothing saved holds")

	// Read only where PUBLIRA_DB_URL is set, which is what runs db migrate and
	// db roles first.
	fl.dbPasswords = roleSecrets(f, "db-")

	f.StringVar(&fl.defaultLocale, "default-locale", "", "the platform's language, one of "+strings.Join(locale.Supported, ", "))
	f.StringVar(&fl.defaultTimezone, "default-timezone", "", "the IANA time zone new tenants start on (default \""+tenanttz.Default+"\")")
	f.StringVar(&fl.defaultCurrency, "default-currency", "", "the ISO 4217 code of the currency a tenant with no payment settings sells in (default \""+platformconfig.DefaultCurrency+"\")")

	f.StringVar(&fl.storageBackend, "backend", "", "the API the bucket is reached through, one of "+backendUsage()+" (default \""+string(storagesettings.BackendS3)+"\")")
	f.StringVar(&fl.storage.Bucket, "bucket", "", "the bucket images are stored in")
	f.StringVar(&fl.storage.Region, "region", "", "the bucket's region, on s3")
	f.StringVar(&fl.storage.Endpoint, "endpoint", "", "the store's URL, for an s3 store other than Amazon S3")
	f.BoolVar(&fl.storage.ForcePathStyle, "force-path-style", false, "address an s3 bucket in the URL path rather than the host name")
	f.StringVar(&fl.storage.PublicBaseURL, "public-base-url", "", "the URL stored objects are readable from, when something serves them directly")
	f.StringVar(&fl.accessKeyID, "access-key-id", "", "the access key requests to s3 are signed with; left out, every process signs with its own AWS credential")
	fl.secretAccessKey = f.Secret("secret-access-key", "secret access key")
	fl.serviceAccountKey = f.OptionalSecret("service-account-key", "service account key", "the saved one is kept, or, when none is saved, every process signs\nwith its own Google credential, found through Application Default\nCredentials")
	f.BoolVar(&fl.createBucket, "create-bucket", false, "create an s3 bucket when the object store answers that it does not exist")

	f.StringVar(&fl.searchEngine, "engine", "", "the engine the catalog search runs on, one of "+engineNames()+" (default \""+string(platformsearch.EngineSQL)+"\")")
	f.StringVar(&fl.search.URL, "url", "", "the search engine's http:// or https:// URL, on every engine but sql")
	f.StringVar(&fl.search.Index, "index", "", "the alias of the index holding the catalog (default \""+opensearchbackend.DefaultIndex+"\")")
	f.StringVar(&fl.search.Username, "search-username", "", "the search engine's HTTP basic auth user, over https:// only")
	fl.searchPassword = f.Secret("search-password", "search engine password")

	f.StringVar(&fl.smtp.Host, "host", "", "the SMTP server's host")
	f.StringVar(&fl.smtpPort, "port", "", "the SMTP server's port `number`")
	f.StringVar(&fl.smtp.Encryption, "encryption", "", "how the SMTP connection is encrypted, one of tls, starttls, none")
	f.StringVar(&fl.smtp.Username, "username", "", "the user the SMTP server is signed in to as")
	f.StringVar(&fl.smtp.FromAddress, "from-address", "", "the address the platform's mail is sent from")
	f.StringVar(&fl.smtp.ReplyTo, "reply-to", "", "the address replies go to, if not the sender's")
	fl.smtpPassword = f.Secret("smtp-password", "SMTP password")
	f.StringVar(&fl.smtpTestTo, "smtp-test-to", "", "an address to send a test message to once the SMTP settings are saved")

	f.StringVar(&fl.subject, "subject", "", "the Web Push subject, a mailto: URI or an https: URL; left out, Web Push stays off")

	f.StringVar(&fl.tenantName, "tenant-name", "", "the tenant's name")
	f.StringVar(&fl.domain, "domain", "", "the host the tenant's site is served on")
	f.StringVar(&fl.adminDomain, "admin-domain", "", "the host the tenant's console is served on, if not admin.<domain>")
	f.StringVar(&fl.tenantTimezone, "tenant-timezone", "", "the IANA time zone the tenant starts on, if not the platform's")
	f.StringVar(&fl.tenantDefaultLocale, "tenant-default-locale", "", "the tenant's language, if not the platform's")

	f.StringVar(&fl.adminEmail, "admin-email", "", "the address the first administrator signs in with")
	f.StringVar(&fl.adminName, "admin-name", "", "the name the console shows for the first administrator")
	fl.adminPassword = f.Secret("admin-password", "administrator password")
	f.BoolVar(&fl.generateAdminPassword, "generate-admin-password", false, "generate the administrator's password and print it once in the summary")

	return func(ctx context.Context, env *commandEnv) error {
		given := map[string]bool{}
		f.Visit(func(fl *flag.Flag) { given[fl.Name] = true })
		// Every audit entry is still written to the database; the log line
		// that mirrors it would only interleave with the prompts.
		logger, err := logging.New(env.console.stderr, slog.LevelWarn)
		if err != nil {
			return err
		}
		env.logger = logger
		r := &setupRun{
			env:         env,
			flags:       fl,
			given:       given,
			interactive: !fl.nonInteractive && env.console.isTerminal(),
			in:          bufio.NewReader(env.console.stdin),
		}
		return r.run(ctx)
	}
}

// setupRun is one run of setup: what it was given and what each step did.
type setupRun struct {
	env         *commandEnv
	flags       *setupFlags
	given       map[string]bool
	interactive bool
	in          *bufio.Reader

	db      *sql.DB
	secrets *secretcrypto.Manager

	steps             strings.Builder
	platformLocale    string
	platformTimezone  string
	tenant            dbmodels.Tenant
	generatedPassword string
}

// The outcome of a step as the summary names it.
const (
	outcomeCreated = "created"
	outcomeUpdated = "updated"
	outcomeKept    = "kept"
	outcomeSkipped = "skipped"
)

// outcome names what a save did to a row that had revision before, or none.
func outcome(found bool, before, after int64) string {
	switch {
	case !found:
		return outcomeCreated
	case before == after:
		return outcomeKept
	default:
		return outcomeUpdated
	}
}

func (r *setupRun) run(ctx context.Context) error {
	if r.flags.generateAdminPassword && r.flags.adminPassword.given() {
		return fmt.Errorf("--generate-admin-password and %s cannot both be given", r.flags.adminPassword.source())
	}
	// The summary prints the tenant's URLs once every step has committed, so a
	// run that could not build them stops here with nothing written.
	if err := tenantorigin.CheckEnv(); err != nil {
		return err
	}
	// A credential any step takes is encrypted before it is saved, so a run
	// that could not encrypt one stops here, before an earlier step commits.
	secrets, err := r.env.secretManager()
	if err != nil {
		return err
	}
	r.secrets = secrets
	// publira_platform is one of the roles db roles creates, so the database
	// steps come before anything connects as it.
	if err := r.databaseSteps(ctx); err != nil {
		return err
	}
	db, err := r.env.openPlatformDB()
	if err != nil {
		return err
	}
	defer db.Close() //nolint:errcheck
	refuseUnbound(secrets, db)
	r.db = db

	for _, step := range []func(context.Context) error{r.platformStep, r.storageStep, r.searchStep, r.smtpStep, r.webPushStep, r.tenantStep} {
		if err := step(ctx); err != nil {
			return err
		}
	}
	return r.adminStep(ctx)
}

// databaseSteps runs db migrate and then db roles on PUBLIRA_DB_URL. Without
// the variable an install runs both as jobs of its own, and setup starts on the
// migrated database it always has.
func (r *setupRun) databaseSteps(ctx context.Context) error {
	dbURL, err := secretenv.Lookup("PUBLIRA_DB_URL")
	if err != nil {
		return err
	}
	if dbURL == "" {
		for _, role := range dbroles.LoginRoles {
			if s := r.flags.dbPasswords[role]; s.given() {
				return fmt.Errorf("%s is read by db roles, which setup runs only with PUBLIRA_DB_URL set to the connection that owns the schema", s.source())
			}
		}
		return nil
	}
	db, err := sqldb.Open(dbURL)
	if err != nil {
		return err
	}
	defer db.Close() //nolint:errcheck
	// The passwords are read first, so a run that has none for a role it would
	// create stops before the migrations change anything.
	passwords, err := rolePasswords(ctx, db, r.env.console, r.interactive, r.flags.dbPasswords)
	if err != nil {
		return err
	}

	m, err := openMigrations(dbURL)
	if err != nil {
		return err
	}
	defer closeMigrations(r.env.logger, m)
	from, to, err := migrateUp(ctx, m, func(version) {})
	if err != nil {
		return fmt.Errorf("db migrate: %w", err)
	}
	switch from.version {
	case to.version:
		r.done("Database schema", outcomeKept, fmt.Sprintf("version %d", to.version))
	case 0:
		r.done("Database schema", outcomeCreated, fmt.Sprintf("version %d", to.version))
	default:
		r.done("Database schema", outcomeUpdated, fmt.Sprintf("version %d, from %d", to.version, from.version))
	}

	result, err := applyRoles(ctx, db, passwords)
	if err != nil {
		return fmt.Errorf("db roles: %w", err)
	}
	r.done("Database roles", rolesOutcome(result), rolesDetail(result))
	return nil
}

// rolesOutcome names what db roles did: created when it created a role, updated
// when it only set passwords, and kept when it set none. The grants it applies
// again every time are not a change.
func rolesOutcome(result dbroles.Result) string {
	switch {
	case len(result.Created) > 0:
		return outcomeCreated
	case len(result.PasswordSet) > 0:
		return outcomeUpdated
	default:
		return outcomeKept
	}
}

// rolesDetail counts the login roles, and names those whose password was set
// again rather than at creation.
func rolesDetail(result dbroles.Result) string {
	detail := fmt.Sprintf("%d login roles", len(dbroles.LoginRoles))
	var reset []string
	for _, role := range result.PasswordSet {
		if !slices.Contains(result.Created, role) {
			reset = append(reset, role)
		}
	}
	if len(reset) > 0 {
		detail += ", password set again for " + strings.Join(reset, ", ")
	}
	return detail
}

// done records what a step did, and reports it on stderr as it happens so an
// interrupted run shows how far it got.
func (r *setupRun) done(step, outcome, detail string) {
	fmt.Fprintf(&r.steps, "%s\t%s\t%s\n", step, outcome, detail)
	_, _ = fmt.Fprintf(r.env.console.stderr, "%s: %s %s\n", step, outcome, detail)
}

// anyGiven reports whether any of the flags names was given.
func (r *setupRun) anyGiven(names ...string) bool {
	for _, name := range names {
		if r.given[name] {
			return true
		}
	}
	return false
}

// ask prints label with def offered and reads one line, def when it is blank.
func (r *setupRun) ask(ctx context.Context, label, def string) (string, error) {
	prompt := label
	if def != "" {
		prompt += " [" + def + "]"
	}
	_, _ = fmt.Fprintf(r.env.console.stderr, "%s: ", prompt)
	line, err := awaitInput(ctx, func() (string, error) { return r.in.ReadString('\n') })
	switch {
	case err == nil, errors.Is(err, io.EOF) && line != "":
	case errors.Is(err, io.EOF):
		_, _ = io.WriteString(r.env.console.stderr, "\n")
		return "", fmt.Errorf("stdin closed before %q was answered", label)
	case ctx.Err() != nil:
		// The line was never ended, so the report of the interrupt starts one.
		_, _ = io.WriteString(r.env.console.stderr, "\n")
		return "", err
	default:
		return "", err
	}
	if answer := strings.TrimSpace(line); answer != "" {
		return answer, nil
	}
	return def, nil
}

// confirm asks a yes or no question, def when the answer is blank.
func (r *setupRun) confirm(ctx context.Context, label string, def bool) (bool, error) {
	options := "y/N"
	if def {
		options = "Y/n"
	}
	for {
		answer, err := r.ask(ctx, label+" ["+options+"]", "")
		if err != nil {
			return false, err
		}
		switch strings.ToLower(answer) {
		case "":
			return def, nil
		case "y", "yes":
			return true, nil
		case "n", "no":
			return false, nil
		}
		_, _ = io.WriteString(r.env.console.stderr, "Answer y or n.\n")
	}
}

// value is the value of the flag name when it was given, else the terminal's
// answer with def offered, else def. A required value that is still empty is
// asked for again, or missing where there is no terminal to ask on.
func (r *setupRun) value(ctx context.Context, name, label, flagValue, def string, required bool) (string, error) {
	if r.given[name] {
		return flagValue, nil
	}
	if !r.interactive {
		if required && def == "" {
			return "", &missingValueError{flags: "--" + name}
		}
		return def, nil
	}
	for {
		answer, err := r.ask(ctx, label, def)
		if err != nil || answer != "" || !required {
			return answer, err
		}
		_, _ = fmt.Fprintf(r.env.console.stderr, "%s is required.\n", label)
	}
}

// readSecret reads s from its flag, else asks for it on the terminal, and
// reports it missing where there is neither.
func (r *setupRun) readSecret(ctx context.Context, s *secret) (string, error) {
	if !s.given() && !r.interactive {
		return "", &missingValueError{flags: s.flags()}
	}
	return s.read(ctx, r.env.console)
}

// named names the setup flag behind what a package refused, from flags, which
// maps the refused field to the flag.
func named(err error, flags map[string]string) error {
	if flag := flags[fielderr.Field(err)]; flag != "" {
		return fmt.Errorf("%s: %w", flag, err)
	}
	return err
}

func (r *setupRun) platformStep(ctx context.Context) error {
	stored, found, err := platformconfig.Get(ctx, dbmodels.New(r.db))
	if err != nil {
		return err
	}
	if found && !r.anyGiven("default-locale", "default-timezone", "default-currency") {
		r.platformLocale, r.platformTimezone = stored.DefaultLocale, stored.DefaultTimezone
		r.done("Platform defaults", outcomeKept, platformDefaultsDetail(stored))
		return nil
	}
	defLocale, defTimezone, defCurrency := "", tenanttz.Default, platformconfig.DefaultCurrency
	if found {
		defLocale, defTimezone, defCurrency = stored.DefaultLocale, stored.DefaultTimezone, stored.DefaultCurrency
	}
	params := platformconfig.SaveParams{}
	if params.DefaultLocale, err = r.value(ctx, "default-locale", "Default locale ("+strings.Join(locale.Supported, ", ")+")", r.flags.defaultLocale, defLocale, true); err != nil {
		return err
	}
	if params.DefaultTimezone, err = r.value(ctx, "default-timezone", "Default time zone", r.flags.defaultTimezone, defTimezone, true); err != nil {
		return err
	}
	if params.DefaultCurrency, err = r.value(ctx, "default-currency", "Default currency (ISO 4217)", r.flags.defaultCurrency, defCurrency, true); err != nil {
		return err
	}
	saved, err := platformconfig.Save(ctx, r.db, r.env.logger, auditlog.SystemPlatformActor, params, revalidate.RecordSiteDrop)
	if err != nil {
		return named(err, platformFlags)
	}
	r.platformLocale, r.platformTimezone = saved.DefaultLocale, saved.DefaultTimezone
	r.done("Platform defaults", outcome(found, stored.Revision, saved.Revision), platformDefaultsDetail(saved.PlatformConfig))
	return nil
}

// platformDefaultsDetail is how the summary names the platform defaults.
func platformDefaultsDetail(config dbmodels.PlatformConfig) string {
	return config.DefaultLocale + ", " + config.DefaultTimezone + ", " + config.DefaultCurrency
}

func (r *setupRun) storageStep(ctx context.Context) error {
	q := dbmodels.New(r.db)
	stored, found, err := platformstorage.Get(ctx, q)
	if err != nil {
		return err
	}
	secret, key := r.flags.secretAccessKey, r.flags.serviceAccountKey
	if found && !r.anyGiven("backend", "bucket", "region", "endpoint", "force-path-style", "public-base-url", "access-key-id") && !secret.given() && !key.given() {
		r.done("Object store", outcomeKept, stored.Bucket)
		return nil
	}

	base := storagesettings.Stored{Settings: storagesettings.Settings{Backend: storagesettings.BackendS3}}
	if found {
		base = storagesettings.FromConfig(stored)
	}
	flags, settings := r.flags, base.Settings
	backend, err := r.value(ctx, "backend", "Backend ("+backendUsage()+")", flags.storageBackend, string(base.Settings.Backend), true)
	if err != nil {
		return err
	}
	settings.Backend = storagesettings.Backend(strings.TrimSpace(backend))
	if !settings.Backend.Known() {
		return named(storagesettings.Validate(settings), storageFlags)
	}
	if settings.Backend != base.Settings.Backend {
		// Another backend's values are not this one's to keep.
		settings = storagesettings.Settings{Backend: settings.Backend}
		base = storagesettings.Stored{Settings: settings}
	}
	if settings.Backend == storagesettings.BackendGCS {
		return r.gcsStorageStep(ctx, q, stored, found, base, settings)
	}
	if settings.Bucket, err = r.value(ctx, "bucket", "Bucket", flags.storage.Bucket, base.Settings.Bucket, true); err != nil {
		return err
	}
	if settings.Region, err = r.value(ctx, "region", "Region", flags.storage.Region, base.Settings.Region, true); err != nil {
		return err
	}
	if settings.Endpoint, err = r.value(ctx, "endpoint", "Endpoint (blank for Amazon S3)", flags.storage.Endpoint, base.Settings.Endpoint, false); err != nil {
		return err
	}
	switch {
	case r.given["force-path-style"]:
		settings.ForcePathStyle = flags.storage.ForcePathStyle
	case r.interactive:
		if settings.ForcePathStyle, err = r.confirm(ctx, "Address the bucket in the URL path, as most self-hosted stores need?", base.Settings.ForcePathStyle); err != nil {
			return err
		}
	}
	if settings.PublicBaseURL, err = r.value(ctx, "public-base-url", "Public base URL (blank when nothing serves stored objects directly)", flags.storage.PublicBaseURL, base.Settings.PublicBaseURL, false); err != nil {
		return err
	}
	accessKeyID, err := r.value(ctx, "access-key-id", "Access key ID (blank signs with each process's own AWS credential)", flags.accessKeyID, base.AccessKeyID, false)
	if err != nil {
		return err
	}
	if key.given() {
		return named(storagesettings.ValidateCredentialsFor(settings.Backend, accessKeyID, secretupdate.Unchanged, secretupdate.Replace, ""), storageFlags)
	}

	params := platformstorage.SaveParams{Settings: settings, AccessKeyID: strings.TrimSpace(accessKeyID), SecretMode: secretupdate.Clear}
	nameStorage := func(err error) error {
		return secret.refusal(err, storagesettings.FieldSecretAccessKey, storageError)
	}
	switch {
	case params.AccessKeyID == "" && secret.given():
		return nameStorage(storagesettings.ValidateCredentialPair("", true))
	case params.AccessKeyID == "":
	case !secret.given() && base.HasSecretAccessKey && base.AccessKeyID == params.AccessKeyID:
		params.SecretMode = secretupdate.Unchanged
	default:
		if params.SecretAccessKey, err = r.readSecret(ctx, secret); err != nil {
			return err
		}
		params.SecretMode = secretupdate.Replace
	}

	if kept, err := r.storageKept(ctx, q, stored, params); kept || err != nil {
		return nameStorage(err)
	}
	created := false
	if r.flags.createBucket {
		tester := platformstorage.Tester{Encryptor: r.secrets}
		if created, err = tester.CreateBucket(ctx, q, s3storage.NewConnectionTester(), testParams(params)); err != nil {
			return nameStorage(err)
		}
	}
	return r.testAndSaveStorage(ctx, q, stored, found, params, created, nameStorage)
}

// gcsStorageStep is the storage step for a Cloud Storage bucket. A key given
// through --service-account-key-file replaces the saved one; none given keeps
// the saved key, or signs with Application Default Credentials when none is
// saved.
func (r *setupRun) gcsStorageStep(
	ctx context.Context,
	q *dbmodels.Queries,
	stored dbmodels.PlatformStorageConfig,
	found bool,
	base storagesettings.Stored,
	settings storagesettings.Settings,
) error {
	flags, key := r.flags, r.flags.serviceAccountKey
	nameStorage := func(err error) error {
		return key.refusal(err, storagesettings.FieldServiceAccountKey, storageError)
	}
	// A flag only an S3-compatible store reads is refused rather than dropped.
	for name, field := range map[string]string{
		"region":           storagesettings.FieldRegion,
		"endpoint":         storagesettings.FieldEndpoint,
		"force-path-style": storagesettings.FieldForcePathStyle,
		"access-key-id":    storagesettings.FieldAccessKeyID,
	} {
		if r.given[name] {
			return named(&fielderr.Invalid{Field: field, Err: fmt.Errorf("%s %w", field, storagesettings.ErrNotUsedByBackend)}, storageFlags)
		}
	}
	if r.flags.secretAccessKey.given() {
		return named(storagesettings.ValidateCredentialsFor(storagesettings.BackendGCS, "", secretupdate.Replace, secretupdate.Unchanged, ""), storageFlags)
	}
	if r.flags.createBucket {
		return errors.New("--create-bucket creates s3 buckets only; create the Cloud Storage bucket in the location it is to be kept in, then run setup again")
	}

	var err error
	if settings.Bucket, err = r.value(ctx, "bucket", "Bucket", flags.storage.Bucket, base.Settings.Bucket, true); err != nil {
		return err
	}
	if settings.PublicBaseURL, err = r.value(ctx, "public-base-url", "Public base URL (blank when nothing serves stored objects directly)", flags.storage.PublicBaseURL, base.Settings.PublicBaseURL, false); err != nil {
		return err
	}
	params := platformstorage.SaveParams{Settings: settings, ServiceAccountKeyMode: secretupdate.Clear}
	switch {
	case key.given():
		if params.ServiceAccountKey, err = key.read(ctx, r.env.console); err != nil {
			return err
		}
		params.ServiceAccountKeyMode = secretupdate.Replace
	case base.HasServiceAccountKey:
		params.ServiceAccountKeyMode = secretupdate.Unchanged
	}
	if err := params.Validate(); err != nil {
		return nameStorage(err)
	}
	if kept, err := r.storageKept(ctx, q, stored, params); kept || err != nil {
		return nameStorage(err)
	}
	return r.testAndSaveStorage(ctx, q, stored, found, params, false, nameStorage)
}

// testParams is the test of what params would save.
func testParams(params platformstorage.SaveParams) platformstorage.TestParams {
	return platformstorage.TestParams{
		Settings:              params.Settings,
		AccessKeyID:           params.AccessKeyID,
		SecretMode:            params.SecretMode,
		SecretAccessKey:       params.SecretAccessKey,
		ServiceAccountKeyMode: params.ServiceAccountKeyMode,
		ServiceAccountKey:     params.ServiceAccountKey,
	}
}

// storageKept reports, as done, a store params would not change. The store is
// tested before it is saved, and only when it changes, so a refused store is
// never saved and a finished install files no test.
func (r *setupRun) storageKept(ctx context.Context, q *dbmodels.Queries, stored dbmodels.PlatformStorageConfig, params platformstorage.SaveParams) (bool, error) {
	changes, err := platformstorage.Changes(ctx, q, r.secrets, params)
	if err != nil || changes {
		return false, err
	}
	r.done("Object store", outcomeKept, stored.Bucket)
	return true, nil
}

// testAndSaveStorage tests the store params address and saves it.
func (r *setupRun) testAndSaveStorage(
	ctx context.Context,
	q *dbmodels.Queries,
	stored dbmodels.PlatformStorageConfig,
	found bool,
	params platformstorage.SaveParams,
	created bool,
	nameStorage func(error) error,
) error {
	tester := platformstorage.Tester{Encryptor: r.secrets, Store: platformstorage.NewConnectionTester(), Recorder: auditlog.New(q, r.env.logger)}
	checks, err := tester.Test(ctx, q, auditlog.SystemPlatformActor, testParams(params))
	if err != nil {
		return nameStorage(err)
	}
	if err := printStorageChecks(r.env.console.stderr, checks); err != nil {
		if failed, _ := storagesettings.Failed(checks); failed.Reason == rpcerrors.ReasonStorageTestBucketNotFound && !r.flags.createBucket {
			if params.Settings.Backend == storagesettings.BackendGCS {
				return fmt.Errorf("%w; nothing was saved. Create the bucket, then run setup again", err)
			}
			return fmt.Errorf("%w; nothing was saved. Create the bucket, or run setup again with --create-bucket", err)
		}
		return fmt.Errorf("%w; nothing was saved", err)
	}
	saved, err := platformstorage.Save(ctx, r.db, r.env.logger, r.secrets, auditlog.SystemPlatformActor, params)
	if err != nil {
		return nameStorage(err)
	}
	detail := saved.Bucket
	if created {
		detail += ", bucket created"
	}
	r.done("Object store", outcome(found, stored.Revision, saved.Revision), detail)
	return nil
}

// setupSearchFlags names the setup flag each field a search engine is refused
// over is given through.
var setupSearchFlags = map[string]string{
	platformsearch.FieldEngine:   "--engine",
	platformsearch.FieldURL:      "--url",
	platformsearch.FieldIndex:    "--index",
	platformsearch.FieldUsername: "--search-username",
}

func (r *setupRun) searchStep(ctx context.Context) error {
	q := dbmodels.New(r.db)
	row, found, err := platformsearch.Get(ctx, q)
	if err != nil {
		return err
	}
	password := r.flags.searchPassword
	base := platformsearch.Unsaved()
	if found {
		base = platformsearch.FromConfig(row)
	}
	// Nothing saved already searches on sql, so a run that asks nothing leaves
	// it that way; one that asks saves the answer, so the next run need not.
	if !r.anyGiven("engine", "url", "index", "search-username") && !password.given() && (found || !r.interactive) {
		r.done("Search", outcomeKept, searchDetail(base))
		return nil
	}

	flags, settings := r.flags, base.Settings
	engine, err := r.value(ctx, "engine", "Search engine ("+engineNames()+")", flags.searchEngine, string(base.Engine), true)
	if err != nil {
		return err
	}
	settings.Engine = platformsearch.Engine(strings.TrimSpace(engine))
	nameSearch := func(err error) error {
		return password.refusal(err, platformsearch.FieldPassword, func(err error) error { return named(err, setupSearchFlags) })
	}
	if !settings.Engine.Known() {
		return nameSearch(platformsearch.UnknownEngineError(string(settings.Engine)))
	}
	params := platformsearch.SaveParams{SecretMode: secretupdate.Clear}
	if settings.Engine.HasIndex() {
		if settings.URL, err = r.value(ctx, "url", "Search engine URL", flags.search.URL, base.URL, true); err != nil {
			return err
		}
		if settings.Index, err = r.value(ctx, "index", "Index alias", flags.search.Index, orDefault(base.Index, opensearchbackend.DefaultIndex), false); err != nil {
			return err
		}
		if settings.Username, err = r.value(ctx, "search-username", "Search engine username (blank reaches it without credentials)", flags.search.Username, base.Username, false); err != nil {
			return err
		}
		settings.Username = strings.TrimSpace(settings.Username)
		switch {
		case settings.Username == "" && password.given():
			return nameSearch(&fielderr.Invalid{Field: platformsearch.FieldUsername, Err: platformsearch.ErrUsernameRequired})
		case settings.Username == "":
		// The engine is tested before it is saved, and a test sends the
		// stored password only to the URL and the username it was saved for,
		// so a moved engine asks for the password again.
		case !password.given() && base.HasPassword && base.Username == settings.Username && base.URL == strings.TrimSpace(settings.URL):
			params.SecretMode = secretupdate.Unchanged
		default:
			if params.Password, err = r.readSecret(ctx, password); err != nil {
				return err
			}
			params.SecretMode = secretupdate.Replace
		}
	} else {
		settings = platformsearch.Settings{Engine: settings.Engine}
	}
	params.Settings = settings

	// The engine is tested before it is saved, and only when it changes, so a
	// refused engine is never saved and a finished install files no test.
	changes, err := platformsearch.Changes(ctx, q, r.secrets, params)
	if err != nil {
		return nameSearch(err)
	}
	if !changes {
		r.done("Search", outcomeKept, searchDetail(base))
		return nil
	}
	if settings.Engine.HasIndex() {
		tester := platformsearch.Tester{Secrets: r.secrets, Recorder: auditlog.New(q, r.env.logger)}
		result, err := tester.Test(ctx, q, auditlog.SystemPlatformActor, platformsearch.TestParams{
			Settings:   params.Settings,
			SecretMode: params.SecretMode,
			Password:   params.Password,
		})
		if err != nil {
			return nameSearch(err)
		}
		if err := printSearchTest(r.env.console.stderr, result); err != nil {
			return fmt.Errorf("%w; nothing was saved", err)
		}
	}
	saved, err := platformsearch.Save(ctx, r.db, r.env.logger, r.secrets, auditlog.SystemPlatformActor, params)
	if err != nil {
		return nameSearch(err)
	}
	r.done("Search", outcome(found, row.Revision, saved.Revision), searchDetail(platformsearch.FromConfig(saved)))
	return nil
}

// searchDetail names the saved engine for the summary, and says when the
// search does not answer from it yet.
func searchDetail(stored platformsearch.Stored) string {
	detail := string(stored.Engine)
	if stored.Engine.HasIndex() {
		detail += " at " + stored.URL + ", index " + stored.Index
	}
	switch stored.State {
	case platformsearch.Building:
		detail += "; the worker builds the index, and the search answers from " + string(stored.Serving.Engine) + " until then"
	case platformsearch.BuildFailed:
		detail += "; building the index failed, so the search answers from " + string(stored.Serving.Engine)
	}
	return detail
}

func orDefault(value, fallback string) string {
	if value == "" {
		return fallback
	}
	return value
}

func (r *setupRun) smtpStep(ctx context.Context) error {
	q := dbmodels.New(r.db)
	stored, found, err := platformsmtp.Get(ctx, q)
	if err != nil {
		return err
	}
	password := r.flags.smtpPassword
	if found && !r.anyGiven("host", "port", "encryption", "username", "from-address", "reply-to") && !password.given() {
		r.done("SMTP", outcomeKept, stored.Host+":"+strconv.Itoa(int(stored.Port)))
		return nil
	}

	var base emailsettings.SMTPSettings
	port := ""
	if found {
		base = emailsettings.SMTPSettings{Host: stored.Host, Username: stored.Username, Encryption: stored.Encryption, FromAddress: stored.FromAddress, ReplyTo: stored.ReplyTo.String}
		port = strconv.Itoa(int(stored.Port))
	}
	flags, settings := r.flags, base
	if settings.Host, err = r.value(ctx, "host", "SMTP host", flags.smtp.Host, base.Host, true); err != nil {
		return err
	}
	if port, err = r.value(ctx, "port", "SMTP port", flags.smtpPort, port, true); err != nil {
		return err
	}
	parsed, err := strconv.ParseInt(strings.TrimSpace(port), 10, 32)
	if err != nil {
		return fmt.Errorf("--port: %w", errNotAWholeNumber)
	}
	settings.Port = int32(parsed)
	if settings.Encryption, err = r.value(ctx, "encryption", "SMTP encryption (tls, starttls, none)", flags.smtp.Encryption, base.Encryption, true); err != nil {
		return err
	}
	if settings.Username, err = r.value(ctx, "username", "SMTP username (blank sends without signing in)", flags.smtp.Username, base.Username, false); err != nil {
		return err
	}
	settings.Username = strings.TrimSpace(settings.Username)
	if settings.FromAddress, err = r.value(ctx, "from-address", "Address mail is sent from", flags.smtp.FromAddress, base.FromAddress, true); err != nil {
		return err
	}
	if settings.ReplyTo, err = r.value(ctx, "reply-to", "Address replies go to (blank for the sender)", flags.smtp.ReplyTo, base.ReplyTo, false); err != nil {
		return err
	}

	params := platformsmtp.SaveParams{Settings: settings, PasswordMode: secretupdate.Unchanged}
	nameSMTP := func(err error) error {
		return password.refusal(err, emailsettings.FieldPassword, func(err error) error { return smtpError(err, false) })
	}
	if err := params.Validate(); err != nil {
		return nameSMTP(err)
	}
	// Without a username the worker sends without authenticating, so there is
	// no password to ask for, and a saved one is cleared. A saved password is
	// kept only for the server it was saved for, so another one asks for it
	// again.
	savedServer := emailsettings.SMTPSettings{Host: stored.Host, Port: stored.Port, Username: stored.Username, Encryption: stored.Encryption}
	switch {
	case settings.Username == "" && password.given():
		return nameSMTP(&fielderr.Invalid{Field: emailsettings.FieldUsername, Err: emailsettings.ErrPasswordWithoutUsername})
	case settings.Username == "":
		params.PasswordMode = secretupdate.Clear
	case password.given() || !found || !platformsmtp.HasPassword(stored) || !emailsettings.SameServer(settings, savedServer):
		if params.Password, err = r.readSecret(ctx, password); err != nil {
			return err
		}
		params.PasswordMode = secretupdate.Replace
	}
	saved, err := platformsmtp.Save(ctx, r.db, r.env.logger, r.secrets, auditlog.SystemPlatformActor, params)
	if err != nil {
		return nameSMTP(err)
	}
	result := outcome(found, stored.Revision, saved.Revision)
	detail := saved.Host + ":" + strconv.Itoa(int(saved.Port))
	if result == outcomeKept {
		r.done("SMTP", result, detail)
		return nil
	}

	// A test message is sent only for settings this run saved, so a run on a
	// finished install sends nothing.
	to, err := r.value(ctx, "smtp-test-to", "Send a test message to (blank skips it)", flags.smtpTestTo, "", false)
	if err != nil {
		return err
	}
	if to = strings.TrimSpace(to); to != "" {
		tester := platformsmtp.Tester{Encryptor: r.secrets, SMTP: internalsmtp.NewClient(), Recorder: auditlog.New(q, r.env.logger)}
		if err := tester.SendSaved(ctx, q, auditlog.SystemPlatformActor, to); err != nil {
			if fielderr.Field(err) == platformsmtp.FieldRecipientEmail {
				return fmt.Errorf("--smtp-test-to: %w", err)
			}
			return fmt.Errorf("the SMTP settings were saved, but %w; correct them with publiractl smtp set if one is wrong, send the test again with publiractl smtp test, and then run setup again to finish", err)
		}
		detail += ", test message sent to " + to
	}
	r.done("SMTP", result, detail)
	return nil
}

func (r *setupRun) webPushStep(ctx context.Context) error {
	stored, found, err := webpushsettings.Get(ctx, dbmodels.New(r.db))
	if err != nil {
		return err
	}
	if !r.given["subject"] && found && webpushsettings.FromConfig(stored).Configured() {
		r.done("Web Push", outcomeKept, stored.Subject.String)
		return nil
	}
	setUp := r.given["subject"]
	if !setUp && r.interactive {
		if setUp, err = r.confirm(ctx, "Set up Web Push, the browser notifications the platform sends?", false); err != nil {
			return err
		}
	}
	if !setUp {
		r.done("Web Push", outcomeSkipped, "publiractl webpush init turns it on")
		return nil
	}
	subject, err := r.value(ctx, "subject", "Web Push subject (a mailto: URI or an https: URL)", r.flags.subject, "", true)
	if err != nil {
		return err
	}
	saved, err := webpushsettings.SaveSubject(ctx, r.db, r.env.logger, r.secrets, auditlog.SystemPlatformActor, webpushsettings.SaveParams{Subject: subject})
	if err != nil {
		return webPushError(err)
	}
	r.done("Web Push", outcome(found, stored.Revision, saved.Revision), saved.Subject.String)
	return nil
}

// setupTenantFlags names the setup flag each field a tenant is refused over
// is given through.
var setupTenantFlags = map[string]string{
	platformtenants.FieldName:          "--tenant-name",
	platformtenants.FieldDomain:        "--domain",
	platformtenants.FieldAdminDomain:   "--admin-domain",
	platformtenants.FieldDefaultLocale: "--tenant-default-locale",
	platformtenants.FieldTimezone:      "--tenant-timezone",
}

func (r *setupRun) tenantStep(ctx context.Context) error {
	q := dbmodels.New(r.db)
	// An install with one tenant is taken to be setting that one up.
	sole, _, err := platformtenants.Sole(ctx, q)
	if err != nil {
		return err
	}
	domain, err := r.value(ctx, "domain", "Tenant site domain", r.flags.domain, sole.Domain, true)
	if err != nil {
		return err
	}
	existing, err := platformtenants.Find(ctx, q, domain)
	switch {
	case err == nil:
		r.tenant = existing
		r.done("Tenant", outcomeKept, existing.Name+" ("+existing.Domain+")")
		return nil
	case !errors.Is(err, platformtenants.ErrNotFound):
		return named(err, map[string]string{platformtenants.FieldTenant: "--domain"})
	}

	params := platformtenants.CreateParams{Domain: domain}
	if params.Name, err = r.value(ctx, "tenant-name", "Tenant name", r.flags.tenantName, "", true); err != nil {
		return err
	}
	if params.AdminDomain, err = r.value(ctx, "admin-domain", "Tenant console domain (blank for admin."+strings.TrimSpace(domain)+")", r.flags.adminDomain, "", false); err != nil {
		return err
	}
	if params.Timezone, err = r.value(ctx, "tenant-timezone", "Tenant time zone", r.flags.tenantTimezone, r.platformTimezone, false); err != nil {
		return err
	}
	if params.DefaultLocale, err = r.value(ctx, "tenant-default-locale", "Tenant default locale", r.flags.tenantDefaultLocale, r.platformLocale, true); err != nil {
		return err
	}
	creation, err := params.Validate()
	if err != nil {
		return named(err, setupTenantFlags)
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin: %w", err)
	}
	defer tx.Rollback() //nolint:errcheck
	created, err := platformtenants.Create(ctx, tx, r.env.logger, auditlog.SystemPlatformActor, creation)
	if err != nil {
		return named(err, setupTenantFlags)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit: %w", err)
	}
	r.tenant = created.Tenant
	r.done("Tenant", outcomeCreated, created.Tenant.Name+" ("+created.Tenant.Domain+")")
	return nil
}

// setupAdminFlags names the setup flag each field an administrator is refused
// over is given through.
var setupAdminFlags = map[string]string{
	tenantmembers.FieldEmail: "--admin-email",
	tenantmembers.FieldName:  "--admin-name",
}

// adminStep is the last step, so it prints the summary. An administrator it
// creates is committed only once the summary holding a generated password has
// been printed, so no account is left whose password nobody saw.
func (r *setupRun) adminStep(ctx context.Context) error {
	q := dbmodels.New(r.db)
	if !r.given["admin-email"] {
		admin, found, err := tenantmembers.FirstActiveAdmin(ctx, q, r.tenant.ID)
		if err != nil {
			return err
		}
		if found {
			r.done("First administrator", outcomeKept, admin.Email)
			return r.printSummary()
		}
	}
	email, err := r.value(ctx, "admin-email", "Administrator email", r.flags.adminEmail, "", true)
	if err != nil {
		var missing *missingValueError
		if errors.As(err, &missing) {
			return fmt.Errorf("the tenant has no active %s to keep: %w", auth.RoleTenantAdmin, err)
		}
		return err
	}
	existing, found, err := tenantmembers.FindByEmail(ctx, q, r.tenant.ID, email)
	if err != nil {
		return named(err, setupAdminFlags)
	}
	// An address that already signs in to the tenant is kept only when it can
	// administer it; anything less would report a tenant nobody can manage as
	// set up.
	if found {
		if existing.Role != auth.RoleTenantAdmin {
			role := existing.Role
			if role == "" {
				role = "no console role"
			}
			return fmt.Errorf("--admin-email: %s is a user of the tenant with %s, not %s; give it the role with publiractl tenant member, or name another address",
				existing.Email, role, auth.RoleTenantAdmin)
		}
		if existing.Status != "active" {
			return fmt.Errorf("--admin-email: %s is a %s of the tenant whose account is %s, not active; name another address",
				existing.Email, auth.RoleTenantAdmin, existing.Status)
		}
		r.done("First administrator", outcomeKept, existing.Email)
		return r.printSummary()
	}

	params := tenantmembers.AccountParams{TenantID: r.tenant.ID, Email: email, Role: auth.RoleTenantAdmin}
	if params.Name, err = r.value(ctx, "admin-name", "Administrator name", r.flags.adminName, "", true); err != nil {
		return err
	}
	if params.Password, err = r.adminPassword(ctx); err != nil {
		return err
	}
	if err := params.Validate(); err != nil {
		return r.flags.adminPassword.refusal(err, tenantmembers.FieldPassword, func(err error) error { return named(err, setupAdminFlags) })
	}

	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin: %w", err)
	}
	defer tx.Rollback() //nolint:errcheck
	member, err := platformtenants.CreateAccount(ctx, tx, r.env.logger, auditlog.SystemPlatformActor, params)
	if err != nil {
		return named(err, setupAdminFlags)
	}
	r.done("First administrator", outcomeCreated, member.Email)
	if err := r.printSummary(); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return uncreatedAccount(fmt.Errorf("commit: %w", err), "administrator", "run publiractl setup again, which keeps it if it was")
	}
	return nil
}

// adminPassword is the new administrator's password: generated, read from
// its flag, or typed twice at the terminal.
func (r *setupRun) adminPassword(ctx context.Context) (string, error) {
	flags := r.flags
	generate := flags.generateAdminPassword
	if !generate && !flags.adminPassword.given() {
		if !r.interactive {
			return "", &missingValueError{flags: "--admin-password-file, --admin-password-stdin, --generate-admin-password, or --admin-password-env"}
		}
		var err error
		if generate, err = r.confirm(ctx, "Generate the administrator's password?", true); err != nil {
			return "", err
		}
	}
	if generate {
		password, err := generatePassword()
		r.generatedPassword = password
		return password, err
	}
	password, err := flags.adminPassword.read(ctx, r.env.console)
	if err != nil || flags.adminPassword.given() {
		return password, err
	}
	again := &secret{name: flags.adminPassword.name, label: "administrator password again"}
	repeated, err := again.read(ctx, r.env.console)
	if err != nil {
		return "", err
	}
	if repeated != password {
		return "", errors.New("the two administrator passwords do not match")
	}
	return password, nil
}

// printSummary prints what every step did, where the tenant is served, and a
// generated password, the one place it is ever shown.
func (r *setupRun) printSummary() error {
	var b strings.Builder
	b.WriteString(r.steps.String())
	site, err := tenantorigin.Site(r.tenant)
	if err != nil {
		return err
	}
	console, err := tenantorigin.AdminConsole(r.tenant)
	if err != nil {
		return err
	}
	fmt.Fprintf(&b, "\nTenant site:\t%s\n", site)
	fmt.Fprintf(&b, "Tenant console:\t%s\n", console)
	if r.generatedPassword != "" {
		fmt.Fprintf(&b, "Administrator password:\t%s\n", r.generatedPassword)
	}
	return printTable(r.env.stdout, b.String())
}
