package platformapi

import (
	"context"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/publira/publira/server/internal/platformconfig"
	publiraplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publiraplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publiraplatformv1connect"
	"github.com/publira/publira/server/internal/testutil"
)

func TestDBUpdatePlatformSettingsSavesKeepsAndClearsTheConsoleName(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	httpClient := connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL))
	client := publiraplatformv1connect.NewPlatformSettingsServiceClient(httpClient)
	setup := publiraplatformv1connect.NewPlatformSetupServiceClient(httpClient)
	ctx := testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator))

	revision := seedPlatformSettings(t, client, operator, "UTC", "en")
	given := func(name string) *string { return &name }
	for _, tc := range []struct {
		name     string
		timezone string
		given    *string
		want     string
	}{
		{name: "none was ever saved", timezone: "Europe/Berlin", want: ""},
		{name: "saved without the space around it", timezone: "Europe/Berlin", given: given(" Aoto Backstage "), want: "Aoto Backstage"},
		// The previous release's console sends no such field.
		{name: "absent keeps it", timezone: "UTC", want: "Aoto Backstage"},
		{name: "empty clears it", timezone: "UTC", given: given(""), want: ""},
	} {
		saved, err := client.UpdatePlatformSettings(ctx, &publiraplatformv1.UpdatePlatformSettingsRequest{
			DefaultTimezone:  tc.timezone,
			DefaultLocale:    "en",
			ExpectedRevision: revision,
			ConsoleName:      tc.given,
		})
		if err != nil {
			t.Fatalf("%s: UpdatePlatformSettings: %v", tc.name, err)
		}
		if got := saved.GetSettings().GetRevision(); got != revision+1 {
			t.Fatalf("%s: revision = %d, want %d", tc.name, got, revision+1)
		}
		revision = saved.GetSettings().GetRevision()
		read, err := client.GetPlatformSettings(ctx, &publiraplatformv1.GetPlatformSettingsRequest{})
		if err != nil {
			t.Fatalf("%s: GetPlatformSettings: %v", tc.name, err)
		}
		// The signed-out screens read the same name without a session.
		status, err := setup.CheckSetupStatus(context.Background(), &publiraplatformv1.CheckSetupStatusRequest{})
		if err != nil {
			t.Fatalf("%s: CheckSetupStatus: %v", tc.name, err)
		}
		for answer, got := range map[string]string{
			"saved":        saved.GetSettings().GetConsoleName(),
			"read":         read.GetSettings().GetConsoleName(),
			"setup status": status.GetConsoleName(),
		} {
			if got != tc.want {
				t.Fatalf("%s: %s console_name = %q, want %q", tc.name, answer, got, tc.want)
			}
		}
	}
}

// A refused name saves nothing else in the same request.
func TestDBUpdatePlatformSettingsRefusesAConsoleNameWithALineBreak(t *testing.T) {
	t.Parallel()

	ts, pg := newDBIntegrationEnv(t)
	operator := pg.SeedPlatformOperator(t, "PLATUSER001", "platform@example.com", "Platform Operator")
	client := publiraplatformv1connect.NewPlatformSettingsServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))
	ctx := testutil.WithBearer(context.Background(), issueDBIntegrationToken(operator))

	revision := seedPlatformSettings(t, client, operator, "UTC", "en")
	name := "Aoto\nBackstage"
	_, err := client.UpdatePlatformSettings(ctx, &publiraplatformv1.UpdatePlatformSettingsRequest{
		DefaultTimezone:  "Europe/Berlin",
		DefaultLocale:    "en",
		ExpectedRevision: revision,
		ConsoleName:      &name,
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("UpdatePlatformSettings code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}
	assertFieldViolation(t, err, platformconfig.FieldConsoleName)
	if got := platformConfigRevision(t, pg); got != revision {
		t.Fatalf("platform_config.revision after a refused save = %d, want %d", got, revision)
	}
}
