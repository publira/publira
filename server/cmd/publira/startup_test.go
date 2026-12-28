package main

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"strings"
	"testing"

	"github.com/publira/publira/server/internal/testutil"
)

func TestMain(m *testing.M) {
	if testutil.RunMainIfChild(main) {
		return
	}
	os.Exit(m.Run())
}

// unreachableDBURL names a port nothing listens on, so opening it fails at
// once.
func unreachableDBURL(login string) string {
	return "postgres://" + login + ":password@127.0.0.1:1/publira?sslmode=disable"
}

// A password in a redis:// URL would cross the network in cleartext, so the
// process refuses to start rather than falling back to in-process state.
func TestServerRefusesAPasswordOverPlaintextRedis(t *testing.T) {
	code, output := testutil.RunMain(t, testutil.Env(testutil.DeploymentSecrets(), map[string]string{
		"PUBLIRA_REDIS_URL": "redis://:secret@redis:6379",
	}, revalidationWithoutPlatformConsole()), "server")
	if code == 0 {
		t.Fatalf("exit code = 0, want a failure; output:\n%s", output)
	}
	if !strings.Contains(output, "PUBLIRA_REDIS_URL") || !strings.Contains(output, "rediss://") {
		t.Fatalf("output does not name PUBLIRA_REDIS_URL and rediss://:\n%s", output)
	}
}

// A Stripe API origin the provider could not call is refused before a pool is
// opened, rather than at the first checkout.
func TestServerRefusesAStripeAPIURLThatIsNotOne(t *testing.T) {
	code, output := testutil.RunMain(t, testutil.Env(testutil.DeploymentSecrets(), map[string]string{
		"PUBLIRA_STRIPE_API_URL": "127.0.0.1:8500",
	}, revalidationWithoutPlatformConsole()), "server")
	if code == 0 {
		t.Fatalf("exit code = 0, want a failure; output:\n%s", output)
	}
	if !strings.Contains(output, "PUBLIRA_STRIPE_API_URL") {
		t.Fatalf("output does not name PUBLIRA_STRIPE_API_URL:\n%s", output)
	}
}

// The worker's Outbox drain cancels subscriptions through the same providers,
// so it refuses the same origin before a pool is opened.
func TestWorkerRefusesAStripeAPIURLThatIsNotOne(t *testing.T) {
	code, output := testutil.RunMain(t, testutil.Env(testutil.DeploymentSecrets(), map[string]string{
		"PUBLIRA_STRIPE_API_URL": "127.0.0.1:8500",
	}, revalidationWithoutPlatformConsole()), "worker")
	if code == 0 {
		t.Fatalf("exit code = 0, want a failure; output:\n%s", output)
	}
	if !strings.Contains(output, "PUBLIRA_STRIPE_API_URL") {
		t.Fatalf("output does not name PUBLIRA_STRIPE_API_URL:\n%s", output)
	}
}

// A tenant URL scheme no origin can be built on is refused when either process
// starts, rather than by the first checkout or mail whose link needs one.
func TestRefusesATenantURLSchemeThatIsNotOne(t *testing.T) {
	for _, command := range []string{"server", "worker"} {
		t.Run(command, func(t *testing.T) {
			code, output := testutil.RunMain(t, testutil.Env(testutil.DeploymentSecrets(), map[string]string{
				"PUBLIRA_TENANT_URL_SCHEME": "htps",
			}, revalidationWithoutPlatformConsole()), command)
			if code == 0 {
				t.Fatalf("exit code = 0, want a failure; output:\n%s", output)
			}
			if !strings.Contains(output, "PUBLIRA_TENANT_URL_SCHEME") {
				t.Fatalf("output does not name PUBLIRA_TENANT_URL_SCHEME:\n%s", output)
			}
		})
	}
}

// The Platform Console's mail links are built on PUBLIRA_PLATFORM_APP_URL, so
// the worker refuses one no link can be built on before a pool is opened.
func TestWorkerRefusesAPlatformAppURLThatIsNotOne(t *testing.T) {
	code, output := testutil.RunMain(t, testutil.Env(testutil.DeploymentSecrets(), map[string]string{
		"PUBLIRA_PLATFORM_APP_URL": "platform.example.com",
	}, revalidationWithoutPlatformConsole()), "worker")
	if code == 0 {
		t.Fatalf("exit code = 0, want a failure; output:\n%s", output)
	}
	if !strings.Contains(output, "PUBLIRA_PLATFORM_APP_URL") {
		t.Fatalf("output does not name PUBLIRA_PLATFORM_APP_URL:\n%s", output)
	}
}

func TestOutboxWorkerRefusesToStartWithoutTheAccessTokenSigningKey(t *testing.T) {
	secrets := testutil.DeploymentSecrets()
	delete(secrets, "PUBLIRA_AUTH_JWT_SECRET")
	code, output := testutil.RunMain(t, testutil.Env(secrets, map[string]string{
		"PUBLIRA_WORKER_DB_URL": unreachableDBURL("publira_outbox"),
	}, revalidationWithoutPlatformConsole()), "worker", "--queue", "outbox")
	if code == 0 {
		t.Fatalf("exit code = 0, want a failure; output:\n%s", output)
	}
	if !strings.Contains(output, "PUBLIRA_AUTH_JWT_SECRET or PUBLIRA_AUTH_JWT_SECRET_FILE is required") {
		t.Fatalf("output does not report the missing signing key:\n%s", output)
	}
}

func TestWorkerRefusesAnAccessTokenSigningKeyItCannotSignWith(t *testing.T) {
	code, output := testutil.RunMain(t, testutil.Env(testutil.DeploymentSecrets(), map[string]string{
		"PUBLIRA_AUTH_JWT_SECRET": "too-short",
	}, revalidationWithoutPlatformConsole()), "worker")
	if code == 0 {
		t.Fatalf("exit code = 0, want a failure; output:\n%s", output)
	}
	if !strings.Contains(output, "PUBLIRA_AUTH_JWT_SECRET") {
		t.Fatalf("output does not name PUBLIRA_AUTH_JWT_SECRET:\n%s", output)
	}
}

// anyLoopbackPort is the address every listener a test starts is given: the
// process binds whatever port the kernel picks, and listenerURL reads it back.
// A port picked by the test and freed before the process binds it can be taken
// in between by a server of another package's tests, and that server would
// then answer for the process under test.
const anyLoopbackPort = "127.0.0.1:0"

// revalidationWithoutPlatformConsole is where a deployment that runs no
// Platform Console sends cache tags: the storefront and the tenant console,
// and no web-platform URL at all.
func revalidationWithoutPlatformConsole() map[string]string {
	return map[string]string{
		"PUBLIRA_WEB_STOREFRONT_INTERNAL_URL": "http://web-storefront:3000",
		"PUBLIRA_WEB_ADMIN_INTERNAL_URL":      "http://web-admin:4000",
	}
}

// A revalidate token with no web app to send to can only be a mistake, so both
// processes refuse to start and name the variables that would have fixed it.
func TestRefusesARevalidateTokenWithNoDestination(t *testing.T) {
	for _, args := range [][]string{{"server"}, {"worker"}, {"server", "--with-worker"}} {
		t.Run(strings.Join(args, " "), func(t *testing.T) {
			code, output := testutil.RunMain(t, testutil.Env(testutil.DeploymentSecrets()), args...)
			if code == 0 {
				t.Fatalf("exit code = 0, want a failure; output:\n%s", output)
			}
			for _, env := range []string{
				"PUBLIRA_WEB_STOREFRONT_INTERNAL_URL",
				"PUBLIRA_WEB_ADMIN_INTERNAL_URL",
				"PUBLIRA_WEB_PLATFORM_INTERNAL_URL",
			} {
				if !strings.Contains(output, env) {
					t.Fatalf("output does not name %s:\n%s", env, output)
				}
			}
		})
	}
}

// Without a command the binary is nothing a deployment can run, and it says
// so rather than picking one.
func TestRefusesToStartWithoutACommand(t *testing.T) {
	code, output := testutil.RunMain(t, testutil.Env(testutil.DeploymentSecrets()))
	if code == 0 {
		t.Fatalf("exit code = 0, want a failure; output:\n%s", output)
	}
	if !strings.Contains(output, "Usage: publira <command>") {
		t.Fatalf("output does not carry the usage text:\n%s", output)
	}
}

// assertReadyChecks fails unless /readyz names exactly the given checks, so a
// pool a listener serves without registering a check of its own is caught
// here rather than by an operator reading an unexplained 503.
func assertReadyChecks(t *testing.T, url string, want ...string) {
	t.Helper()

	req, err := http.NewRequestWithContext(context.Background(), http.MethodGet, url, nil)
	if err != nil {
		t.Fatalf("readiness request: %v", err)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("readiness request: %v", err)
	}
	defer resp.Body.Close() //nolint:errcheck

	var body struct {
		Checks map[string]struct {
			Status string `json:"status"`
		} `json:"checks"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		t.Fatalf("decode /readyz: %v", err)
	}
	if len(body.Checks) != len(want) {
		t.Fatalf("checks = %v, want exactly %v", body.Checks, want)
	}
	for _, name := range want {
		check, ok := body.Checks[name]
		if !ok {
			t.Fatalf("checks = %v, want one named %q", body.Checks, name)
		}
		if check.Status != "ok" {
			t.Fatalf("%s status = %q, want ok", name, check.Status)
		}
	}
}
