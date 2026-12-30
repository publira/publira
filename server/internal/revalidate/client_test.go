package revalidate

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
)

const testToken = "test-revalidate-token-at-least-32-bytes"

func TestNewClientWithTargetsIsDisabledWithoutToken(t *testing.T) {
	t.Parallel()

	client, err := NewClientWithTargets("  ", Targets{}, nil)
	if err != nil {
		t.Fatalf("NewClientWithTargets() error = %v", err)
	}
	if client != nil {
		t.Fatal("NewClientWithTargets() = non-nil, want nil")
	}
}

// The white space around a token is not part of it, so padding a short one
// does not carry it past the minimum, and the error names the variable.
func TestNewClientWithTargetsRefusesATokenShorterThanTheMinimum(t *testing.T) {
	t.Parallel()

	targets := Targets{WebStorefrontURL: "http://web-storefront:3000"}
	for name, token := range map[string]string{
		"one byte short": strings.Repeat("a", MinTokenBytes-1),
		"padded":         "  " + strings.Repeat("a", MinTokenBytes-1) + "  ",
	} {
		t.Run(name, func(t *testing.T) {
			client, err := NewClientWithTargets(token, targets, nil)
			if client != nil {
				t.Fatal("NewClientWithTargets() = non-nil, want nil")
			}
			if err == nil || !strings.Contains(err.Error(), "PUBLIRA_REVALIDATE_TOKEN") {
				t.Fatalf("NewClientWithTargets() error = %v, want PUBLIRA_REVALIDATE_TOKEN reported", err)
			}
		})
	}
	if _, err := NewClientWithTargets(strings.Repeat("a", MinTokenBytes), targets, nil); err != nil {
		t.Fatalf("NewClientWithTargets() of exactly %d bytes: %v", MinTokenBytes, err)
	}
}

// A token with nowhere to send it can only be a mistake, so the error names
// every variable that could have been set.
func TestNewClientWithTargetsRequiresAtLeastOneWebAppURL(t *testing.T) {
	t.Parallel()

	client, err := NewClientWithTargets(testToken, Targets{WebAdminURL: " "}, nil)
	if client != nil {
		t.Fatal("NewClientWithTargets() = non-nil, want nil")
	}
	if err == nil {
		t.Fatal("NewClientWithTargets() error = nil, want the missing URLs reported")
	}
	for _, env := range []string{webStorefrontInternalURLEnv, webAdminInternalURLEnv, webPlatformInternalURLEnv} {
		if !strings.Contains(err.Error(), env) {
			t.Errorf("NewClientWithTargets() error = %v, want it to name %s", err, env)
		}
	}
}

func TestNewClientWithTargetsRejectsAMalformedWebAppURL(t *testing.T) {
	t.Parallel()

	client, err := NewClientWithTargets(testToken, Targets{WebStorefrontURL: "http://web-storefront:3000", WebAdminURL: "web-admin:4000"}, nil)
	if client != nil {
		t.Fatal("NewClientWithTargets() = non-nil, want nil")
	}
	if err == nil || !strings.Contains(err.Error(), webAdminInternalURLEnv) {
		t.Fatalf("NewClientWithTargets() error = %v, want %s reported", err, webAdminInternalURLEnv)
	}
}

func TestNewClientSendsOnlyToTheWebAppsWithAURL(t *testing.T) {
	cases := []struct {
		name                           string
		hostURL, adminURL, platformURL string
		want                           []string
	}{
		{
			name:    "storefront only",
			hostURL: "http://web-storefront:3000",
			want:    []string{"web-storefront"},
		},
		{
			name:     "no platform console",
			hostURL:  "http://web-storefront:3000",
			adminURL: "http://web-admin:4000",
			want:     []string{"web-storefront", "web-admin"},
		},
		{
			name:        "every app",
			hostURL:     "http://web-storefront:3000",
			adminURL:    "http://web-admin:4000",
			platformURL: "http://web-platform:4100",
			want:        []string{"web-storefront", "web-admin", "web-platform"},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv(webStorefrontInternalURLEnv, tc.hostURL)
			t.Setenv(webAdminInternalURLEnv, tc.adminURL)
			t.Setenv(webPlatformInternalURLEnv, tc.platformURL)

			client, err := NewClient(testToken, nil)
			if err != nil {
				t.Fatalf("NewClient() error = %v", err)
			}
			if got := client.Destinations(); !slices.Equal(got, tc.want) {
				t.Fatalf("Destinations() = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestBuildEndpointUsesInternalRevalidatePath(t *testing.T) {
	endpoint, err := buildEndpoint("http://web-storefront:3000/internal")
	if err != nil {
		t.Fatalf("buildEndpoint() error = %v", err)
	}
	if endpoint != "http://web-storefront:3000/internal/api/v1/revalidate" {
		t.Fatalf("endpoint = %q, want direct revalidate endpoint", endpoint)
	}
}

func TestRevalidateTagsPostsToEveryWebAppWithoutTenantHeaders(t *testing.T) {
	t.Parallel()

	var (
		mu       sync.Mutex
		requests []string
	)
	server := func(name string) *httptest.Server {
		t.Helper()
		return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method != http.MethodPost {
				t.Errorf("%s method = %s, want POST", name, r.Method)
			}
			if r.URL.Path != "/api/v1/revalidate" {
				t.Errorf("%s path = %q, want direct revalidate endpoint", name, r.URL.Path)
			}
			if got := r.Header.Get("X-Forwarded-Host"); got != "" {
				t.Errorf("%s X-Forwarded-Host = %q, want empty", name, got)
			}
			if got := r.Header.Get("X-Revalidate-Token"); got != testToken {
				t.Errorf("%s X-Revalidate-Token = %q, want %q", name, got, testToken)
			}
			var payload requestPayload
			if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
				t.Errorf("%s decode payload: %v", name, err)
			}
			if len(payload.Tags) != 2 || payload.Tags[0] != "tenant:tenant-a:site" || payload.Tags[1] != "tenant:tenant-b:site" {
				t.Errorf("%s payload = %#v", name, payload)
			}
			mu.Lock()
			requests = append(requests, name)
			mu.Unlock()
			w.WriteHeader(http.StatusNoContent)
		}))
	}
	webStorefront := server("web-storefront")
	defer webStorefront.Close()
	webAdmin := server("web-admin")
	defer webAdmin.Close()
	webPlatform := server("web-platform")
	defer webPlatform.Close()

	client, err := NewClientWithTargets(testToken, Targets{WebStorefrontURL: webStorefront.URL, WebAdminURL: webAdmin.URL, WebPlatformURL: webPlatform.URL}, nil)
	if err != nil {
		t.Fatalf("NewClientWithTargets() error = %v", err)
	}
	if err := client.RevalidateTags(context.Background(), []string{" tenant:tenant-a:site ", "tenant:tenant-b:site"}); err != nil {
		t.Fatalf("RevalidateTags() error = %v", err)
	}

	mu.Lock()
	defer mu.Unlock()
	if len(requests) != 3 {
		t.Fatalf("requests = %v, want all web apps", requests)
	}
}

// A redirect is a failed delivery: the token never reaches the host the
// redirect names, and the drop is left for the outbox to retry.
func TestRevalidateTagsDoesNotFollowARedirect(t *testing.T) {
	t.Parallel()

	var elsewhereHits atomic.Int32
	elsewhere := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		elsewhereHits.Add(1)
		if got := r.Header.Get("X-Revalidate-Token"); got != "" {
			t.Errorf("redirect target X-Revalidate-Token = %q, want none", got)
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	defer elsewhere.Close()
	webStorefront := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, elsewhere.URL+r.URL.Path, http.StatusTemporaryRedirect)
	}))
	defer webStorefront.Close()

	client, err := NewClientWithTargets(testToken, Targets{WebStorefrontURL: webStorefront.URL}, nil)
	if err != nil {
		t.Fatalf("NewClientWithTargets() error = %v", err)
	}
	err = client.RevalidateTags(context.Background(), []string{"tenant:tenant-a:site"})
	if err == nil || !strings.Contains(err.Error(), "status=307") {
		t.Fatalf("RevalidateTags() error = %v, want the 307 reported as a failure", err)
	}
	if hits := elsewhereHits.Load(); hits != 0 {
		t.Fatalf("redirect target received %d requests, want none", hits)
	}
}

// Closing a test server closes the idle connections of http.DefaultTransport,
// so a client that sent through it would lose its own to any parallel test that
// ends.
func TestRevalidateTagsKeepsItsConnectionWhenAnotherServerCloses(t *testing.T) {
	t.Parallel()

	var connections atomic.Int32
	webStorefront := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	webStorefront.Config.ConnState = func(_ net.Conn, state http.ConnState) {
		if state == http.StateNew {
			connections.Add(1)
		}
	}
	webStorefront.Start()
	defer webStorefront.Close()

	client := newTestClient(t, Targets{WebStorefrontURL: webStorefront.URL})
	for range 2 {
		if err := client.RevalidateTags(context.Background(), []string{"tenant:tenant-a:site"}); err != nil {
			t.Fatalf("RevalidateTags() error = %v", err)
		}
		httptest.NewServer(http.NotFoundHandler()).Close()
	}

	if got := connections.Load(); got != 1 {
		t.Fatalf("connections = %d, want the first one reused", got)
	}
}
