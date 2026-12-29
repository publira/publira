package main

import (
	"bytes"
	"context"
	"log/slog"
	"strconv"
	"strings"
	"testing"

	"google.golang.org/protobuf/reflect/protoreflect"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/platformpolicy"
	publiraplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// policyCommand runs one policy command against the database
// PUBLIRA_PLATFORM_DB_URL names, and returns its exit code and what it printed.
func policyCommand(t *testing.T, args ...string) (code int, stdout, stderr string) {
	t.Helper()
	var out, errOut bytes.Buffer
	code = runGroup(t.Context(), &policyGroup, args, pipedConsole("", &errOut), &out)
	return code, out.String(), errOut.String()
}

func mustPolicyCommand(t *testing.T, args ...string) string {
	t.Helper()
	code, stdout, stderr := policyCommand(t, args...)
	if code != 0 {
		t.Fatalf("policy %s: exit code = %d\n%s", strings.Join(args, " "), code, stderr)
	}
	return stdout
}

func startPlatformDB(t *testing.T) *testutil.PostgresEnv {
	t.Helper()
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	t.Setenv("PUBLIRA_PLATFORM_DB_URL", pg.PlatformURL)
	return pg
}

func countPlatformRows(t *testing.T, pg *testutil.PostgresEnv, query string) int {
	t.Helper()
	var n int
	if err := pg.DB.QueryRowContext(context.Background(), query).Scan(&n); err != nil {
		t.Fatalf("%s: %v", query, err)
	}
	return n
}

func TestDBPolicyShowPrintsTheBuiltInDefaultsWhenNothingIsSaved(t *testing.T) {
	startPlatformDB(t)

	show := mustPolicyCommand(t, "show")
	if first, _, _ := strings.Cut(show, "\n"); first != "No platform policy is saved, so these built-in defaults apply" {
		t.Fatalf("show's first line = %q, want the built-in defaults marked as such", first)
	}
	defaults := platformpolicy.Defaults()
	if got, want := showLine(t, show, "Password verifications"), perMinute(defaults.PasswordVerification); got != want {
		t.Fatalf("show's password verifications = %q, want the built-in %q", got, want)
	}
	if got, want := showLine(t, show, "Sign-in attempts per address"), perMinute(defaults.LoginAttemptsPerAccount); got != want {
		t.Fatalf("show's sign-in attempts per address = %q, want the built-in %q", got, want)
	}
	if got, want := showLine(t, show, "Failed sign-ins per source"), perHour(defaults.LoginAttemptsPerSource); got != want {
		t.Fatalf("show's failed sign-ins per source = %q, want the built-in %q", got, want)
	}
	if got := showLine(t, show, "  Duplicate comment window"); got != "10 minutes" {
		t.Fatalf("show's duplicate comment window = %q, want the built-in 10 minutes", got)
	}
	if got := showLine(t, show, "Tenants may issue coins"); got != "no" {
		t.Fatalf("show's tenant coin allowance = %q, want the built-in no", got)
	}
	if strings.Contains(show, "Revision:") {
		t.Fatalf("show printed a revision with nothing saved:\n%s", show)
	}
}

// A running server rereads the row within platformpolicy.CacheTTL; a resolver
// with no TTL shows what that reread finds, on the public API's own role.
func TestDBPolicySetReachesARunningServer(t *testing.T) {
	pg := startPlatformDB(t)
	ctx := context.Background()
	server := platformpolicy.NewResolver(dbmodels.New(pg.OpenPublicDB(t)), 0, slog.Default())

	got := mustPolicyCommand(t, "set", "--comment-post-per-minute", "3", "--mfa-required-for-tenant-admin", "--mfa-required-for-platform-operator", "--tenant-coins-allowed")
	if want := "Saved the platform policy, revision 1. Running servers apply it within 10s.\n"; got != want {
		t.Fatalf("set = %q, want %q", got, want)
	}
	want := platformpolicy.Defaults()
	want.Community.CommentPost.PerMinute = 3
	want.MFARequiredForTenantAdmin = true
	want.MFARequiredForPlatformOperator = true
	want.TenantCoinsAllowed = true
	if got, err := server.Policy(ctx); err != nil || got != want {
		t.Fatalf("the server's policy after set = %+v, %v; want %+v", got, err, want)
	}

	// A flag not given keeps what the last save stored rather than the
	// built-in default.
	mustPolicyCommand(t, "set", "--comment-post-per-day", "40", "--mfa-required-for-tenant-admin=false", "--tenant-coins-allowed=false")
	want.Community.CommentPost.PerDay = 40
	want.MFARequiredForTenantAdmin = false
	want.TenantCoinsAllowed = false
	if got, err := server.Policy(ctx); err != nil || got != want {
		t.Fatalf("the server's policy after a second set = %+v, %v; want %+v", got, err, want)
	}

	show := mustPolicyCommand(t, "show")
	if strings.HasPrefix(show, "No platform policy is saved") {
		t.Fatalf("show marked a saved policy as the built-in defaults:\n%s", show)
	}
	if got := showLine(t, show, "  Comment posts"); got != "3 per minute, 40 per day" {
		t.Fatalf("show's comment posts = %q", got)
	}
	if got := showLine(t, show, "MFA required for platform operators"); got != "yes" {
		t.Fatalf("show's platform operator MFA = %q, want the yes the first set stored", got)
	}
	if got := showLine(t, show, "Tenants may issue coins"); got != "no" {
		t.Fatalf("show's tenant coin allowance = %q, want the no the second set stored", got)
	}
	if got := showLine(t, show, "Revision"); got != "2" {
		t.Fatalf("show's revision = %q, want 2", got)
	}
	if got := countPlatformRows(t, pg,
		`SELECT COUNT(*) FROM platform_audit_logs WHERE action = 'platform_policy_updated' AND actor_role = 'system' AND actor_platform_user_id IS NULL`,
	); got != 2 {
		t.Fatalf("platform_policy_updated entries under the system actor = %d, want 2", got)
	}
}

// Every numeric flag refused on its own names itself, through the field the
// Connect handler names as well.
func TestDBPolicySetNamesTheFlagOfARefusedValue(t *testing.T) {
	pg := startPlatformDB(t)

	for _, field := range policyFlags {
		t.Run(field.flag, func(t *testing.T) {
			code, stdout, stderr := policyCommand(t, "set", "--"+field.flag, "0")
			if code != 1 {
				t.Fatalf("exit code = %d, want 1\n%s", code, stderr)
			}
			if want := "publiractl: --" + field.flag + ": " + field.field + " must"; !strings.HasPrefix(stderr, want) {
				t.Fatalf("stderr = %q, want it to begin %q", stderr, want)
			}
			if stdout != "" {
				t.Fatalf("stdout = %q, want nothing", stdout)
			}
		})
	}
	if got := countPlatformRows(t, pg, `SELECT COUNT(*) FROM platform_policy_config`); got != 0 {
		t.Fatalf("platform_policy_config rows = %d, want the refused saves to write nothing", got)
	}
	if got := countPlatformRows(t, pg, `SELECT COUNT(*) FROM platform_audit_logs`); got != 0 {
		t.Fatalf("platform_audit_logs rows = %d, want nothing filed for a refused save", got)
	}
}

// The list URL is saved and cleared like any other value, and a URL the
// server could not read the list from is refused under its own flag.
func TestDBPolicySetSavesTheDisposableEmailDomainListURL(t *testing.T) {
	pg := startPlatformDB(t)
	ctx := context.Background()
	server := platformpolicy.NewResolver(dbmodels.New(pg.OpenPublicDB(t)), 0, slog.Default())

	if got := showLine(t, mustPolicyCommand(t, "show"), "Disposable email domain list"); got != "none" {
		t.Fatalf("show's list with nothing saved = %q, want none", got)
	}

	code, _, stderr := policyCommand(t, "set", "--disposable-email-domains-url", "file:///etc/disposable.conf")
	if want := "publiractl: --disposable-email-domains-url: "; code != 1 || !strings.HasPrefix(stderr, want) {
		t.Fatalf("set with a file URL = exit %d, %q; want exit 1 beginning %q", code, stderr, want)
	}

	const list = "https://lists.example.com/disposable.conf"
	mustPolicyCommand(t, "set", "--disposable-email-domains-url", list)
	if got, err := server.Policy(ctx); err != nil || got.DisposableEmailDomainsURL != list {
		t.Fatalf("the server's list after set = %q, %v; want %q", got.DisposableEmailDomainsURL, err, list)
	}
	if got := showLine(t, mustPolicyCommand(t, "show"), "Disposable email domain list"); got != list {
		t.Fatalf("show's list = %q, want %q", got, list)
	}

	mustPolicyCommand(t, "set", "--disposable-email-domains-url", "")
	if got, err := server.Policy(ctx); err != nil || got.DisposableEmailDomainsURL != "" {
		t.Fatalf("the server's list after clearing it = %q, %v; want none", got.DisposableEmailDomainsURL, err)
	}
}

// An install whose readers share one address raises a read limit along with
// the edge's, and a value the edge would still admit past is refused under its
// flag.
func TestDBPolicySetRaisesAnAnonymousReadLimit(t *testing.T) {
	pg := startPlatformDB(t)
	ctx := context.Background()
	server := platformpolicy.NewResolver(dbmodels.New(pg.OpenPublicDB(t)), 0, slog.Default())

	if got, want := showLine(t, mustPolicyCommand(t, "show"), "Anonymous searches per client"), perReadWindow(platformpolicy.Defaults().AnonymousReads.Search); got != want {
		t.Fatalf("show's searches with nothing saved = %q, want the built-in %q", got, want)
	}

	below := strconv.Itoa(platformpolicy.EdgeReadLimits().Search - 1)
	code, _, stderr := policyCommand(t, "set", "--anonymous-read-search-per-10-seconds", below)
	if want := "publiractl: --anonymous-read-search-per-10-seconds: anonymous_read_limits.search must be at least"; code != 1 || !strings.HasPrefix(stderr, want) {
		t.Fatalf("set below the edge = exit %d, %q; want exit 1 beginning %q", code, stderr, want)
	}

	mustPolicyCommand(t, "set", "--anonymous-read-search-per-10-seconds", "500", "--anonymous-read-images-per-10-seconds", "9000")
	want := platformpolicy.Defaults().AnonymousReads
	want.Search, want.Images = 500, 9000
	if got, err := server.Policy(ctx); err != nil || got.AnonymousReads != want {
		t.Fatalf("the server's read limits after set = %+v, %v; want %+v", got.AnonymousReads, err, want)
	}
	if got := showLine(t, mustPolicyCommand(t, "show"), "Anonymous searches per client"); got != "500 per 10 seconds" {
		t.Fatalf("show's searches = %q, want the 500 per 10 seconds saved", got)
	}
}

// With no flag there is nothing to change, and saving the values read would
// pin the built-in defaults as though an operator had chosen them.
func TestDBPolicySetWithNoFlagWritesNothing(t *testing.T) {
	pg := startPlatformDB(t)

	code, _, stderr := policyCommand(t, "set")
	if code != 1 || !strings.Contains(stderr, errNoPolicyFlag.Error()) {
		t.Fatalf("set with no flag = exit %d, %q; want exit 1 naming the missing flag", code, stderr)
	}
	if got := countPlatformRows(t, pg, `SELECT COUNT(*) FROM platform_policy_config`); got != 0 {
		t.Fatalf("platform_policy_config rows = %d, want 0", got)
	}
}

// messageLeaves are the paths of every scalar field of md, into the messages
// it holds.
func messageLeaves(md protoreflect.MessageDescriptor, prefix string) []string {
	var leaves []string
	fields := md.Fields()
	for i := range fields.Len() {
		fd := fields.Get(i)
		path := prefix + string(fd.Name())
		if fd.Kind() == protoreflect.MessageKind {
			leaves = append(leaves, messageLeaves(fd.Message(), path+".")...)
			continue
		}
		leaves = append(leaves, path)
	}
	return leaves
}

// A field added to the policy is one publiractl policy set has to be able to
// change as well.
func TestPolicyFlagsCoverEveryPolicyField(t *testing.T) {
	flags := map[string]bool{"mfa_required_for_tenant_admin": true, "mfa_required_for_platform_operator": true, "tenant_coins_allowed": true, platformpolicy.FieldDisposableEmailDomainsURL: true}
	for _, field := range policyFlags {
		flags[field.field] = true
	}
	for _, leaf := range messageLeaves((&publiraplatformv1.PlatformPolicy{}).ProtoReflect().Descriptor(), "") {
		if !flags[leaf] {
			t.Errorf("PlatformPolicy.%s has no policy set flag", leaf)
		}
	}
}
