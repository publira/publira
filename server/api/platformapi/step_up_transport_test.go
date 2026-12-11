package platformapi

import (
	"net/http"
	"net/http/httptest"
	"time"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/testutil"
)

// reauthenticatedTransport stands in for an operator who has confirmed it's
// them. A request to one of stepUpProcedures that carries a session and no
// step-up token goes out with one earned on that session, so a test of what
// such an RPC does is not also a test of the re-authentication in front of it.
// A request that names a step-up token of its own is sent as it is.
type reauthenticatedTransport struct {
	base http.RoundTripper
}

func (t reauthenticatedTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	if _, stepUp := stepUpProcedures[req.URL.Path]; !stepUp || req.Header.Get(StepUpHeader) != "" {
		return t.base.RoundTrip(req)
	}
	bearer, ok := auth.BearerToken(req.Header.Get("Authorization"))
	if !ok {
		return t.base.RoundTrip(req)
	}
	claims, err := testutil.TokenManager().Verify(bearer, auth.AudiencePlatform)
	if err != nil {
		return t.base.RoundTrip(req)
	}
	sessionID, _, ok := claims.SessionID()
	if !ok {
		return t.base.RoundTrip(req)
	}
	token, _, err := testutil.TokenManager().IssuePlatformStepUpToken(claims.Subject, sessionID, claims.CredentialsVersion, time.Now())
	if err != nil {
		return nil, err
	}
	req = req.Clone(req.Context())
	req.Header.Set(StepUpHeader, token)
	return t.base.RoundTrip(req)
}

// newPlatformTestServer serves handler to a client whose requests go through
// reauthenticatedTransport. sessionOnlyClient reaches the same server without
// it, for the tests of the step-up itself.
func newPlatformTestServer(handler http.Handler) *httptest.Server {
	server := httptest.NewServer(handler)
	client := server.Client()
	client.Transport = reauthenticatedTransport{base: client.Transport}
	return server
}

// sessionOnlyClient reaches server, started by newPlatformTestServer, with the
// requests it is given and nothing added to them.
func sessionOnlyClient(server *httptest.Server) *http.Client {
	transport := server.Client().Transport
	if reauthenticated, ok := transport.(reauthenticatedTransport); ok {
		transport = reauthenticated.base
	}
	return &http.Client{Transport: transport}
}
