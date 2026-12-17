package gcs_test

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"testing"

	gcstorage "cloud.google.com/go/storage"
	"google.golang.org/api/option"

	"github.com/publira/publira/server/internal/storage/gcs"
	"github.com/publira/publira/server/internal/testutil"
)

// signingServers stand in for Google's token endpoint and Cloud Storage. The
// token endpoint hands out one token, and Cloud Storage records the
// credential every request it answers was signed with.
type signingServers struct {
	key string
	api *httptest.Server

	mu             sync.Mutex
	authorizations []string
}

const issuedToken = "token-issued-for-the-service-account"

func newSigningServers(t *testing.T) *signingServers {
	t.Helper()
	token := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"access_token":"`+issuedToken+`","token_type":"Bearer","expires_in":3600}`)
	}))
	t.Cleanup(token.Close)

	s := &signingServers{}
	s.api = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		s.authorizations = append(s.authorizations, r.Header.Get("Authorization"))
		s.mu.Unlock()
		_, _ = io.WriteString(w, "object body")
	}))
	t.Cleanup(s.api.Close)

	var fields map[string]string
	if err := json.Unmarshal([]byte(testutil.ServiceAccountJSON(t, "publira-test", "storage@publira-test.iam.gserviceaccount.com")), &fields); err != nil {
		t.Fatalf("decode key: %v", err)
	}
	fields["token_uri"] = token.URL
	key, err := json.Marshal(fields)
	if err != nil {
		t.Fatalf("encode key: %v", err)
	}
	s.key = string(key)
	return s
}

func (s *signingServers) options() []option.ClientOption {
	return []option.ClientOption{option.WithEndpoint(s.api.URL + "/storage/v1/"), gcstorage.WithJSONReads()}
}

// read opens an object through store, which is one signed request.
func (s *signingServers) read(t *testing.T, cfg gcs.Config) string {
	t.Helper()
	store, err := gcs.New(context.Background(), cfg)
	if err != nil {
		t.Fatalf("gcs.New: %v", err)
	}
	body, err := store.Open(context.Background(), "tenants/a/b.png")
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	_ = body.Close()
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.authorizations) == 0 {
		t.Fatal("Cloud Storage received no request")
	}
	return s.authorizations[len(s.authorizations)-1]
}

func TestStorageSignsWithTheSavedServiceAccountKey(t *testing.T) {
	t.Parallel()
	servers := newSigningServers(t)

	got := servers.read(t, gcs.Config{Bucket: "publira-objects", ServiceAccountKey: servers.key, Options: servers.options()})
	if got != "Bearer "+issuedToken {
		t.Fatalf("Authorization = %q, want the token issued for the saved key", got)
	}
}

func TestStorageSignsWithApplicationDefaultCredentialsWithoutASavedKey(t *testing.T) {
	servers := newSigningServers(t)
	path := filepath.Join(t.TempDir(), "key.json")
	if err := os.WriteFile(path, []byte(servers.key), 0o600); err != nil {
		t.Fatalf("write key: %v", err)
	}
	t.Setenv("GOOGLE_APPLICATION_CREDENTIALS", path)

	got := servers.read(t, gcs.Config{Bucket: "publira-objects", Options: servers.options()})
	if got != "Bearer "+issuedToken {
		t.Fatalf("Authorization = %q, want the token issued for the credential Application Default Credentials found", got)
	}
}

// A saved key of any other type signs nothing, so a stored setting cannot make
// the client read a file or run a command to find its token.
func TestStorageSignsWithNoSavedKeyThatIsNotAServiceAccountKey(t *testing.T) {
	t.Parallel()
	servers := newSigningServers(t)
	source := filepath.Join(t.TempDir(), "subject-token")
	if err := os.WriteFile(source, []byte("subject-token"), 0o600); err != nil {
		t.Fatalf("write subject token: %v", err)
	}
	externalAccount, err := json.Marshal(map[string]any{
		"type":               "external_account",
		"audience":           "//iam.googleapis.com/projects/1/locations/global/workloadIdentityPools/p/providers/p",
		"subject_token_type": "urn:ietf:params:oauth:token-type:jwt",
		"token_url":          servers.api.URL + "/token",
		"credential_source":  map[string]string{"file": source},
	})
	if err != nil {
		t.Fatalf("encode key: %v", err)
	}

	_, err = gcs.New(context.Background(), gcs.Config{Bucket: "publira-objects", ServiceAccountKey: string(externalAccount), Options: servers.options()})
	if !errors.Is(err, gcs.ErrNotServiceAccountKey) {
		t.Fatalf("gcs.New(external account) error = %v, want %v", err, gcs.ErrNotServiceAccountKey)
	}
	servers.mu.Lock()
	defer servers.mu.Unlock()
	if len(servers.authorizations) != 0 {
		t.Fatalf("%d requests reached the store or the token endpoint", len(servers.authorizations))
	}
}
