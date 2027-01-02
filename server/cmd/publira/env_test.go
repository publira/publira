package main

import (
	"errors"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/publira/publira/server/internal/imageprocessor"
	"github.com/publira/publira/server/internal/imageserver"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/testutil"
)

// Each tuning helper answers its fallback for a variable that is unset or
// blank, and refuses any other value it cannot use with the variable's name
// and the value, rather than falling back to the default.
func TestEnvHelpersKeepTheDefaultOnlyWhileUnset(t *testing.T) {
	const name = "PUBLIRA_TEST_TUNING"
	read := map[string]func() (any, error){
		"envDuration": func() (any, error) { return envDuration(name, 7*time.Second) },
		"envInt":      func() (any, error) { return envInt(name, 7) },
		"envInt32":    func() (any, error) { return envInt32(name, 7) },
		"envSeconds":  func() (any, error) { return envSeconds(name, 7*time.Second) },
	}
	for _, tc := range []struct {
		helper string
		value  string
		want   any
	}{
		{"envDuration", "", 7 * time.Second},
		{"envDuration", "  ", 7 * time.Second},
		{"envDuration", "15m", 15 * time.Minute},
		{"envDuration", "0s", time.Duration(0)},
		{"envInt", "", 7},
		{"envInt", "12", 12},
		{"envInt", "0", 0},
		{"envInt32", "", int32(7)},
		{"envInt32", "2147483647", int32(2147483647)},
		{"envSeconds", "", 7 * time.Second},
		{"envSeconds", " 30 ", 30 * time.Second},
	} {
		t.Run(tc.helper+"/"+tc.value, func(t *testing.T) {
			t.Setenv(name, tc.value)
			got, err := read[tc.helper]()
			if err != nil {
				t.Fatalf("%s(%q) error = %v, want nil", tc.helper, tc.value, err)
			}
			if got != tc.want {
				t.Fatalf("%s(%q) = %v, want %v", tc.helper, tc.value, got, tc.want)
			}
		})
	}
	for _, tc := range []struct {
		helper string
		value  string
	}{
		{"envDuration", "15"},
		{"envDuration", "6 hours"},
		{"envDuration", "-1s"},
		{"envInt", "ten"},
		{"envInt", "1.5"},
		{"envInt", "-1"},
		{"envInt32", "2147483648"},
		{"envInt32", "-1"},
		{"envSeconds", "1m"},
		{"envSeconds", "0"},
		{"envSeconds", "-30"},
		{"envSeconds", "9223372037"},
	} {
		t.Run(tc.helper+"/"+tc.value, func(t *testing.T) {
			t.Setenv(name, tc.value)
			_, err := read[tc.helper]()
			if err == nil {
				t.Fatalf("%s(%q) error = nil, want a refusal", tc.helper, tc.value)
			}
			if msg := err.Error(); !strings.HasPrefix(msg, name+" ") || !strings.Contains(msg, `"`+tc.value+`"`) {
				t.Fatalf("%s(%q) error = %q, want the variable and the value named", tc.helper, tc.value, msg)
			}
		})
	}
}

// A tuning variable set to a value the worker cannot use stops it as a
// config failure before it opens a pool, whichever of the worker's variables
// it is.
func TestWorkerRefusesATuningValueItCannotUse(t *testing.T) {
	t.Setenv("PUBLIRA_AUTH_JWT_SECRET", testutil.DeploymentSecrets()["PUBLIRA_AUTH_JWT_SECRET"])
	t.Setenv("PUBLIRA_AUTH_JWT_SECRET_FILE", "")

	for _, tc := range []struct {
		variable string
		value    string
		queues   workerQueues
	}{
		{"PUBLIRA_OUTBOX_DRAIN_INTERVAL", "2", workerQueues{outbox: true}},
		{"PUBLIRA_OUTBOX_CLAIM_LIMIT", "lots", workerQueues{ticker: true}},
		{"PUBLIRA_OUTBOX_MAX_ATTEMPTS", "-1", workerQueues{ticker: true}},
		{"PUBLIRA_OUTBOX_STALE_PROCESSING", "15", workerQueues{ticker: true}},
		{"PUBLIRA_OUTBOX_MAX_WORKERS", "eight", workerQueues{ticker: true}},
		{"PUBLIRA_OUTBOX_FETCH_COOLDOWN", "-1s", workerQueues{ticker: true}},
		{"PUBLIRA_OUTBOX_FETCH_POLL_INTERVAL", "1 second", workerQueues{ticker: true}},
		{"PUBLIRA_PUBLISH_MAX_RETRIES", "-3", workerQueues{ticker: true}},
		{"PUBLIRA_PUBLISH_INTERVAL_SECONDS", "1m", workerQueues{ticker: true}},
		{"PUBLIRA_FREE_WINDOW_INTERVAL_SECONDS", "0", workerQueues{ticker: true}},
		{"PUBLIRA_TENANT_DAY_INTERVAL_SECONDS", "-60", workerQueues{ticker: true}},
		{"PUBLIRA_PINNED_ANNOUNCEMENT_INTERVAL_SECONDS", "sixty", workerQueues{ticker: true}},
		{"PUBLIRA_SERIES_PUBLICATION_INTERVAL_SECONDS", "60s", workerQueues{ticker: true}},
		{"PUBLIRA_CAMPAIGN_BANNER_INTERVAL_SECONDS", "1.5", workerQueues{ticker: true}},
		{"PUBLIRA_CAMPAIGN_PRICE_INTERVAL_SECONDS", "0", workerQueues{ticker: true}},
		{"PUBLIRA_COIN_EXPIRY_INTERVAL_SECONDS", "-1", workerQueues{ticker: true}},
		{"PUBLIRA_FREE_AFTER_INTERVAL_SECONDS", "x", workerQueues{ticker: true}},
		{"PUBLIRA_SCHEDULED_ANNOUNCEMENT_INTERVAL_SECONDS", "1h", workerQueues{ticker: true}},
	} {
		t.Run(tc.variable, func(t *testing.T) {
			t.Setenv("PUBLIRA_WORKER_DB_URL", unreachableDBURL("publira_outbox"))
			t.Setenv("PUBLIRA_TICKER_DB_URL", unreachableDBURL("publira_ticker"))
			t.Setenv(tc.variable, tc.value)

			_, err := buildWorker(shared{logger: slog.New(slog.DiscardHandler)}, tc.queues)
			var startup *startupError
			if !errors.As(err, &startup) || startup.msg != "failed to load config" {
				t.Fatalf("buildWorker error = %v, want a config failure", err)
			}
			if !strings.Contains(err.Error(), tc.variable+" ") || !strings.Contains(err.Error(), `"`+tc.value+`"`) {
				t.Fatalf("buildWorker error = %q, want %s and its value named", err, tc.variable)
			}
		})
	}
}

// The retry budget of a publication is read only where the ticker queue is
// hosted, as the variables of a queue a process leaves to others are.
func TestWorkerReadsThePublishRetriesOnlyWhereTheTickerQueueIsHosted(t *testing.T) {
	t.Setenv("PUBLIRA_PUBLISH_MAX_RETRIES", "-3")

	if _, err := tickerConfigFromEnv(workerQueues{outbox: true}); err != nil {
		t.Fatalf("tickerConfigFromEnv without the ticker queue: %v, want nil", err)
	}
	if _, err := tickerConfigFromEnv(workerQueues{ticker: true}); err == nil {
		t.Fatal("tickerConfigFromEnv with the ticker queue: error = nil, want a refusal")
	}
}

// An unset tuning variable leaves the field zero, so outbox.Config and
// tickerjobs.Config put their own defaults in its place.
func TestWorkerTuningLeavesUnsetVariablesToTheirDefaults(t *testing.T) {
	ticker, err := tickerConfigFromEnv(workerQueues{ticker: true})
	if err != nil {
		t.Fatalf("tickerConfigFromEnv: %v", err)
	}
	if ticker.PublishInterval != 0 || ticker.ScheduledAnnouncementInterval != 0 {
		t.Fatalf("intervals = %v, %v, want zero", ticker.PublishInterval, ticker.ScheduledAnnouncementInterval)
	}
	if ticker.PublishMaxRetries != 3 {
		t.Fatalf("PublishMaxRetries = %d, want 3", ticker.PublishMaxRetries)
	}
	pacing, err := outboxPacingFromEnv()
	if err != nil {
		t.Fatalf("outboxPacingFromEnv: %v", err)
	}
	if pacing != (outboxPacing{}) {
		t.Fatalf("pacing = %+v, want every field zero", pacing)
	}

	t.Setenv("PUBLIRA_OUTBOX_STALE_PROCESSING", "20m")
	t.Setenv("PUBLIRA_OUTBOX_CLAIM_LIMIT", "50")
	pacing, err = outboxPacingFromEnv()
	if err != nil {
		t.Fatalf("outboxPacingFromEnv: %v", err)
	}
	if pacing.staleProcessing != 20*time.Minute || pacing.claimLimit != 50 {
		t.Fatalf("pacing = %+v, want staleProcessing 20m and claimLimit 50", pacing)
	}
}

// A cache lifetime the image routes cannot use stops a server that serves
// either site's images before it opens a pool, and is not read by one that
// serves neither.
func TestServerRefusesAnImageCacheTTLItCannotUse(t *testing.T) {
	t.Setenv(imageserver.CacheTTLEnv, "6 hours")

	for _, roles := range []serverRoles{{storefront: true}, {admin: true}} {
		_, err := loadServerConfig(roles)
		var startup *startupError
		if !errors.As(err, &startup) || startup.msg != "failed to load config" {
			t.Fatalf("loadServerConfig(%+v) error = %v, want a config failure", roles, err)
		}
		if !strings.Contains(err.Error(), imageserver.CacheTTLEnv+" ") {
			t.Fatalf("loadServerConfig(%+v) error = %q, want the variable named", roles, err)
		}
	}
	_, err := loadServerConfig(serverRoles{platform: true})
	var startup *startupError
	if errors.As(err, &startup) && startup.msg == "failed to load config" && strings.Contains(err.Error(), imageserver.CacheTTLEnv) {
		t.Fatalf("loadServerConfig(platform) error = %v, want the variable left unread", err)
	}
}

// The Platform Console's address turns its operators' passkeys on where the
// platform API is served. Without it, or with a host no passkey can be bound
// to, the server starts with them off and has the reason to log; an address
// that is no URL stops it, and no other role reads it.
func TestServerReadsThePlatformConsoleAddressForOperatorPasskeys(t *testing.T) {
	for _, tc := range []struct {
		name, value, wantRPID, wantOff string
	}{
		{name: "a host", value: "https://Platform.Example.com:8443/", wantRPID: "platform.example.com"},
		{name: "unset", wantOff: outbox.PlatformAppURLEnv + " is not set"},
		{name: "an IP address", value: "http://192.0.2.10:3000", wantOff: outbox.PlatformAppURLEnv},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv(outbox.PlatformAppURLEnv, tc.value)
			passkeys, off, err := operatorPasskeysFromEnv()
			if err != nil {
				t.Fatalf("operatorPasskeysFromEnv: %v", err)
			}
			if tc.wantRPID == "" {
				if passkeys != nil || !strings.Contains(off, tc.wantOff) {
					t.Fatalf("passkeys = %+v, off = %q, want none and a reason naming %q", passkeys, off, tc.wantOff)
				}
				return
			}
			if passkeys == nil || passkeys.ID != tc.wantRPID || off != "" {
				t.Fatalf("passkeys = %+v, off = %q, want RP ID %s", passkeys, off, tc.wantRPID)
			}
		})
	}

	t.Setenv(outbox.PlatformAppURLEnv, "platform.example.com")
	if _, err := loadServerConfig(serverRoles{platform: true}); err == nil || !strings.Contains(err.Error(), outbox.PlatformAppURLEnv) {
		t.Fatalf("loadServerConfig(platform) error = %v, want the variable named", err)
	}
	if _, err := loadServerConfig(serverRoles{storefront: true}); err != nil && strings.Contains(err.Error(), outbox.PlatformAppURLEnv) {
		t.Fatalf("loadServerConfig(storefront) error = %v, want the variable left unread", err)
	}
}

// An address the image routes cannot use stops a server that serves either
// site's images before it opens a pool, and is not read by one that serves
// neither.
func TestServerRefusesAnImageProcessorURLItCannotUse(t *testing.T) {
	t.Setenv(imageprocessor.URLEnv, "image-processor:8090")

	for _, roles := range []serverRoles{{storefront: true}, {admin: true}} {
		_, err := loadServerConfig(roles)
		var startup *startupError
		if !errors.As(err, &startup) || startup.msg != "failed to load config" || !strings.Contains(err.Error(), imageprocessor.URLEnv+" ") {
			t.Fatalf("loadServerConfig(%+v) error = %v, want a config failure naming the variable", roles, err)
		}
	}
	if _, err := loadServerConfig(serverRoles{platform: true}); err != nil && strings.Contains(err.Error(), imageprocessor.URLEnv) {
		t.Fatalf("loadServerConfig(platform) error = %v, want the variable left unread", err)
	}
}
