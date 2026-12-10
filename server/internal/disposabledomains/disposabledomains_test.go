package disposabledomains

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/publira/publira/server/internal/platformpolicy"
	"github.com/publira/publira/server/internal/publicaddr"
)

// loopback is where httptest serves the lists of these tests. The client
// refuses it unless the operator allows it, so the tests allow it the way an
// operator allows an internal mirror.
var loopback = []netip.Prefix{netip.MustParsePrefix("127.0.0.1/32")}

// listServer serves body with status, and counts the requests it answers.
type listServer struct {
	mu       sync.Mutex
	status   int
	body     string
	requests int
}

func (s *listServer) set(status int, body string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.status, s.body = status, body
}

func (s *listServer) count() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.requests
}

func (s *listServer) ServeHTTP(w http.ResponseWriter, _ *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.requests++
	w.WriteHeader(s.status)
	_, _ = w.Write([]byte(s.body))
}

// clock is a time a test moves forward past the refresh interval.
type clock struct {
	mu  sync.Mutex
	now time.Time
}

func (c *clock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *clock) advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

// policySource answers a policy naming url, or err, and lets a test change
// either between lookups.
type policySource struct {
	mu  sync.Mutex
	url string
	err error
}

func (s *policySource) set(url string, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.url, s.err = url, err
}

func (s *policySource) Policy(context.Context) (platformpolicy.Policy, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return platformpolicy.Policy{}, s.err
	}
	policy := platformpolicy.Defaults()
	policy.DisposableEmailDomainsURL = s.url
	return policy, nil
}

// newRemoteList returns a List whose policy names a server answering status
// and body, on a clock the test moves.
func newRemoteList(t *testing.T, status int, body string) (*List, *listServer, *clock) {
	t.Helper()
	list, server, _, c := newListWithPolicy(t, status, body)
	return list, server, c
}

func newListWithPolicy(t *testing.T, status int, body string) (*List, *listServer, *policySource, *clock) {
	t.Helper()
	server := &listServer{status: status, body: body}
	ts := httptest.NewServer(server)
	t.Cleanup(ts.Close)
	source := &policySource{url: ts.URL}
	list := New(source, loopback, nil)
	c := &clock{now: time.Unix(0, 0)}
	list.Now = c.Now
	return list, server, source, c
}

// isDisposable is IsDisposable for a policy that answers.
func isDisposable(t *testing.T, list *List, domain string) bool {
	t.Helper()
	disposable, err := list.IsDisposable(context.Background(), domain)
	if err != nil {
		t.Fatalf("IsDisposable(%q): %v", domain, err)
	}
	return disposable
}

func TestIsDisposableNamesNothingWithNoURL(t *testing.T) {
	t.Parallel()

	list := New(platformpolicy.Fixed(platformpolicy.Defaults()), nil, nil)
	if isDisposable(t, list, "mailinator.com") {
		t.Fatal("IsDisposable(mailinator.com) = true with no URL, want no list")
	}
}

// A policy that cannot be read is the caller's to report: answering "not
// disposable" would quietly switch the list off for every tenant.
func TestIsDisposableReportsAPolicyItCannotRead(t *testing.T) {
	t.Parallel()

	list, server, source, _ := newListWithPolicy(t, http.StatusOK, "first.test\n")
	source.set("", errors.New("database is down"))
	if _, err := list.IsDisposable(context.Background(), "first.test"); err == nil {
		t.Fatal("IsDisposable with an unreadable policy = nil error, want the policy's")
	}
	if got := server.count(); got != 0 {
		t.Fatalf("requests = %d, want no list read without a policy", got)
	}
}

// A URL saved in place of another is read at once, and the list read from
// the old one stops answering.
func TestIsDisposableReadsANewURLAtOnce(t *testing.T) {
	t.Parallel()

	list, _, source, _ := newListWithPolicy(t, http.StatusOK, "first.test\n")
	if !isDisposable(t, list, "first.test") {
		t.Fatal("IsDisposable(first.test) = false, want the first URL's list")
	}

	second := &listServer{status: http.StatusOK, body: "second.test\n"}
	ts := httptest.NewServer(second)
	t.Cleanup(ts.Close)
	source.set(ts.URL, nil)
	if !isDisposable(t, list, "second.test") || isDisposable(t, list, "first.test") {
		t.Fatal("after the URL changed, want the new URL's list alone within the same interval")
	}

	source.set("", nil)
	if isDisposable(t, list, "second.test") {
		t.Fatal("IsDisposable(second.test) = true after the URL was cleared, want no list")
	}
}

// A URL whose host resolves to a loopback, private, or link-local address is
// not read unless the operator allowed that address.
func TestIsDisposableReadsNoListAtAnAddressNotAllowed(t *testing.T) {
	t.Parallel()

	server := &listServer{status: http.StatusOK, body: "first.test\n"}
	ts := httptest.NewServer(server)
	t.Cleanup(ts.Close)
	list := New(&policySource{url: ts.URL}, nil, nil)
	if isDisposable(t, list, "first.test") {
		t.Fatal("IsDisposable(first.test) = true, want no list read from a loopback address nobody allowed")
	}
	if got := server.count(); got != 0 {
		t.Fatalf("requests = %d, want the connection refused before a request", got)
	}
	if _, err := fetch(context.Background(), newHTTPClient(nil), ts.URL); !errors.Is(err, publicaddr.ErrRestricted) {
		t.Fatalf("fetch from loopback = %v, want %v", err, publicaddr.ErrRestricted)
	}
}

// A redirect is not followed, even to an address the operator allowed: the
// list is read from the URL saved and nowhere else.
func TestIsDisposableFollowsNoRedirect(t *testing.T) {
	t.Parallel()

	target := &listServer{status: http.StatusOK, body: "first.test\n"}
	targetServer := httptest.NewServer(target)
	t.Cleanup(targetServer.Close)
	redirect := httptest.NewServer(http.RedirectHandler(targetServer.URL, http.StatusFound))
	t.Cleanup(redirect.Close)

	list := New(&policySource{url: redirect.URL}, loopback, nil)
	if isDisposable(t, list, "first.test") {
		t.Fatal("IsDisposable(first.test) = true, want no list from a redirect")
	}
	if got := target.count(); got != 0 {
		t.Fatalf("requests to the redirect's target = %d, want none", got)
	}
	_, err := fetch(context.Background(), newHTTPClient(loopback), redirect.URL)
	if err == nil || !strings.Contains(err.Error(), targetServer.URL) {
		t.Fatalf("fetch through a redirect = %v, want an error naming where it redirects", err)
	}
}

func TestIsDisposableMatchesTheDomainAndItsSubdomains(t *testing.T) {
	t.Parallel()

	list, _, _ := newRemoteList(t, http.StatusOK, "# a comment\n\nthrowaway.test\nShouting.Test.\n")
	for domain, want := range map[string]bool{
		"throwaway.test":         true,
		"mx.throwaway.test":      true,
		"a.b.throwaway.test":     true,
		"THROWAWAY.TEST":         true,
		" throwaway.test. ":      true,
		"shouting.test":          true,
		"notthrowaway.test":      false,
		"throwaway.test.example": false,
		"test":                   false,
		"":                       false,
	} {
		if got := isDisposable(t, list, domain); got != want {
			t.Errorf("IsDisposable(%q) = %v, want %v", domain, got, want)
		}
	}
}

// The list is written in ASCII, so a domain typed in Unicode is compared in
// the form its entry takes.
func TestIsDisposableComparesAUnicodeDomainInItsASCIIForm(t *testing.T) {
	t.Parallel()

	list, _, _ := newRemoteList(t, http.StatusOK, "xn--bcher-kva.test\n")
	if !isDisposable(t, list, "mail.Bücher.test") {
		t.Fatal("IsDisposable(mail.Bücher.test) = false, want the entry for xn--bcher-kva.test to match")
	}
}

func TestIsDisposableAnswersFromTheFetchedListOnceItLoads(t *testing.T) {
	t.Parallel()

	list, server, c := newRemoteList(t, http.StatusOK, "first.test\n")
	if !isDisposable(t, list, "first.test") {
		t.Fatal("IsDisposable(first.test) = false, want the fetched list's answer")
	}

	server.set(http.StatusOK, "second.test\n")
	c.advance(refreshInterval - time.Second)
	if !isDisposable(t, list, "first.test") || server.count() != 1 {
		t.Fatalf("within the interval: requests = %d, want the first list served without a fetch", server.count())
	}
	c.advance(time.Second)
	if !isDisposable(t, list, "second.test") || isDisposable(t, list, "first.test") {
		t.Fatal("past the interval, want the list fetched again and replaced wholesale")
	}
}

func TestIsDisposableKeepsTheLastGoodCopyWhileAFetchFails(t *testing.T) {
	t.Parallel()

	for name, failure := range map[string]struct {
		status int
		body   string
	}{
		"an error status":            {http.StatusServiceUnavailable, "try later"},
		"a page that is no list":     {http.StatusOK, "<!doctype html>\n<p>Not here</p>\n"},
		"an empty list":              {http.StatusOK, "# nothing yet\n"},
		"a whole top-level domain":   {http.StatusOK, "first.test\ncom\n"},
		"a list past the size limit": {http.StatusOK, strings.Repeat("x", maxListBytes) + ".test\n"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			list, server, c := newRemoteList(t, http.StatusOK, "first.test\n")
			if !isDisposable(t, list, "first.test") {
				t.Fatal("IsDisposable(first.test) = false before the failure")
			}

			server.set(failure.status, failure.body)
			c.advance(refreshInterval)
			if !isDisposable(t, list, "first.test") {
				t.Fatal("IsDisposable(first.test) = false, want the last good copy while the fetch fails")
			}
			if isDisposable(t, list, "com") {
				t.Fatal("IsDisposable(com) = true, want a refused list never to answer")
			}
			if got := server.count(); got != 2 {
				t.Fatalf("requests = %d, want the failed fetch to wait an interval before the next", got)
			}

			server.set(http.StatusOK, "second.test\n")
			c.advance(refreshInterval)
			if !isDisposable(t, list, "second.test") {
				t.Fatal("IsDisposable(second.test) = false, want the list that loads after the failure")
			}
		})
	}
}

// Until the first read succeeds there is no list, and a failed read waits an
// interval before the next one rather than costing every sign-up a request.
func TestIsDisposableNamesNothingUntilTheFirstFetchSucceeds(t *testing.T) {
	t.Parallel()

	list, server, c := newRemoteList(t, http.StatusBadGateway, "")
	for range 2 {
		if isDisposable(t, list, "first.test") {
			t.Fatal("IsDisposable(first.test) = true, want no list before a read succeeds")
		}
	}
	if got := server.count(); got != 1 {
		t.Fatalf("requests = %d, want the failed fetch to wait an interval before the next", got)
	}

	server.set(http.StatusOK, "first.test\n")
	c.advance(refreshInterval)
	if !isDisposable(t, list, "first.test") {
		t.Fatal("IsDisposable(first.test) = false, want the list once it loads")
	}
}

// A list that accepts the request and never answers costs the lookups one
// fetch timeout, and is then treated as a failed read.
func TestIsDisposableGivesUpOnAListThatNeverAnswers(t *testing.T) {
	t.Parallel()

	release := make(chan struct{})
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-release:
		case <-r.Context().Done():
		}
	}))
	t.Cleanup(ts.Close)
	t.Cleanup(func() { close(release) })
	list := New(&policySource{url: ts.URL}, loopback, nil)
	list.fetchTimeout = 50 * time.Millisecond

	done := make(chan bool, 1)
	go func() {
		disposable, _ := list.IsDisposable(context.Background(), "first.test")
		done <- disposable
	}()
	select {
	case disposable := <-done:
		if disposable {
			t.Fatal("IsDisposable(first.test) = true, want no list from a read that timed out")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("IsDisposable is still waiting on a list that never answers")
	}
}

// A sign-up whose reader gave up must not cut the read short, or the stale
// list would stay in place for another whole interval.
func TestIsDisposableFinishesTheFetchForACanceledCaller(t *testing.T) {
	t.Parallel()

	list, _, _ := newRemoteList(t, http.StatusOK, "first.test\n")
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if disposable, err := list.IsDisposable(ctx, "first.test"); err != nil || !disposable {
		t.Fatalf("IsDisposable(first.test) = %v, %v; want the fetch to load despite the canceled context", disposable, err)
	}
}
