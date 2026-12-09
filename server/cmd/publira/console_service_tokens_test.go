package main

import (
	"bytes"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func mustConsoleServiceTokens(t *testing.T, logger *slog.Logger, admin, platform bool) consoleServiceTokens {
	t.Helper()
	tokens, err := newConsoleServiceTokens(logger, admin, platform)
	if err != nil {
		t.Fatalf("newConsoleServiceTokens: %v", err)
	}
	return tokens
}

func TestNewConsoleServiceTokensKeepsEachTokenToItsOwnAPI(t *testing.T) {
	t.Setenv("PUBLIRA_WEB_SERVICE_TOKEN", "web-token")
	t.Setenv("PUBLIRA_PLATFORM_SERVICE_TOKEN", "platform-token")

	tokens := mustConsoleServiceTokens(t, slog.New(slog.DiscardHandler), true, true)

	if !tokens.web.Matches("web-token") || tokens.web.Matches("platform-token") {
		t.Fatal("the admin API's token is not PUBLIRA_WEB_SERVICE_TOKEN alone")
	}
	if !tokens.platform.Matches("platform-token") || tokens.platform.Matches("web-token") {
		t.Fatal("the platform API's token is not PUBLIRA_PLATFORM_SERVICE_TOKEN alone")
	}
}

func TestNewConsoleServiceTokensReadsOnlyTheServedAPIsToken(t *testing.T) {
	t.Setenv("PUBLIRA_WEB_SERVICE_TOKEN", "web-token")
	t.Setenv("PUBLIRA_PLATFORM_SERVICE_TOKEN", "platform-token")

	if tokens := mustConsoleServiceTokens(t, slog.New(slog.DiscardHandler), true, false); tokens.platform != nil {
		t.Fatal("a process without the platform role read the platform service token")
	}
	if tokens := mustConsoleServiceTokens(t, slog.New(slog.DiscardHandler), false, true); tokens.web != nil {
		t.Fatal("a process without the admin role read the web service token")
	}
}

func TestNewConsoleServiceTokensWarnsWhileTheTwoAreOneValue(t *testing.T) {
	for name, tc := range map[string]struct {
		web, platform string
		warned        bool
	}{
		"one value":       {web: "shared-token", platform: " shared-token ", warned: true},
		"separate values": {web: "web-token", platform: "platform-token", warned: false},
		"platform unset":  {web: "shared-token", platform: "", warned: false},
		"both unset":      {web: "", platform: "", warned: false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Setenv("PUBLIRA_WEB_SERVICE_TOKEN", tc.web)
			t.Setenv("PUBLIRA_PLATFORM_SERVICE_TOKEN", tc.platform)
			var out bytes.Buffer

			mustConsoleServiceTokens(t, slog.New(slog.NewTextHandler(&out, nil)), true, true)

			if warned := strings.Contains(out.String(), "level=WARN"); warned != tc.warned {
				t.Fatalf("warned = %t, want %t; output:\n%s", warned, tc.warned, out.String())
			}
		})
	}
}

// The file of a token whose API is not served is never opened, so a process
// started with --role storefront does not need the consoles' files mounted.
func TestNewConsoleServiceTokensReadsOnlyTheServedAPIsFile(t *testing.T) {
	web := filepath.Join(t.TempDir(), "web-service-token")
	if err := os.WriteFile(web, []byte("web-token\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PUBLIRA_WEB_SERVICE_TOKEN", "")
	t.Setenv("PUBLIRA_WEB_SERVICE_TOKEN_FILE", web)
	t.Setenv("PUBLIRA_PLATFORM_SERVICE_TOKEN", "")
	t.Setenv("PUBLIRA_PLATFORM_SERVICE_TOKEN_FILE", filepath.Join(t.TempDir(), "absent"))

	tokens := mustConsoleServiceTokens(t, slog.New(slog.DiscardHandler), true, false)
	if !tokens.web.Matches("web-token") {
		t.Fatal("the admin API's token is not the content of PUBLIRA_WEB_SERVICE_TOKEN_FILE")
	}
	if _, err := newConsoleServiceTokens(slog.New(slog.DiscardHandler), true, true); err == nil {
		t.Fatal("a missing PUBLIRA_PLATFORM_SERVICE_TOKEN_FILE was accepted where the platform API is served")
	}
}
