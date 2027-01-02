package platformapi

import (
	"context"
	"strings"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/publira/publira/server/internal/platformsignin"
	publiraplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publiraplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publiraplatformv1connect"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/testutil"
)

func TestDBPlatformSignInSettings(t *testing.T) {
	t.Parallel()

	const (
		replace = publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE
		secret  = "GOCSPX-abcdefghijklmnopqrstuvwxyz12"
	)
	env := newStepUpEnv(t)
	client := publiraplatformv1connect.NewPlatformSignInSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(env.server.Client(), env.server.URL)))
	save := func(req *publiraplatformv1.UpdatePlatformSignInSettingsRequest) (*publiraplatformv1.PlatformSignInSettings, error) {
		resp, err := client.UpdatePlatformSignInSettings(env.session(), req)
		return resp.GetSettings(), err
	}
	mustSave := func(req *publiraplatformv1.UpdatePlatformSignInSettingsRequest) *publiraplatformv1.PlatformSignInSettings {
		t.Helper()
		settings, err := save(req)
		if err != nil {
			t.Fatalf("UpdatePlatformSignInSettings: %v", err)
		}
		return settings
	}

	registered := mustSave(&publiraplatformv1.UpdatePlatformSignInSettingsRequest{
		Google: &publiraplatformv1.PlatformGoogleSignInClientUpdate{ClientId: consoleGoogleClientID, ClientSecretUpdateMode: replace, ClientSecret: secret},
	})
	if registered.Revision != 1 || registered.Google.ClientId != consoleGoogleClientID || !registered.Google.HasClientSecret || strings.Contains(registered.Google.ClientSecretHint, "GOCSPX-abc") {
		t.Fatalf("settings = %+v, want the Google client with its secret masked", registered)
	}
	if stored := platformScalar(t, env.pg, "SELECT google_client_secret_encrypted FROM platform_sign_in_config"); strings.Contains(stored, secret) {
		t.Fatal("the client secret is stored in plaintext")
	}

	// The Microsoft client is saved beside the Google one, which the request
	// does not name.
	both := mustSave(&publiraplatformv1.UpdatePlatformSignInSettingsRequest{
		Microsoft:        &publiraplatformv1.PlatformMicrosoftSignInClientUpdate{ClientId: strings.ToUpper(consoleMicrosoftClientID), DirectoryId: strings.ToUpper(consoleDirectoryID)},
		ExpectedRevision: 1,
	})
	if both.Revision != 2 || both.Google.ClientId != consoleGoogleClientID || both.Microsoft.ClientId != consoleMicrosoftClientID || both.Microsoft.DirectoryId != consoleDirectoryID {
		t.Fatalf("settings = %+v, want both clients", both)
	}

	// The same secret again changes nothing, and files nothing.
	again := mustSave(&publiraplatformv1.UpdatePlatformSignInSettingsRequest{
		Google:           &publiraplatformv1.PlatformGoogleSignInClientUpdate{ClientId: consoleGoogleClientID, ClientSecretUpdateMode: replace, ClientSecret: secret},
		ExpectedRevision: 2,
	})
	if again.Revision != 2 {
		t.Fatalf("revision after an unchanged save = %d, want 2", again.Revision)
	}

	for name, tc := range map[string]struct {
		req  *publiraplatformv1.UpdatePlatformSignInSettingsRequest
		code connect.Code
	}{
		"a stale revision": {&publiraplatformv1.UpdatePlatformSignInSettingsRequest{
			Google: &publiraplatformv1.PlatformGoogleSignInClientUpdate{}, ExpectedRevision: 1,
		}, connect.CodeFailedPrecondition},
		"no client": {&publiraplatformv1.UpdatePlatformSignInSettingsRequest{ExpectedRevision: 2}, connect.CodeInvalidArgument},
		"a secret kept for another client": {&publiraplatformv1.UpdatePlatformSignInSettingsRequest{
			Google: &publiraplatformv1.PlatformGoogleSignInClientUpdate{ClientId: "999-other.apps.googleusercontent.com"}, ExpectedRevision: 2,
		}, connect.CodeInvalidArgument},
		"a malformed Google client ID": {&publiraplatformv1.UpdatePlatformSignInSettingsRequest{
			Google: &publiraplatformv1.PlatformGoogleSignInClientUpdate{ClientId: "console"}, ExpectedRevision: 2,
		}, connect.CodeInvalidArgument},
		"a Microsoft client without a directory": {&publiraplatformv1.UpdatePlatformSignInSettingsRequest{
			Microsoft: &publiraplatformv1.PlatformMicrosoftSignInClientUpdate{ClientId: consoleMicrosoftClientID}, ExpectedRevision: 2,
		}, connect.CodeInvalidArgument},
		"a directory every account belongs to": {&publiraplatformv1.UpdatePlatformSignInSettingsRequest{
			Microsoft: &publiraplatformv1.PlatformMicrosoftSignInClientUpdate{ClientId: consoleMicrosoftClientID, DirectoryId: "common"}, ExpectedRevision: 2,
		}, connect.CodeInvalidArgument},
	} {
		_, err := save(tc.req)
		assertCode(t, "saving "+name, err, tc.code)
	}

	removed := mustSave(&publiraplatformv1.UpdatePlatformSignInSettingsRequest{
		Google:           &publiraplatformv1.PlatformGoogleSignInClientUpdate{},
		ExpectedRevision: 2,
	})
	if removed.Google.ClientId != "" || removed.Google.HasClientSecret || removed.Microsoft.ClientId != consoleMicrosoftClientID {
		t.Fatalf("settings = %+v, want the Google client gone with its secret", removed)
	}

	for _, reason := range []string{"google=registered", "microsoft=registered", "google=removed"} {
		if got := countRows(t, env.pg, "SELECT count(*) FROM platform_audit_logs WHERE action = $1 AND reason = $2 AND actor_platform_user_id = $3",
			platformsignin.ActionSettingsUpdated, reason, env.operator.ID); got != 1 {
			t.Errorf("entries saying %q = %d, want 1", reason, got)
		}
	}
	if got := countRows(t, env.pg, "SELECT count(*) FROM platform_audit_logs WHERE action = $1", platformsignin.ActionSettingsUpdated); got != 3 {
		t.Errorf("entries = %d, want one for each of the 3 changes", got)
	}

	auditor := env.pg.SeedPlatformAuditor(t, "PLATAUDIT001", "auditor@example.com", "Auditor")
	read, err := client.GetPlatformSignInSettings(testutil.WithBearer(context.Background(), issueDBIntegrationToken(auditor)), &publiraplatformv1.GetPlatformSignInSettingsRequest{})
	if err != nil || read.Settings.Microsoft.ClientId != consoleMicrosoftClientID {
		t.Fatalf("GetPlatformSignInSettings as an auditor = %+v, %v", read, err)
	}
}

// The password sign-in is off only beside a client, whichever of the two a save
// changes, and each turn of it has an entry of its own.
func TestDBPlatformPasswordSignInSwitch(t *testing.T) {
	t.Parallel()

	env := newStepUpEnv(t)
	client := publiraplatformv1connect.NewPlatformSignInSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(env.server.Client(), env.server.URL)))
	off, on := new(bool), new(bool)
	*off = true
	google := &publiraplatformv1.PlatformGoogleSignInClientUpdate{ClientId: consoleGoogleClientID}
	microsoft := &publiraplatformv1.PlatformMicrosoftSignInClientUpdate{ClientId: consoleMicrosoftClientID, DirectoryId: consoleDirectoryID}
	noGoogle, noMicrosoft := &publiraplatformv1.PlatformGoogleSignInClientUpdate{}, &publiraplatformv1.PlatformMicrosoftSignInClientUpdate{}

	revision := int64(0)
	for _, step := range []struct {
		name    string
		req     *publiraplatformv1.UpdatePlatformSignInSettingsRequest
		refused bool
		wantOff bool
	}{
		{name: "turn it off with nothing saved", req: &publiraplatformv1.UpdatePlatformSignInSettingsRequest{PasswordSignInDisabled: off}, refused: true},
		{name: "register a client and turn it off at once", req: &publiraplatformv1.UpdatePlatformSignInSettingsRequest{Google: google, PasswordSignInDisabled: off}, wantOff: true},
		{name: "remove the last client", req: &publiraplatformv1.UpdatePlatformSignInSettingsRequest{Google: noGoogle}, refused: true},
		{name: "replace the last client with the other provider's", req: &publiraplatformv1.UpdatePlatformSignInSettingsRequest{Google: noGoogle, Microsoft: microsoft}, wantOff: true},
		{name: "remove the last client of the other provider", req: &publiraplatformv1.UpdatePlatformSignInSettingsRequest{Microsoft: noMicrosoft}, refused: true},
		{name: "turn it on", req: &publiraplatformv1.UpdatePlatformSignInSettingsRequest{PasswordSignInDisabled: on}},
		{name: "remove the last client while it is on", req: &publiraplatformv1.UpdatePlatformSignInSettingsRequest{Microsoft: noMicrosoft}},
		{name: "turn it off with both clients removed", req: &publiraplatformv1.UpdatePlatformSignInSettingsRequest{PasswordSignInDisabled: off}, refused: true},
	} {
		step.req.ExpectedRevision = revision
		resp, err := client.UpdatePlatformSignInSettings(env.session(), step.req)
		if step.refused {
			assertReason(t, step.name, err, rpcerrors.ReasonSignInClientRequired)
			continue
		}
		if err != nil {
			t.Fatalf("%s: %v", step.name, err)
		}
		if resp.Settings.PasswordSignInDisabled != step.wantOff {
			t.Fatalf("%s: password_sign_in_disabled = %t, want %t", step.name, resp.Settings.PasswordSignInDisabled, step.wantOff)
		}
		revision = resp.Settings.Revision
	}

	for action, want := range map[string]int{
		platformsignin.ActionPasswordDisabled: 1,
		platformsignin.ActionPasswordEnabled:  1,
		platformsignin.ActionSettingsUpdated:  3,
	} {
		if got := countRows(t, env.pg, "SELECT count(*) FROM platform_audit_logs WHERE action = $1 AND actor_platform_user_id = $2", action, env.operator.ID); got != want {
			t.Errorf("%s entries = %d, want %d", action, got, want)
		}
	}
}

// A provider's own second factor is accepted only beside a client, whichever of
// the two a save changes, and each turn of it has an entry of its own.
func TestDBPlatformProviderMfaAcceptedSwitch(t *testing.T) {
	t.Parallel()

	env := newStepUpEnv(t)
	client := publiraplatformv1connect.NewPlatformSignInSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(env.server.Client(), env.server.URL)))
	on, off := new(bool), new(bool)
	*on = true
	google, noGoogle := &publiraplatformv1.PlatformGoogleSignInClientUpdate{ClientId: consoleGoogleClientID}, &publiraplatformv1.PlatformGoogleSignInClientUpdate{}

	revision := int64(0)
	for _, step := range []struct {
		name    string
		req     *publiraplatformv1.UpdatePlatformSignInSettingsRequest
		refused bool
		wantOn  bool
	}{
		{name: "turn it on with nothing saved", req: &publiraplatformv1.UpdatePlatformSignInSettingsRequest{ProviderMfaAccepted: on}, refused: true},
		{name: "register a client and turn it on at once", req: &publiraplatformv1.UpdatePlatformSignInSettingsRequest{Google: google, ProviderMfaAccepted: on}, wantOn: true},
		{name: "remove the last client", req: &publiraplatformv1.UpdatePlatformSignInSettingsRequest{Google: noGoogle}, refused: true},
		{name: "turn the password sign-in off", req: &publiraplatformv1.UpdatePlatformSignInSettingsRequest{PasswordSignInDisabled: on}, wantOn: true},
		{name: "turn the password sign-in on", req: &publiraplatformv1.UpdatePlatformSignInSettingsRequest{PasswordSignInDisabled: off}, wantOn: true},
		{name: "remove the last client and turn it off at once", req: &publiraplatformv1.UpdatePlatformSignInSettingsRequest{Google: noGoogle, ProviderMfaAccepted: off}},
	} {
		step.req.ExpectedRevision = revision
		resp, err := client.UpdatePlatformSignInSettings(env.session(), step.req)
		if step.refused {
			assertReason(t, step.name, err, rpcerrors.ReasonProviderMfaClientRequired)
			continue
		}
		if err != nil {
			t.Fatalf("%s: %v", step.name, err)
		}
		if resp.Settings.ProviderMfaAccepted != step.wantOn {
			t.Fatalf("%s: provider_mfa_accepted = %t, want %t", step.name, resp.Settings.ProviderMfaAccepted, step.wantOn)
		}
		revision = resp.Settings.Revision
	}

	for _, action := range []string{platformsignin.ActionProviderMfaAccepted, platformsignin.ActionProviderMfaNotAccepted} {
		if got := countRows(t, env.pg, "SELECT count(*) FROM platform_audit_logs WHERE action = $1 AND actor_platform_user_id = $2", action, env.operator.ID); got != 1 {
			t.Errorf("%s entries = %d, want 1", action, got)
		}
	}
}

// The clients decide whose tokens sign operators in, so a session alone does
// not change them.
func TestDBUpdatePlatformSignInSettingsAsksForAReauthentication(t *testing.T) {
	t.Parallel()

	env := newStepUpEnv(t)
	client := publiraplatformv1connect.NewPlatformSignInSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(sessionOnlyClient(env.server), env.server.URL)))
	_, err := client.UpdatePlatformSignInSettings(env.session(), &publiraplatformv1.UpdatePlatformSignInSettingsRequest{
		Google: &publiraplatformv1.PlatformGoogleSignInClientUpdate{ClientId: consoleGoogleClientID},
	})
	assertReauthenticationRequired(t, err, "UpdatePlatformSignInSettings on a session alone")
}
