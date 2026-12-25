package platformapi

import (
	"context"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/publira/publira/server/internal/platformconfig"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publirasplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publirasplatformv1connect"
	"github.com/publira/publira/server/internal/testutil"
)

// helpLinkPoliciesToSave is one policy of each mode, as a console would send
// them.
var helpLinkPoliciesToSave = []*publirasplatformv1.HelpLinkPolicy{
	{Mode: publirasplatformv1.HelpLinkMode_HELP_LINK_MODE_OFFICIAL},
	{Mode: publirasplatformv1.HelpLinkMode_HELP_LINK_MODE_CUSTOM, CustomBaseUrl: "https://docs.example.com/fork"},
	{Mode: publirasplatformv1.HelpLinkMode_HELP_LINK_MODE_CUSTOM, CustomBaseUrl: "/help"},
	{Mode: publirasplatformv1.HelpLinkMode_HELP_LINK_MODE_DISABLED},
}

func assertHelpLinkPolicy(t *testing.T, label string, got, want *publirasplatformv1.HelpLinkPolicy) {
	t.Helper()
	if got.GetMode() != want.GetMode() || got.GetCustomBaseUrl() != want.GetCustomBaseUrl() {
		t.Fatalf("%s help_link_policy = %v, want %v", label, got, want)
	}
}

func TestDBUpdatePlatformSettingsRoundTripsEveryHelpLinkMode(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	client := publirasplatformv1connect.NewPlatformSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	setup := publirasplatformv1connect.NewPlatformSetupServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	ctx := testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator))

	revision := seedPlatformSettings(t, client, operator, "UTC", "en")
	for _, policy := range helpLinkPoliciesToSave {
		saved, err := client.UpdatePlatformSettings(ctx, &publirasplatformv1.UpdatePlatformSettingsRequest{
			DefaultTimezone:  "UTC",
			DefaultLocale:    "en",
			ExpectedRevision: revision,
			HelpLinkPolicy:   policy,
		})
		if err != nil {
			t.Fatalf("UpdatePlatformSettings(%v): %v", policy, err)
		}
		revision = saved.GetSettings().GetRevision()
		assertHelpLinkPolicy(t, "saved", saved.GetSettings().GetHelpLinkPolicy(), policy)

		read, err := client.GetPlatformSettings(ctx, &publirasplatformv1.GetPlatformSettingsRequest{})
		if err != nil {
			t.Fatalf("GetPlatformSettings: %v", err)
		}
		assertHelpLinkPolicy(t, "read", read.GetSettings().GetHelpLinkPolicy(), policy)

		// The signed-out screens read the same policy without a session.
		status, err := setup.CheckSetupStatus(context.Background(), &publirasplatformv1.CheckSetupStatusRequest{})
		if err != nil {
			t.Fatalf("CheckSetupStatus: %v", err)
		}
		assertHelpLinkPolicy(t, "setup status", status.GetHelpLinkPolicy(), policy)
	}

	// The previous release's console saves without a policy, and leaves the
	// last one saved where it is.
	last := helpLinkPoliciesToSave[len(helpLinkPoliciesToSave)-1]
	saved, err := client.UpdatePlatformSettings(ctx, &publirasplatformv1.UpdatePlatformSettingsRequest{
		DefaultTimezone:  "Europe/Berlin",
		DefaultLocale:    "en",
		ExpectedRevision: revision,
	})
	if err != nil {
		t.Fatalf("UpdatePlatformSettings without a policy: %v", err)
	}
	assertHelpLinkPolicy(t, "saved without a policy", saved.GetSettings().GetHelpLinkPolicy(), last)
}

// A refused policy saves nothing else in the same request, and a save that
// loses the race to another writes none of its fields, the policy included.
func TestDBUpdatePlatformSettingsKeepsTheRowWholeAcrossARefusedOrLostSave(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	client := publirasplatformv1connect.NewPlatformSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	ctx := testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator))

	shared := seedPlatformSettings(t, client, operator, "UTC", "ja")

	_, err := client.UpdatePlatformSettings(ctx, &publirasplatformv1.UpdatePlatformSettingsRequest{
		DefaultTimezone:  "Europe/Berlin",
		DefaultLocale:    "en",
		ExpectedRevision: shared,
		HelpLinkPolicy: &publirasplatformv1.HelpLinkPolicy{
			Mode:          publirasplatformv1.HelpLinkMode_HELP_LINK_MODE_CUSTOM,
			CustomBaseUrl: "//evil.example",
		},
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("UpdatePlatformSettings code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}
	assertFieldViolation(t, err, platformconfig.FieldHelpLinkBaseURL)
	if got := platformConfigRevision(t, pg); got != shared {
		t.Fatalf("platform_config.revision after a refused save = %d, want %d", got, shared)
	}

	// One session saves a policy, the other a time zone, both from `shared`.
	requests := []*publirasplatformv1.UpdatePlatformSettingsRequest{
		{
			DefaultTimezone:  "UTC",
			DefaultLocale:    "ja",
			ExpectedRevision: shared,
			HelpLinkPolicy:   &publirasplatformv1.HelpLinkPolicy{Mode: publirasplatformv1.HelpLinkMode_HELP_LINK_MODE_DISABLED},
		},
		{DefaultTimezone: "Europe/Berlin", DefaultLocale: "ja", ExpectedRevision: shared},
	}
	// One request waits on the other's row lock, so both carry a deadline.
	raceCtx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	type outcome struct {
		settings *publirasplatformv1.PlatformSettings
		err      error
	}
	outcomes := make(chan outcome, len(requests))
	var wg sync.WaitGroup
	for _, req := range requests {
		wg.Go(func() {
			// A context of its own per call: connect resets the CallInfo a
			// client context carries at the start of every call, so two calls
			// sharing ctx would write its header maps at once.
			resp, err := client.UpdatePlatformSettings(testutil.WithBearer(raceCtx, issueDBIntegrationToken(operator)), req)
			outcomes <- outcome{settings: resp.GetSettings(), err: err}
		})
	}
	wg.Wait()
	close(outcomes)

	var winner *publirasplatformv1.PlatformSettings
	for result := range outcomes {
		if result.err == nil {
			if winner != nil {
				t.Fatal("both saves succeeded, want exactly one to apply")
			}
			winner = result.settings
			continue
		}
		if connect.CodeOf(result.err) != connect.CodeFailedPrecondition {
			t.Fatalf("losing UpdatePlatformSettings code = %v, want failed_precondition (err=%v)", connect.CodeOf(result.err), result.err)
		}
	}
	if winner == nil {
		t.Fatal("both saves failed, want exactly one to apply")
	}

	read, err := client.GetPlatformSettings(ctx, &publirasplatformv1.GetPlatformSettingsRequest{})
	if err != nil {
		t.Fatalf("GetPlatformSettings: %v", err)
	}
	if read.GetSettings().GetDefaultTimezone() != winner.GetDefaultTimezone() {
		t.Fatalf("default_timezone = %q, want the winner's %q", read.GetSettings().GetDefaultTimezone(), winner.GetDefaultTimezone())
	}
	assertHelpLinkPolicy(t, "stored", read.GetSettings().GetHelpLinkPolicy(), winner.GetHelpLinkPolicy())
}

func TestDBInitialSetupSavesTheChosenHelpLinkPolicy(t *testing.T) {
	t.Parallel()

	for _, policy := range helpLinkPoliciesToSave {
		t.Run(policy.GetMode().String()+" "+policy.GetCustomBaseUrl(), func(t *testing.T) {
			t.Parallel()

			ts, _ := newSetupEnv(t)
			setup := publirasplatformv1connect.NewPlatformSetupServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

			if _, err := setup.CreateInitialUser(withSetupToken(context.Background()), &publirasplatformv1.CreateInitialUserRequest{
				Name:           "Initial Admin",
				Email:          "initial-admin@example.com",
				Password:       "initial-admin-password",
				DefaultLocale:  "en",
				HelpLinkPolicy: policy,
			}); err != nil {
				t.Fatalf("CreateInitialUser: %v", err)
			}

			status, err := setup.CheckSetupStatus(context.Background(), &publirasplatformv1.CheckSetupStatusRequest{})
			if err != nil {
				t.Fatalf("CheckSetupStatus: %v", err)
			}
			assertHelpLinkPolicy(t, "setup status", status.GetHelpLinkPolicy(), policy)
		})
	}
}

// Before setup the signed-out screens are told nothing was chosen, which the
// console keeps apart from a platform that chose the official documentation.
// A platform set up with no policy, as by the previous release's console or
// by a setup that names none, links to the official documentation.
func TestDBSetupStatusTellsAnUnsetPlatformFromTheOfficialDefault(t *testing.T) {
	t.Parallel()

	ts, pg := newSetupEnv(t)
	setup := publirasplatformv1connect.NewPlatformSetupServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	before, err := setup.CheckSetupStatus(context.Background(), &publirasplatformv1.CheckSetupStatusRequest{})
	if err != nil {
		t.Fatalf("CheckSetupStatus before setup: %v", err)
	}
	if before.GetSetupCompleted() || before.HelpLinkPolicy != nil {
		t.Fatalf("before setup: setup_completed = %v, help_link_policy = %v; want false and absent", before.GetSetupCompleted(), before.HelpLinkPolicy)
	}

	if _, err := setup.CreateInitialUser(withSetupToken(context.Background()), &publirasplatformv1.CreateInitialUserRequest{
		Name:          "Initial Admin",
		Email:         "initial-admin@example.com",
		Password:      "initial-admin-password",
		DefaultLocale: "en",
	}); err != nil {
		t.Fatalf("CreateInitialUser: %v", err)
	}

	after, err := setup.CheckSetupStatus(context.Background(), &publirasplatformv1.CheckSetupStatusRequest{})
	if err != nil {
		t.Fatalf("CheckSetupStatus after setup: %v", err)
	}
	if !after.GetSetupCompleted() {
		t.Fatal("setup_completed = false after setup, want true")
	}
	assertHelpLinkPolicy(t, "after setup", after.GetHelpLinkPolicy(), &publirasplatformv1.HelpLinkPolicy{Mode: publirasplatformv1.HelpLinkMode_HELP_LINK_MODE_OFFICIAL})
	if got := countRows(t, pg, `SELECT COUNT(*) FROM platform_config WHERE help_link_mode = 'official' AND help_link_base_url IS NULL`); got != 1 {
		t.Fatalf("platform_config rows with the official mode and no base = %d, want 1", got)
	}
}

// A settings row written the way the previous release writes it, naming
// neither column, is a platform that chose nothing, and links to the official
// documentation.
func TestDBSettingsRowFromThePreviousReleaseAnswersTheOfficialMode(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	client := publirasplatformv1connect.NewPlatformSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO platform_config (singleton, default_timezone, default_locale, default_currency, updated_at)
		VALUES (TRUE, 'UTC', 'en', 'USD', NOW())
	`); err != nil {
		t.Fatalf("seed platform_config: %v", err)
	}

	read, err := client.GetPlatformSettings(testutil.WithBearer(ctx, issueDBIntegrationToken(operator)), &publirasplatformv1.GetPlatformSettingsRequest{})
	if err != nil {
		t.Fatalf("GetPlatformSettings: %v", err)
	}
	assertHelpLinkPolicy(t, "read", read.GetSettings().GetHelpLinkPolicy(), &publirasplatformv1.HelpLinkPolicy{Mode: publirasplatformv1.HelpLinkMode_HELP_LINK_MODE_OFFICIAL})
}

// The row cannot hold a custom mode without a base, or a base beside another
// mode, whoever writes it.
func TestDBPlatformConfigRefusesAHelpLinkBaseThatDoesNotMatchTheMode(t *testing.T) {
	t.Parallel()

	_, pg := newDBIntegrationEnv(t)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO platform_config (singleton, default_timezone, default_locale)
		VALUES (TRUE, 'UTC', 'en')
	`); err != nil {
		t.Fatalf("seed platform_config: %v", err)
	}

	for _, statement := range []string{
		`UPDATE platform_config SET help_link_mode = 'custom'`,
		`UPDATE platform_config SET help_link_mode = 'custom', help_link_base_url = '  '`,
		`UPDATE platform_config SET help_link_base_url = '/help'`,
		`UPDATE platform_config SET help_link_mode = 'disabled', help_link_base_url = '/help'`,
		`UPDATE platform_config SET help_link_mode = 'external'`,
	} {
		if _, err := pg.DB.ExecContext(ctx, statement); err == nil {
			t.Fatalf("%s succeeded, want a check violation", statement)
		}
	}
}
