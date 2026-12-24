package platformapi

import (
	"context"
	"strings"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/publira/publira/server/internal/platformsignin"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publirasplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publirasplatformv1connect"
	"github.com/publira/publira/server/internal/testutil"
)

func TestDBPlatformSignInSettings(t *testing.T) {
	t.Parallel()

	const (
		replace = publirasplatformv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE
		secret  = "GOCSPX-abcdefghijklmnopqrstuvwxyz12"
	)
	env := newStepUpEnv(t)
	client := publirasplatformv1connect.NewPlatformSignInSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(env.server.Client(), env.server.URL)))
	save := func(req *publirasplatformv1.UpdatePlatformSignInSettingsRequest) (*publirasplatformv1.PlatformSignInSettings, error) {
		resp, err := client.UpdatePlatformSignInSettings(env.session(), req)
		return resp.GetSettings(), err
	}
	mustSave := func(req *publirasplatformv1.UpdatePlatformSignInSettingsRequest) *publirasplatformv1.PlatformSignInSettings {
		t.Helper()
		settings, err := save(req)
		if err != nil {
			t.Fatalf("UpdatePlatformSignInSettings: %v", err)
		}
		return settings
	}

	registered := mustSave(&publirasplatformv1.UpdatePlatformSignInSettingsRequest{
		Google: &publirasplatformv1.PlatformGoogleSignInClientUpdate{ClientId: consoleGoogleClientID, ClientSecretUpdateMode: replace, ClientSecret: secret},
	})
	if registered.Revision != 1 || registered.Google.ClientId != consoleGoogleClientID || !registered.Google.HasClientSecret || strings.Contains(registered.Google.ClientSecretHint, "GOCSPX-abc") {
		t.Fatalf("settings = %+v, want the Google client with its secret masked", registered)
	}
	if stored := platformScalar(t, env.pg, "SELECT google_client_secret_encrypted FROM platform_sign_in_config"); strings.Contains(stored, secret) {
		t.Fatal("the client secret is stored in plaintext")
	}

	// The Microsoft client is saved beside the Google one, which the request
	// does not name.
	both := mustSave(&publirasplatformv1.UpdatePlatformSignInSettingsRequest{
		Microsoft:        &publirasplatformv1.PlatformMicrosoftSignInClientUpdate{ClientId: strings.ToUpper(consoleMicrosoftClientID), DirectoryId: strings.ToUpper(consoleDirectoryID)},
		ExpectedRevision: 1,
	})
	if both.Revision != 2 || both.Google.ClientId != consoleGoogleClientID || both.Microsoft.ClientId != consoleMicrosoftClientID || both.Microsoft.DirectoryId != consoleDirectoryID {
		t.Fatalf("settings = %+v, want both clients", both)
	}

	// The same secret again changes nothing, and files nothing.
	again := mustSave(&publirasplatformv1.UpdatePlatformSignInSettingsRequest{
		Google:           &publirasplatformv1.PlatformGoogleSignInClientUpdate{ClientId: consoleGoogleClientID, ClientSecretUpdateMode: replace, ClientSecret: secret},
		ExpectedRevision: 2,
	})
	if again.Revision != 2 {
		t.Fatalf("revision after an unchanged save = %d, want 2", again.Revision)
	}

	for name, tc := range map[string]struct {
		req  *publirasplatformv1.UpdatePlatformSignInSettingsRequest
		code connect.Code
	}{
		"a stale revision": {&publirasplatformv1.UpdatePlatformSignInSettingsRequest{
			Google: &publirasplatformv1.PlatformGoogleSignInClientUpdate{}, ExpectedRevision: 1,
		}, connect.CodeFailedPrecondition},
		"no client": {&publirasplatformv1.UpdatePlatformSignInSettingsRequest{ExpectedRevision: 2}, connect.CodeInvalidArgument},
		"a secret kept for another client": {&publirasplatformv1.UpdatePlatformSignInSettingsRequest{
			Google: &publirasplatformv1.PlatformGoogleSignInClientUpdate{ClientId: "999-other.apps.googleusercontent.com"}, ExpectedRevision: 2,
		}, connect.CodeInvalidArgument},
		"a malformed Google client ID": {&publirasplatformv1.UpdatePlatformSignInSettingsRequest{
			Google: &publirasplatformv1.PlatformGoogleSignInClientUpdate{ClientId: "console"}, ExpectedRevision: 2,
		}, connect.CodeInvalidArgument},
		"a Microsoft client without a directory": {&publirasplatformv1.UpdatePlatformSignInSettingsRequest{
			Microsoft: &publirasplatformv1.PlatformMicrosoftSignInClientUpdate{ClientId: consoleMicrosoftClientID}, ExpectedRevision: 2,
		}, connect.CodeInvalidArgument},
		"a directory every account belongs to": {&publirasplatformv1.UpdatePlatformSignInSettingsRequest{
			Microsoft: &publirasplatformv1.PlatformMicrosoftSignInClientUpdate{ClientId: consoleMicrosoftClientID, DirectoryId: "common"}, ExpectedRevision: 2,
		}, connect.CodeInvalidArgument},
	} {
		_, err := save(tc.req)
		assertCode(t, "saving "+name, err, tc.code)
	}

	removed := mustSave(&publirasplatformv1.UpdatePlatformSignInSettingsRequest{
		Google:           &publirasplatformv1.PlatformGoogleSignInClientUpdate{},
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
	read, err := client.GetPlatformSignInSettings(testutil.WithBearer(context.Background(), issueDBIntegrationToken(auditor)), &publirasplatformv1.GetPlatformSignInSettingsRequest{})
	if err != nil || read.Settings.Microsoft.ClientId != consoleMicrosoftClientID {
		t.Fatalf("GetPlatformSignInSettings as an auditor = %+v, %v", read, err)
	}
}

// The clients decide whose tokens sign operators in, so a session alone does
// not change them.
func TestDBUpdatePlatformSignInSettingsAsksForAReauthentication(t *testing.T) {
	t.Parallel()

	env := newStepUpEnv(t)
	client := publirasplatformv1connect.NewPlatformSignInSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(sessionOnlyClient(env.server), env.server.URL)))
	_, err := client.UpdatePlatformSignInSettings(env.session(), &publirasplatformv1.UpdatePlatformSignInSettingsRequest{
		Google: &publirasplatformv1.PlatformGoogleSignInClientUpdate{ClientId: consoleGoogleClientID},
	})
	assertReauthenticationRequired(t, err, "UpdatePlatformSignInSettings on a session alone")
}
