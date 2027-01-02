package main

import (
	"bytes"
	"context"
	"errors"
	"net"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/emailsettings"
	"github.com/publira/publira/server/internal/locale"
	"github.com/publira/publira/server/internal/testutil"
)

// setupEnv is what a setup run reaches: the platform database, an object store
// with a bucket, and an SMTP server.
type setupEnv struct {
	pg   *testutil.PostgresEnv
	s3   *testutil.RustFSEnv
	smtp *testutil.SMTPServer
}

func startSetupEnv(t *testing.T) *setupEnv {
	t.Helper()
	// The shared database is migrated already, and the database steps would
	// run against whatever the shell running the tests exports.
	t.Setenv("PUBLIRA_DB_URL", "")
	pg := startPlatformDB(t)
	setEncryptionKeys(t)
	s3 := testutil.StartRustFS(t)
	s3.CreateNamedBucket(t, "publiractl-setup")
	return &setupEnv{pg: pg, s3: s3, smtp: testutil.StartSMTPServer(t)}
}

func runSetup(t *testing.T, con console, args ...string) (code int, stdout string) {
	t.Helper()
	var out bytes.Buffer
	code = runGroup(t.Context(), &rootGroup, append([]string{"setup"}, args...), con, &out)
	return code, out.String()
}

// terminalConsole answers the prompts with the lines of answers, and each
// masked prompt with the next of passwords.
func terminalConsole(stderr *bytes.Buffer, answers string, passwords ...string) console {
	return console{
		stdin:      strings.NewReader(answers),
		stderr:     stderr,
		isTerminal: func() bool { return true },
		maskEcho:   untouchedTerminal,
		readPassword: func() ([]byte, error) {
			if len(passwords) == 0 {
				return nil, errors.New("no password left to type")
			}
			next := passwords[0]
			passwords = passwords[1:]
			return []byte(next), nil
		},
	}
}

var columnGap = regexp.MustCompile(` {2,}`)

// summaryHas reports whether the summary holds line, whatever width its columns
// were aligned to.
func summaryHas(summary, line string) bool {
	return strings.Contains(columnGap.ReplaceAllString(summary, " "), columnGap.ReplaceAllString(line, " "))
}

// everyFlag is a whole install given as flags, but for the administrator's
// password.
func (e *setupEnv) everyFlag(t *testing.T) []string {
	return []string{
		"--default-locale", "en",
		"--default-timezone", "Asia/Tokyo",
		"--default-currency", "EUR",
		"--backend", "s3",
		"--bucket", "publiractl-setup",
		"--region", e.s3.Region,
		"--endpoint", e.s3.Endpoint,
		"--force-path-style",
		"--access-key-id", e.s3.AccessKey,
		"--secret-access-key-file", writeSecretFile(t, e.s3.SecretKey+"\n"),
		"--host", e.smtp.Host,
		"--port", strconv.Itoa(int(e.smtp.Port)),
		"--encryption", "starttls",
		"--username", "mailer",
		"--from-address", "no-reply@example.com",
		"--smtp-password-file", writeSecretFile(t, testSecretValue),
		"--smtp-test-to", "operator@example.com",
		"--subject", "mailto:push@example.com",
		"--tenant-name", "Example Comics",
		"--domain", "comics.example.com",
		"--admin-email", "owner@comics.example.com",
		"--admin-name", "Owner",
	}
}

// withoutFlags is args without each of names and the value that follows it.
func withoutFlags(args []string, names ...string) []string {
	kept := make([]string, 0, len(args))
	for i := 0; i < len(args); i++ {
		if slices.Contains(names, args[i]) {
			i++
			continue
		}
		kept = append(kept, args[i])
	}
	return kept
}

// installState is every row setup writes, as a run on a finished install must
// leave it.
func installState(t *testing.T, pg *testutil.PostgresEnv) string {
	t.Helper()
	var state string
	if err := pg.DB.QueryRowContext(context.Background(), `SELECT concat_ws(',',
		COALESCE((SELECT revision FROM platform_config), 0),
		COALESCE((SELECT revision FROM platform_storage_config), 0),
		COALESCE((SELECT revision FROM platform_smtp_config), 0),
		COALESCE((SELECT revision FROM platform_webpush_config), 0),
		(SELECT count(*) FROM tenants),
		(SELECT count(*) FROM users),
		(SELECT count(*) FROM outbox_events),
		(SELECT count(*) FROM platform_audit_logs))`).Scan(&state); err != nil {
		t.Fatalf("read the install's state: %v", err)
	}
	return state
}

func TestDBSetupWithEveryFlagAndThenOnTheFinishedInstall(t *testing.T) {
	env := startSetupEnv(t)
	ctx := context.Background()

	var stderr bytes.Buffer
	everyFlag := append(env.everyFlag(t), "--non-interactive", "--generate-admin-password")
	code, stdout := runSetup(t, pipedConsole("", &stderr), everyFlag...)
	if code != 0 {
		t.Fatalf("exit code = %d\n%s", code, stderr.String())
	}
	for _, want := range []string{
		"Platform defaults    created  en, Asia/Tokyo, EUR\n",
		"Object store         created  publiractl-setup\n",
		"Search               kept     sql\n",
		"SMTP                 created  " + env.smtp.Host + ":" + strconv.Itoa(int(env.smtp.Port)) + ", test message sent to operator@example.com\n",
		"Web Push             created  mailto:push@example.com\n",
		"Tenant               created  Example Comics (comics.example.com)\n",
		"First administrator  created  owner@comics.example.com\n",
		"Tenant site:            https://comics.example.com\n",
		"Tenant console:         https://admin.comics.example.com\n",
	} {
		if !summaryHas(stdout, want) {
			t.Fatalf("summary = \n%s\nwant a line %q", stdout, want)
		}
	}
	if strings.Contains(stderr.String(), "Administrator password") {
		t.Fatalf("stderr shows the generated password:\n%s", stderr.String())
	}
	password := regexp.MustCompile(`Administrator password:\s+(\S+)\n`).FindStringSubmatch(stdout)
	if password == nil {
		t.Fatalf("summary = \n%s\nwant the generated password", stdout)
	}

	var passwordHash, role, timezone, defaultLocale string
	if err := env.pg.DB.QueryRowContext(ctx, `
		SELECT u.password_hash, r.role, t.timezone, t.default_locale
		FROM users u JOIN tenants t ON t.id = u.tenant_id JOIN tenant_user_roles r ON r.user_id = u.id
		WHERE u.email = 'owner@comics.example.com' AND u.email_verified_at IS NOT NULL`,
	).Scan(&passwordHash, &role, &timezone, &defaultLocale); err != nil {
		t.Fatalf("read the administrator: %v", err)
	}
	if !auth.VerifyPassword(password[1], passwordHash) || role != auth.RoleTenantAdmin {
		t.Fatalf("administrator role = %s, or the summary's password does not sign in", role)
	}
	// The tenant starts on the platform's defaults when setup names none.
	if timezone != "Asia/Tokyo" || defaultLocale != "en" {
		t.Fatalf("tenant starts on %s, %s; want Asia/Tokyo, en", timezone, defaultLocale)
	}
	if got := len(env.smtp.Messages()); got != 1 {
		t.Fatalf("test messages = %d, want 1", got)
	}
	if got := platformActions(t, env.pg); got != "platform_settings_updated,platform_storage_connection_tested,platform_storage_settings_updated,"+
		"platform_email_settings_updated,platform_smtp_test_email_sent,platform_webpush_key_pair_generated,platform_webpush_subject_updated,tenant_created,tenant_member_created" {
		t.Fatalf("audit actions = %s", got)
	}

	// The same run again finds every step done and changes nothing.
	before := installState(t, env.pg)
	stderr.Reset()
	code, stdout = runSetup(t, pipedConsole("", &stderr), everyFlag...)
	if code != 0 {
		t.Fatalf("second run: exit code = %d\n%s", code, stderr.String())
	}
	if after := installState(t, env.pg); after != before {
		t.Fatalf("state after the second run = %s, want %s", after, before)
	}
	if got := strings.Count(stdout, " kept "); got != 7 {
		t.Fatalf("second summary = \n%s\nwant every step kept", stdout)
	}
	if strings.Contains(stdout, "Administrator password") {
		t.Fatalf("second summary prints a password:\n%s", stdout)
	}
	if got := len(env.smtp.Messages()); got != 1 {
		t.Fatalf("test messages after the second run = %d, want still 1", got)
	}
}

func TestDBSetupNonInteractiveNamesTheFirstMissingValue(t *testing.T) {
	env := startSetupEnv(t)
	storage := []string{"--bucket", "publiractl-setup", "--region", env.s3.Region, "--endpoint", env.s3.Endpoint, "--force-path-style", "--access-key-id", env.s3.AccessKey}

	for _, tc := range []struct {
		name string
		args []string
		want string
	}{
		{name: "nothing given", args: []string{"--non-interactive"}, want: "--default-locale is required"},
		// Stdin that is not a terminal asks nothing either.
		{name: "no terminal", args: nil, want: "--default-locale is required"},
		{name: "no bucket", args: []string{"--non-interactive", "--default-locale", "en"}, want: "--bucket is required"},
		{name: "no secret access key", args: append([]string{"--non-interactive"}, storage...), want: "--secret-access-key-file, --secret-access-key-stdin, or --secret-access-key-env is required"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var stderr bytes.Buffer
			code, _ := runSetup(t, pipedConsole("", &stderr), tc.args...)
			if code != 2 || !strings.Contains(stderr.String(), "publiractl: "+tc.want+"; give it as a flag") {
				t.Fatalf("exit code = %d, stderr = %q; want 2 and %q", code, stderr.String(), tc.want)
			}
		})
	}
	// The platform defaults were saved by the run that got as far as the
	// object store, and nothing else was.
	if got := installState(t, env.pg); got != "1,0,0,0,0,0,0,1" {
		t.Fatalf("state = %s, want the platform defaults alone", got)
	}
}

// A run that changes one platform default asks for the others offering what is
// stored, so answering nothing keeps them.
func TestDBSetupOffersTheStoredPlatformDefaults(t *testing.T) {
	startSetupEnv(t)
	mustPlatformCommand(t, "set", "--default-locale", "en", "--default-currency", "EUR")

	var stderr bytes.Buffer
	answers := strings.Join([]string{
		"", // default locale, the stored en
		"", // default currency, the stored EUR
	}, "\n") + "\n"
	code, _ := runSetup(t, terminalConsole(&stderr, answers), "--default-timezone", "Europe/Berlin")
	// The run stops at the object store, whose backend nothing answers.
	if code != 1 || !strings.Contains(stderr.String(), `stdin closed before "Backend (s3, gcs)" was answered`) {
		t.Fatalf("exit code = %d, stderr = \n%s", code, stderr.String())
	}
	for _, want := range []string{"Default locale (" + strings.Join(locale.Supported, ", ") + ") [en]: ", "Default currency (ISO 4217) [EUR]: ", "Platform defaults: updated en, Europe/Berlin, EUR\n"} {
		if !strings.Contains(stderr.String(), want) {
			t.Fatalf("stderr = \n%s\nwant %q", stderr.String(), want)
		}
	}
	if strings.Contains(stderr.String(), "Default time zone") {
		t.Fatalf("asked for the time zone a flag gave:\n%s", stderr.String())
	}
}

// A store that refuses the connection test is not saved.
func TestDBSetupDoesNotSaveAStoreThatFailsTheTest(t *testing.T) {
	env := startSetupEnv(t)
	var stderr bytes.Buffer
	code, _ := runSetup(t, pipedConsole(env.s3.SecretKey, &stderr),
		"--default-locale", "en",
		"--bucket", "publiractl-missing", "--region", env.s3.Region, "--endpoint", env.s3.Endpoint, "--force-path-style",
		"--access-key-id", env.s3.AccessKey, "--secret-access-key-stdin",
	)
	if code != 1 || !strings.Contains(stderr.String(), "the object store refused the connection test (STORAGE_TEST_BUCKET_NOT_FOUND); nothing was saved") {
		t.Fatalf("exit code = %d, stderr = %q", code, stderr.String())
	}
	if got := countPlatformRows(t, env.pg, `SELECT count(*) FROM platform_storage_config`); got != 0 {
		t.Fatalf("platform_storage_config rows = %d, want 0", got)
	}
}

// A Cloud Storage bucket takes none of the S3-only flags, and is not created
// by setup, which would have to choose where Google keeps it.
func TestDBSetupRefusesS3FlagsOnACloudStorageBucket(t *testing.T) {
	env := startSetupEnv(t)
	for _, tc := range []struct {
		args []string
		want string
	}{
		{args: []string{"--region", "us-east1"}, want: "--region: region is not used by this backend"},
		{args: []string{"--force-path-style"}, want: "--force-path-style: force_path_style is not used by this backend"},
		{args: []string{"--create-bucket"}, want: "--create-bucket creates s3 buckets only"},
	} {
		var stderr bytes.Buffer
		args := append([]string{"--non-interactive", "--default-locale", "en", "--backend", "gcs", "--bucket", "publira_objects"}, tc.args...)
		code, _ := runSetup(t, pipedConsole("", &stderr), args...)
		if code != 1 || !strings.Contains(stderr.String(), tc.want) {
			t.Fatalf("setup %s: exit code = %d, stderr = %q; want 1 and %q", strings.Join(tc.args, " "), code, stderr.String(), tc.want)
		}
	}
	if got := countPlatformRows(t, env.pg, `SELECT count(*) FROM platform_storage_config`); got != 0 {
		t.Fatalf("platform_storage_config rows = %d, want 0", got)
	}
}

func TestDBSetupRefusesAMalformedTenantURLSchemeBeforeWriting(t *testing.T) {
	env := startSetupEnv(t)
	everyFlag := append(env.everyFlag(t), "--non-interactive", "--generate-admin-password")
	code, output := testutil.RunMain(t, testutil.Env(testutil.DeploymentSecrets(), map[string]string{
		"PUBLIRA_PLATFORM_DB_URL":   env.pg.PlatformURL,
		"PUBLIRA_TENANT_URL_SCHEME": "ftp",
	}), append([]string{"setup"}, everyFlag...)...)
	if code != 1 || !strings.Contains(output, "PUBLIRA_TENANT_URL_SCHEME") {
		t.Fatalf("exit code = %d, output = %q", code, output)
	}
	if got := installState(t, env.pg); got != "0,0,0,0,0,0,0,0" {
		t.Fatalf("state = %s, want nothing written", got)
	}
}

// A run stopped after the object store is finished by a second run that asks
// only for the steps still missing, and a flag given is not asked for.
func TestDBSetupResumesAnInterruptedRun(t *testing.T) {
	env := startSetupEnv(t)

	var stderr bytes.Buffer
	first := strings.Join([]string{
		"en",               // default locale
		"",                 // default time zone, UTC
		"",                 // default currency, USD
		"",                 // backend, s3
		"publiractl-setup", // bucket
		env.s3.Region,      // region
		env.s3.Endpoint,    // endpoint
		"y",                // path style
		"",                 // public base URL
		env.s3.AccessKey,   // access key ID
		"",                 // search engine, sql
	}, "\n") + "\n"
	code, _ := runSetup(t, terminalConsole(&stderr, first, env.s3.SecretKey))
	if code != 1 || !strings.Contains(stderr.String(), `stdin closed before "SMTP host" was answered`) {
		t.Fatalf("first run: exit code = %d, stderr = \n%s", code, stderr.String())
	}
	if got := installState(t, env.pg); got != "1,1,0,0,0,0,0,4" {
		t.Fatalf("state after the first run = %s, want the platform defaults, the store, and the search engine", got)
	}

	stderr.Reset()
	second := strings.Join([]string{
		env.smtp.Host,                    // SMTP host
		strconv.Itoa(int(env.smtp.Port)), // SMTP port
		"starttls",                       // encryption
		"mailer",                         // username
		"no-reply@example.com",           // from address
		"",                               // reply-to
		"",                               // no test message
		"n",                              // no Web Push
		"comics.example.com",             // domain
		"",                               // console domain
		"",                               // time zone, the platform's
		"",                               // locale, the platform's
		"owner@comics.example.com",       // administrator email
		"Owner",                          // administrator name
		"n",                              // type the password
	}, "\n") + "\n"
	code, stdout := runSetup(t, terminalConsole(&stderr, second, testSecretValue, "owner-password", "owner-password"), "--tenant-name", "Example Comics")
	if code != 0 {
		t.Fatalf("second run: exit code = %d\n%s", code, stderr.String())
	}
	for _, asked := range []string{"Default locale", "Bucket", "Search engine", "Tenant name"} {
		if strings.Contains(stderr.String(), asked) {
			t.Fatalf("second run asked for %s:\n%s", asked, stderr.String())
		}
	}
	for _, want := range []string{
		"Platform defaults    kept     en, UTC, USD\n",
		"Object store         kept     publiractl-setup\n",
		"Search               kept     sql\n",
		"Web Push             skipped  publiractl webpush init turns it on\n",
		"Tenant               created  Example Comics (comics.example.com)\n",
		"First administrator  created  owner@comics.example.com\n",
	} {
		if !summaryHas(stdout, want) {
			t.Fatalf("summary = \n%s\nwant a line %q", stdout, want)
		}
	}
	if strings.Contains(stdout, "Administrator password") {
		t.Fatalf("summary prints a password that was typed:\n%s", stdout)
	}
	var passwordHash string
	if err := env.pg.DB.QueryRowContext(context.Background(), `SELECT password_hash FROM users WHERE email = 'owner@comics.example.com'`).Scan(&passwordHash); err != nil {
		t.Fatalf("read the administrator: %v", err)
	}
	if !auth.VerifyPassword("owner-password", passwordHash) {
		t.Fatal("the administrator does not sign in with the password typed")
	}
}

// The SMTP settings are saved before the test message, so a run stopped by a
// refused one is not finished by running it again alone: the next run keeps the
// settings and sends nothing. The recovery the refusal names, smtp set and smtp
// test before setup again, ends with a test message sent and the install set up.
func TestDBSetupNamesTheRecoveryForARefusedTestMessage(t *testing.T) {
	env := startSetupEnv(t)
	closed, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	unreachable := strconv.Itoa(closed.Addr().(*net.TCPAddr).Port)
	if err := closed.Close(); err != nil {
		t.Fatalf("close: %v", err)
	}
	everyFlag := append(env.everyFlag(t), "--non-interactive", "--generate-admin-password")

	var stderr bytes.Buffer
	code, _ := runSetup(t, pipedConsole("", &stderr), append(withoutFlags(everyFlag, "--port"), "--port", unreachable)...)
	want := "; correct them with publiractl smtp set if one is wrong, send the test again with publiractl smtp test, and then run setup again to finish\n"
	if code != 1 || !strings.Contains(stderr.String(), "publiractl: the SMTP settings were saved, but the test message was not sent") || !strings.HasSuffix(stderr.String(), want) {
		t.Fatalf("first run: exit code = %d, stderr = \n%s\nwant the refusal ending %q", code, stderr.String(), want)
	}
	if got := countPlatformRows(t, env.pg, `SELECT count(*) FROM tenants`); got != 0 {
		t.Fatalf("tenants after the refused test = %d, want 0", got)
	}

	mustSMTPCommand(t, testSecretValue+"\n", smtpSetArgs(env.smtp, "--password-stdin")...)
	mustSMTPCommand(t, "", "test", "--to", "operator@example.com")
	if got := len(env.smtp.Messages()); got != 1 {
		t.Fatalf("test messages after smtp test = %d, want 1", got)
	}

	stderr.Reset()
	code, stdout := runSetup(t, pipedConsole("", &stderr), withoutFlags(everyFlag, "--host", "--port", "--encryption", "--username", "--from-address", "--smtp-password-file")...)
	if code != 0 {
		t.Fatalf("second run: exit code = %d\n%s", code, stderr.String())
	}
	for _, want := range []string{
		"SMTP                 kept     " + env.smtp.Host + ":" + strconv.Itoa(int(env.smtp.Port)) + "\n",
		"First administrator  created  owner@comics.example.com\n",
	} {
		if !summaryHas(stdout, want) {
			t.Fatalf("summary = \n%s\nwant a line %q", stdout, want)
		}
	}
	if got := len(env.smtp.Messages()); got != 1 {
		t.Fatalf("test messages after the second run = %d, want still 1", got)
	}
}

func TestDBSetupRefusesAPortThatIsNotAWholeNumber(t *testing.T) {
	env := startSetupEnv(t)
	args := append(withoutFlags(env.everyFlag(t), "--port"), "--port", "abc", "--non-interactive", "--generate-admin-password")

	var stderr bytes.Buffer
	code, _ := runSetup(t, pipedConsole("", &stderr), args...)
	if code != 1 || !strings.HasSuffix(stderr.String(), "publiractl: --port: must be a whole number\n") {
		t.Fatalf("exit code = %d, stderr = %q; want 1 naming --port", code, stderr.String())
	}
}

func TestDBSetupRefusesMismatchedAdministratorPasswords(t *testing.T) {
	env := startSetupEnv(t)
	var stderr bytes.Buffer
	// Every required value is a flag, so the terminal is asked only for the
	// optional ones and whether to generate the password.
	answers := strings.Repeat("\n", 6) + "n\n"
	code, _ := runSetup(t, terminalConsole(&stderr, answers, "owner-password", "another"), env.everyFlag(t)...)
	if code != 1 || !strings.Contains(stderr.String(), "the two administrator passwords do not match") {
		t.Fatalf("exit code = %d, stderr = \n%s", code, stderr.String())
	}
	if got := countPlatformRows(t, env.pg, `SELECT count(*) FROM users`); got != 0 {
		t.Fatalf("users = %d, want none", got)
	}
}

// An administrator password given through a flag is read once and taken as it
// is, with no terminal to type it again on, and is never printed.
func TestDBSetupTakesTheAdministratorPasswordFromAFlag(t *testing.T) {
	env := startSetupEnv(t)
	t.Setenv("SETUP_ADMIN_PASSWORD", "password-from-env")
	// The runs share an install, so each creates an administrator of its own.
	everyFlag := append(withoutFlags(env.everyFlag(t), "--admin-email"), "--non-interactive")

	for _, tc := range []struct {
		name     string
		args     []string
		stdin    string
		email    string
		password string
	}{
		{name: "file", args: []string{"--admin-password-file", writeSecretFile(t, "password-from-file\n")}, email: "file@comics.example.com", password: "password-from-file"},
		{name: "stdin", args: []string{"--admin-password-stdin"}, stdin: "password-from-stdin\n", email: "stdin@comics.example.com", password: "password-from-stdin"},
		{name: "env", args: []string{"--admin-password-env", "SETUP_ADMIN_PASSWORD"}, email: "env@comics.example.com", password: "password-from-env"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var stderr bytes.Buffer
			args := slices.Concat(everyFlag, []string{"--admin-email", tc.email}, tc.args)
			code, stdout := runSetup(t, pipedConsole(tc.stdin, &stderr), args...)
			if code != 0 {
				t.Fatalf("exit code = %d\n%s", code, stderr.String())
			}
			if want := "First administrator  created  " + tc.email + "\n"; !summaryHas(stdout, want) {
				t.Fatalf("summary = \n%s\nwant a line %q", stdout, want)
			}
			if strings.Contains(stdout+stderr.String(), tc.password) || strings.Contains(stdout, "Administrator password") {
				t.Fatalf("the run prints the password it was given:\n%s%s", stdout, stderr.String())
			}
			var passwordHash string
			if err := env.pg.DB.QueryRowContext(t.Context(), `SELECT password_hash FROM users WHERE email = $1`, tc.email).Scan(&passwordHash); err != nil {
				t.Fatalf("read the administrator: %v", err)
			}
			if !auth.VerifyPassword(tc.password, passwordHash) {
				t.Fatal("the administrator does not sign in with the password given")
			}
		})
	}
}

// Each refusal names the flag to correct and creates no administrator.
func TestDBSetupRefusesTheAdministratorPassword(t *testing.T) {
	env := startSetupEnv(t)
	everyFlag := append(env.everyFlag(t), "--non-interactive")

	for _, tc := range []struct {
		name string
		args []string
		code int
		want string
	}{
		{
			name: "generated and given",
			args: []string{"--generate-admin-password", "--admin-password-file", writeSecretFile(t, "owner-password\n")},
			code: 1,
			want: "--generate-admin-password and --admin-password-file cannot both be given",
		},
		{
			name: "neither generated nor given",
			code: 2,
			want: "--admin-password-file, --admin-password-stdin, --generate-admin-password, or --admin-password-env is required; give it as a flag, or run on a terminal without --non-interactive to be asked for it",
		},
		{
			name: "too short",
			args: []string{"--admin-password-file", writeSecretFile(t, "short\n")},
			code: 1,
			want: "--admin-password-file: password must be at least 8 characters",
		},
		{
			name: "too common",
			args: []string{"--admin-password-file", writeSecretFile(t, "password\n")},
			code: 1,
			want: "--admin-password-file: password must not be a commonly used password or the account's email address",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var stderr bytes.Buffer
			code, _ := runSetup(t, pipedConsole("", &stderr), slices.Concat(everyFlag, tc.args)...)
			if want := "publiractl: " + tc.want + "\n"; code != tc.code || !strings.HasSuffix(stderr.String(), want) {
				t.Fatalf("exit code = %d, stderr = \n%s\nwant %d and %q", code, stderr.String(), tc.code, want)
			}
			if got := countPlatformRows(t, env.pg, `SELECT count(*) FROM users`); got != 0 {
				t.Fatalf("users = %d, want none", got)
			}
		})
	}
}

// An address that belongs to a user of the tenant without the admin role is
// refused rather than reported as the administrator kept.
func TestDBSetupRefusesAnExistingUserWithoutTheAdminRole(t *testing.T) {
	env := startSetupEnv(t)
	args := append(env.everyFlag(t), "--non-interactive", "--generate-admin-password")
	var stderr bytes.Buffer
	if code, _ := runSetup(t, pipedConsole("", &stderr), args...); code != 0 {
		t.Fatalf("first run: exit code = %d\n%s", code, stderr.String())
	}
	if _, err := env.pg.DB.ExecContext(context.Background(), `UPDATE tenant_user_roles SET role = 'tenant_editor'`); err != nil {
		t.Fatalf("demote the administrator: %v", err)
	}

	stderr.Reset()
	code, stdout := runSetup(t, pipedConsole("", &stderr), args...)
	want := "publiractl: --admin-email: owner@comics.example.com is a user of the tenant with tenant_editor, not tenant_admin"
	if code != 1 || !strings.HasPrefix(stderr.String()[strings.LastIndex(stderr.String(), "publiractl:"):], want) {
		t.Fatalf("exit code = %d, stderr = %q; want 1 and %q", code, stderr.String(), want)
	}
	if strings.Contains(stdout, "First administrator") {
		t.Fatalf("summary reports the administrator:\n%s", stdout)
	}
}

// A suspended administrator cannot sign in to manage the tenant, so a run
// without --admin-email does not keep it: it creates the administrator it is
// given, and keeps that one from then on.
func TestDBSetupKeepsOnlyAnActiveAdministrator(t *testing.T) {
	env := startSetupEnv(t)
	args := append(env.everyFlag(t), "--non-interactive", "--generate-admin-password")
	var stderr bytes.Buffer
	if code, _ := runSetup(t, pipedConsole("", &stderr), args...); code != 0 {
		t.Fatalf("first run: exit code = %d\n%s", code, stderr.String())
	}
	if _, err := env.pg.DB.ExecContext(context.Background(), `UPDATE users SET status = 'suspended'`); err != nil {
		t.Fatalf("suspend the administrator: %v", err)
	}

	withoutEmail := withoutFlags(args, "--admin-email")
	stderr.Reset()
	code, stdout := runSetup(t, pipedConsole("", &stderr), withoutEmail...)
	want := "publiractl: the tenant has no active tenant_admin to keep: --admin-email is required"
	if code != 2 || !strings.Contains(stderr.String(), want) {
		t.Fatalf("exit code = %d, stderr = %q; want 2 and %q", code, stderr.String(), want)
	}
	if strings.Contains(stdout, "First administrator") {
		t.Fatalf("summary reports the administrator:\n%s", stdout)
	}

	stderr.Reset()
	if code, stdout = runSetup(t, pipedConsole("", &stderr), append(withoutEmail, "--admin-email", "second@comics.example.com")...); code != 0 {
		t.Fatalf("run with another address: exit code = %d\n%s", code, stderr.String())
	}
	if want := "First administrator  created  second@comics.example.com\n"; !summaryHas(stdout, want) {
		t.Fatalf("summary = \n%s\nwant a line %q", stdout, want)
	}

	stderr.Reset()
	if code, stdout = runSetup(t, pipedConsole("", &stderr), withoutEmail...); code != 0 {
		t.Fatalf("run without an address: exit code = %d\n%s", code, stderr.String())
	}
	if want := "First administrator  kept  second@comics.example.com\n"; !summaryHas(stdout, want) {
		t.Fatalf("summary = \n%s\nwant a line %q", stdout, want)
	}
}

// An --admin-email naming a suspended administrator is refused rather than
// reported as the administrator kept.
func TestDBSetupRefusesASuspendedAdministrator(t *testing.T) {
	env := startSetupEnv(t)
	args := append(env.everyFlag(t), "--non-interactive", "--generate-admin-password")
	var stderr bytes.Buffer
	if code, _ := runSetup(t, pipedConsole("", &stderr), args...); code != 0 {
		t.Fatalf("first run: exit code = %d\n%s", code, stderr.String())
	}
	if _, err := env.pg.DB.ExecContext(context.Background(), `UPDATE users SET status = 'suspended'`); err != nil {
		t.Fatalf("suspend the administrator: %v", err)
	}

	stderr.Reset()
	code, stdout := runSetup(t, pipedConsole("", &stderr), args...)
	want := "publiractl: --admin-email: owner@comics.example.com is a tenant_admin of the tenant whose account is suspended, not active"
	if code != 1 || !strings.Contains(stderr.String(), want) {
		t.Fatalf("exit code = %d, stderr = %q; want 1 and %q", code, stderr.String(), want)
	}
	if strings.Contains(stdout, "First administrator") {
		t.Fatalf("summary reports the administrator:\n%s", stdout)
	}
}

// Without --username the SMTP step reads no password, so an install whose
// relay takes no credentials is set up without one and mails through it
// without signing in.
func TestDBSetupSavesSMTPSettingsForARelayWithoutCredentials(t *testing.T) {
	env := startSetupEnv(t)
	relay := testutil.StartSMTPRelay(t)
	args := append(withoutFlags(env.everyFlag(t), "--host", "--port", "--username", "--smtp-password-file"),
		"--host", relay.Host, "--port", strconv.Itoa(int(relay.Port)), "--non-interactive", "--generate-admin-password")

	var stderr bytes.Buffer
	code, stdout := runSetup(t, pipedConsole("", &stderr), args...)
	if code != 0 {
		t.Fatalf("exit code = %d\n%s", code, stderr.String())
	}
	want := "SMTP                 created  " + relay.Host + ":" + strconv.Itoa(int(relay.Port)) + ", test message sent to operator@example.com\n"
	if !summaryHas(stdout, want) {
		t.Fatalf("summary = \n%s\nwant a line %q", stdout, want)
	}
	var username, encrypted string
	if err := env.pg.DB.QueryRowContext(context.Background(),
		`SELECT username, password_encrypted FROM platform_smtp_config`,
	).Scan(&username, &encrypted); err != nil {
		t.Fatalf("read platform_smtp_config: %v", err)
	}
	if username != "" || encrypted != "" {
		t.Fatalf("stored username = %q, password = %q; want neither", username, encrypted)
	}
	if got := len(relay.Messages()); got != 1 {
		t.Fatalf("test messages = %d, want 1", got)
	}
	if logins := relay.Logins(); len(logins) != 0 {
		t.Fatalf("logins = %v, want the relay sent through without AUTH", logins)
	}
}

// A username would cross the network with its password in clear over
// encryption none, so the SMTP step refuses it naming --encryption, as
// publiractl smtp set does, and saves and sends nothing.
func TestDBSetupRefusesAnSMTPUsernameWithoutEncryption(t *testing.T) {
	env := startSetupEnv(t)
	args := append(withoutFlags(env.everyFlag(t), "--encryption"), "--encryption", "none", "--non-interactive", "--generate-admin-password")

	var stderr bytes.Buffer
	code, _ := runSetup(t, pipedConsole("", &stderr), args...)
	if code != 1 || !strings.Contains(stderr.String(), "publiractl: --encryption: "+emailsettings.ErrUsernameWithoutEncryption.Error()+"\n") {
		t.Fatalf("exit code = %d, stderr = %q; want the refusal naming --encryption", code, stderr.String())
	}
	if got := countPlatformRows(t, env.pg, `SELECT count(*) FROM platform_smtp_config`); got != 0 {
		t.Fatalf("platform_smtp_config rows = %d, want 0", got)
	}
	if logins, messages := env.smtp.Logins(), env.smtp.Messages(); len(logins) != 0 || len(messages) != 0 {
		t.Fatalf("logins = %v, messages = %d; want the server never reached", logins, len(messages))
	}
}

// A secret given without the account it belongs to, and an engine no process
// knows, are refused by the step that reads them, naming the flag to correct,
// and the step saves nothing.
func TestDBSetupRefusesASecretWithoutItsAccountAndAnUnknownEngine(t *testing.T) {
	for _, tc := range []struct {
		name    string
		without []string
		args    []string
		want    string
		table   string
	}{
		{
			name:    "secret access key without an access key ID",
			without: []string{"--access-key-id"},
			want:    "--access-key-id: access_key_id is required alongside a secret access key",
			table:   "platform_storage_config",
		},
		{
			name:  "search password without a username",
			args:  []string{"--engine", "opensearch", "--url", "https://" + testutil.UnreachableAddr(t), "--search-password-file", writeSecretFile(t, testSecretValue)},
			want:  "--search-username: a password needs the username it belongs to",
			table: "platform_search_config",
		},
		{
			name:  "unknown search engine",
			args:  []string{"--engine", "solr"},
			want:  `--engine: "solr" names no search engine; the ones available are sql, opensearch, elasticsearch`,
			table: "platform_search_config",
		},
		{
			name:    "SMTP password without a username",
			without: []string{"--username"},
			want:    "--username: username is required with a password",
			table:   "platform_smtp_config",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			env := startSetupEnv(t)
			args := slices.Concat(withoutFlags(env.everyFlag(t), tc.without...), []string{"--non-interactive", "--generate-admin-password"}, tc.args)

			var stderr bytes.Buffer
			code, _ := runSetup(t, pipedConsole("", &stderr), args...)
			if want := "publiractl: " + tc.want + "\n"; code != 1 || !strings.HasSuffix(stderr.String(), want) {
				t.Fatalf("exit code = %d, stderr = \n%s\nwant 1 and %q", code, stderr.String(), want)
			}
			if got := countPlatformRows(t, env.pg, "SELECT count(*) FROM "+tc.table); got != 0 {
				t.Fatalf("%s rows = %d, want 0", tc.table, got)
			}
		})
	}
}

// The stored SMTP password is kept only for the server it was saved for: a run
// that names another host under the same username asks for the password
// again, and saves and sends nothing without it.
func TestDBSetupAsksForTheSMTPPasswordWhenTheServerMoves(t *testing.T) {
	env := startSetupEnv(t)
	if _, err := env.pg.DB.ExecContext(context.Background(),
		`INSERT INTO platform_smtp_config (host, port, username, password_encrypted, encryption, from_address)
		VALUES ('smtp.saved.example', $1, 'mailer', 'enc:v1:k1:nonce:ciphertext', 'starttls', 'no-reply@example.com')`,
		env.smtp.Port,
	); err != nil {
		t.Fatalf("seed platform_smtp_config: %v", err)
	}

	var stderr bytes.Buffer
	args := append(withoutFlags(env.everyFlag(t), "--smtp-password-file"), "--non-interactive", "--generate-admin-password")
	code, _ := runSetup(t, pipedConsole("", &stderr), args...)
	if code != 2 || !strings.Contains(stderr.String(), "--smtp-password-file, --smtp-password-stdin, or --smtp-password-env is required") {
		t.Fatalf("exit code = %d, stderr = \n%s\nwant the SMTP password asked for", code, stderr.String())
	}
	var host string
	if err := env.pg.DB.QueryRowContext(context.Background(), `SELECT host FROM platform_smtp_config`).Scan(&host); err != nil {
		t.Fatalf("read platform_smtp_config: %v", err)
	}
	if host != "smtp.saved.example" {
		t.Fatalf("saved host = %q, want the stored one left alone", host)
	}
	if logins, messages := env.smtp.Logins(), env.smtp.Messages(); len(logins) != 0 || len(messages) != 0 {
		t.Fatalf("logins = %v, messages = %d; want the new server never reached", logins, len(messages))
	}
}

// The stored search password is kept only for the engine it was saved for: a
// run that moves the engine to another URL under the same username asks for
// the password again, and saves nothing without it.
func TestDBSetupAsksForTheSearchPasswordWhenTheEngineMoves(t *testing.T) {
	env := startSetupEnv(t)
	if _, err := env.pg.DB.ExecContext(context.Background(),
		`INSERT INTO platform_search_config (engine, url, index_alias, username, password_encrypted)
		VALUES ('opensearch', 'https://search.example.com', 'publira-catalog', 'publira', 'enc:v1:k1:nonce:ciphertext')`,
	); err != nil {
		t.Fatalf("seed platform_search_config: %v", err)
	}

	var stderr bytes.Buffer
	args := append(env.everyFlag(t), "--non-interactive", "--generate-admin-password",
		"--engine", "opensearch", "--url", "https://search.elsewhere.example", "--search-username", "publira")
	code, _ := runSetup(t, pipedConsole("", &stderr), args...)
	if code != 2 || !strings.Contains(stderr.String(), "--search-password-file, --search-password-stdin, or --search-password-env is required") {
		t.Fatalf("exit code = %d, stderr = \n%s\nwant the search password asked for", code, stderr.String())
	}
	var url string
	if err := env.pg.DB.QueryRowContext(context.Background(), `SELECT url FROM platform_search_config`).Scan(&url); err != nil {
		t.Fatalf("read platform_search_config: %v", err)
	}
	if url != "https://search.example.com" {
		t.Fatalf("saved url = %q, want the stored one left alone", url)
	}
}

// An engine is tested before it is saved, so one that does not answer stops
// the run with nothing saved for it, and the search stays on sql.
func TestDBSetupRefusesASearchEngineThatFailsItsTest(t *testing.T) {
	env := startSetupEnv(t)
	var stderr bytes.Buffer
	args := append(env.everyFlag(t), "--non-interactive", "--generate-admin-password", "--engine", "opensearch", "--url", "http://"+testutil.UnreachableAddr(t))
	code, _ := runSetup(t, pipedConsole("", &stderr), args...)
	if code != 1 || !strings.Contains(stderr.String(), "SEARCH_TEST_UNREACHABLE") || !strings.Contains(stderr.String(), "nothing was saved") {
		t.Fatalf("exit code = %d, stderr = \n%s", code, stderr.String())
	}
	if got := countPlatformRows(t, env.pg, `SELECT count(*) FROM platform_search_config`); got != 0 {
		t.Fatalf("search settings rows = %d, want none", got)
	}
}
