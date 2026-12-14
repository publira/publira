package adminapi

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"regexp"
	"sync/atomic"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiraadminv1connect "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1/publiraadminv1connect"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/tenantapikeys"
	"github.com/publira/publira/server/internal/testutil"
)

// countingBody counts what the server reads of a request body.
type countingBody struct {
	io.ReadCloser
	read *atomic.Int64
}

func (b countingBody) Read(p []byte) (int, error) {
	n, err := b.ReadCloser.Read(p)
	b.read.Add(int64(n))
	return n, err
}

// A request whose bearer token is no credential of this namespace's is refused
// from its headers, before any of its body is read, and one that carries a
// credential goes on to have its body read.
func TestCredentialIsCheckedBeforeTheRequestIsRead(t *testing.T) {
	const serviceSecret = "service-token-for-tests-of-32-bytes"
	storedKey, err := tenantapikeys.New()
	if err != nil {
		t.Fatalf("tenantapikeys.New: %v", err)
	}
	unstoredKey, err := tenantapikeys.New()
	if err != nil {
		t.Fatalf("tenantapikeys.New: %v", err)
	}
	foreignTokens := auth.NewTokenManager([]byte("another-secret-that-is-32-bytes!"))
	foreignToken, _, err := foreignTokens.Issue(testUserPublicID, auth.AudienceAdmin, uuid.NewString(), auth.RoleTenantAdmin, 1, time.Now())
	if err != nil {
		t.Fatalf("issue a token under another secret: %v", err)
	}
	readerToken, _, err := testutil.TokenManager().Issue(testUserPublicID, auth.AudiencePublic, uuid.NewString(), "", 1, time.Now())
	if err != nil {
		t.Fatalf("issue a storefront token: %v", err)
	}

	tests := []struct {
		name string
		// bearer is the Authorization header's token; empty sends none.
		bearer string
		// keyLive is what the database answers for an API key's digest, for
		// a case that sends one.
		keyLive  *bool
		wantRead bool
		wantCode connect.Code
	}{
		{name: "no credential", wantCode: connect.CodeUnauthenticated},
		{name: "a token this server did not sign", bearer: foreignToken, wantCode: connect.CodeUnauthenticated},
		{name: "a storefront token", bearer: readerToken, wantCode: connect.CodeUnauthenticated},
		{name: "a malformed token", bearer: "not-a-token", wantCode: connect.CodeUnauthenticated},
		{name: "a malformed API key", bearer: "pbk_short", wantCode: connect.CodeUnauthenticated},
		{name: "an API key nobody stored", bearer: unstoredKey.Key, keyLive: new(false), wantCode: connect.CodeUnauthenticated},
		{name: "a stored API key", bearer: storedKey.Key, keyLive: new(true), wantRead: true},
		{name: "the service token", bearer: serviceSecret, wantRead: true},
		{name: "an operator's session", bearer: issueTestAdminToken(uuid.NewString(), testUserPublicID, auth.RoleTenantAdmin), wantRead: true},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			if err != nil {
				t.Fatalf("sqlmock.New: %v", err)
			}
			t.Cleanup(func() { _ = db.Close() })
			api, err := newTestAPI(db, nil, dbmodels.New(db), &testStorageProvider{}, slog.New(slog.DiscardHandler), nil, nil)
			if err != nil {
				t.Fatalf("new admin API: %v", err)
			}
			api.server.serviceToken = testutil.ServiceToken(t, serviceSecret)
			if tc.keyLive != nil {
				prefix, _ := tenantapikeys.Parse(tc.bearer)
				mock.ExpectQuery(regexp.QuoteMeta(dbmodels.TenantApiKeyIsLive)).
					WithArgs(prefix, tenantapikeys.Hash(tc.bearer)).
					WillReturnRows(sqlmock.NewRows([]string{"live"}).AddRow(*tc.keyLive))
			}

			handler := handlerFromServer(api.server)
			var read atomic.Int64
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				r.Body = countingBody{ReadCloser: r.Body, read: &read}
				handler.ServeHTTP(w, r)
			}))
			t.Cleanup(server.Close)

			client := publiraadminv1connect.NewAdminSeriesServiceClient(connect.NewClient(connecthttp.NewTransport(server.Client(), server.URL)))
			ctx := context.Background()
			if tc.bearer != "" {
				ctx = testutil.WithBearer(ctx, tc.bearer)
			}
			_, err = client.UploadEpisodeImages(ctx, &publiraadminv1.UploadEpisodeImagesRequest{
				Tenant:      &publirattypesv1.TenantContext{TenantId: uuid.NewString()},
				EpisodeId:   uuid.NewString(),
				ArchiveData: make([]byte, 1<<20),
			})

			if tc.wantRead {
				if read.Load() == 0 {
					t.Fatalf("read none of the request, want it read once the credential is accepted (err = %v)", err)
				}
				return
			}
			if code := connect.CodeOf(err); code != tc.wantCode {
				t.Fatalf("UploadEpisodeImages code = %v, want %v (err = %v)", code, tc.wantCode, err)
			}
			if n := read.Load(); n != 0 {
				t.Fatalf("read %d bytes of the request, want it refused before any is read", n)
			}
			if err := mock.ExpectationsWereMet(); err != nil {
				t.Fatalf("sqlmock expectations: %v", err)
			}
		})
	}
}
