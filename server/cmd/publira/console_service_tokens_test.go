package main

import (
	"bytes"
	"log/slog"
	"strings"
	"testing"
)

func TestNewConsoleServiceTokensKeepsEachTokenToItsOwnAPI(t *testing.T) {
	t.Setenv("PUBLIRA_WEB_SERVICE_TOKEN", "web-token")
	t.Setenv("PUBLIRA_PLATFORM_SERVICE_TOKEN", "platform-token")

	tokens := newConsoleServiceTokens(slog.New(slog.DiscardHandler), true, true)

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

	if tokens := newConsoleServiceTokens(slog.New(slog.DiscardHandler), true, false); tokens.platform != nil {
		t.Fatal("a process without the platform role read the platform service token")
	}
	if tokens := newConsoleServiceTokens(slog.New(slog.DiscardHandler), false, true); tokens.web != nil {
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

			newConsoleServiceTokens(slog.New(slog.NewTextHandler(&out, nil)), true, true)

			if warned := strings.Contains(out.String(), "level=WARN"); warned != tc.warned {
				t.Fatalf("warned = %t, want %t; output:\n%s", warned, tc.warned, out.String())
			}
		})
	}
}
