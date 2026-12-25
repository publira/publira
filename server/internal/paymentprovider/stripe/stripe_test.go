package stripe

import (
	"net/url"
	"testing"
)

func TestWithSessionIDHasStripeNameTheSession(t *testing.T) {
	got, err := withSessionID("https://store.example/series/S/episodes/E?checkout=success")
	if err != nil {
		t.Fatalf("withSessionID: %v", err)
	}
	parsed, err := url.Parse(got)
	if err != nil {
		t.Fatal(err)
	}
	if parsed.Query().Get("checkout") != "success" || parsed.Query().Get("session_id") != "{CHECKOUT_SESSION_ID}" {
		t.Fatalf("query = %q", parsed.RawQuery)
	}
}
