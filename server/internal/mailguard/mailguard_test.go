package mailguard

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"testing"
	"time"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/clientip"
	"github.com/publira/publira/server/internal/platformpolicy"
	"github.com/publira/publira/server/internal/ratelimit"
	"github.com/publira/publira/server/internal/testutil"
)

// The windows are aligned to the epoch, so a test that wants to sit inside one
// starts from an instant that is not itself a boundary.
var testStart = time.Date(2026, 9, 10, 12, 30, 0, 0, time.UTC)

type fakeClock struct {
	now time.Time
}

func (c *fakeClock) Now() time.Time {
	return c.now
}

func (c *fakeClock) advance(d time.Duration) {
	c.now = c.now.Add(d)
}

// newTestGuard drives the guard and its counters from one clock, so a window
// passes exactly when the test says it does.
func newTestGuard(t *testing.T, perAddress, perSource platformpolicy.HourDay) (*Guard, *fakeClock) {
	t.Helper()

	policy := platformpolicy.Defaults()
	policy.MailRequestsPerAddress = perAddress
	policy.MailRequestsPerSource = perSource
	clock := &fakeClock{now: testStart}
	limiter := ratelimit.NewWithClock(ratelimit.NewMemoryStoreWithClock(clock.Now), clock.Now)
	return New(limiter, platformpolicy.Fixed(policy), slog.Default()), clock
}

// callFrom is the context of an RPC whose client address was determined as
// source.
func callFrom(t *testing.T, source string) context.Context {
	t.Helper()
	ctx, _ := testutil.NewServerContext(t.Context())
	return clientip.NewContext(ctx, source)
}

const (
	testScope      = "11111111-1111-4111-8111-111111111111"
	testOtherScope = "22222222-2222-4222-8222-222222222222"
	testAddress    = "member@example.com"
	testSource     = "203.0.113.10"
)

func TestGuardRefusesPastTheMailboxAllowance(t *testing.T) {
	const allowance = 3
	guard, _ := newTestGuard(t, platformpolicy.HourDay{PerHour: allowance, PerDay: 100}, platformpolicy.HourDay{PerHour: 1000, PerDay: 1000})

	for attempt := 1; attempt <= allowance; attempt++ {
		if err := guard.Allow(callFrom(t, testSource), testScope, testAddress); err != nil {
			t.Fatalf("attempt %d = %v, want the first %d allowed", attempt, err, allowance)
		}
	}

	err := guard.Allow(callFrom(t, testSource), testScope, testAddress)
	if connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("attempt %d code = %v, want resource_exhausted (err=%v)", allowance+1, connect.CodeOf(err), err)
	}
}

func TestGuardStartsAFreshAllowanceWhenTheWindowPasses(t *testing.T) {
	guard, clock := newTestGuard(t, platformpolicy.HourDay{PerHour: 1, PerDay: 100}, platformpolicy.HourDay{PerHour: 1000, PerDay: 1000})

	if err := guard.Allow(callFrom(t, testSource), testScope, testAddress); err != nil {
		t.Fatalf("the first request = %v, want it allowed", err)
	}
	if err := guard.Allow(callFrom(t, testSource), testScope, testAddress); err == nil {
		t.Fatal("the second request in the window = allowed, want it refused")
	}

	// The hour this address started in runs to 13:00, so it is still the same
	// hour one instant before that.
	clock.advance(30*time.Minute - time.Nanosecond)
	if err := guard.Allow(callFrom(t, testSource), testScope, testAddress); err == nil {
		t.Fatal("a request at the last instant of the window = allowed, want it refused")
	}

	clock.advance(time.Nanosecond)
	if err := guard.Allow(callFrom(t, testSource), testScope, testAddress); err != nil {
		t.Fatalf("the first request of the next window = %v, want a fresh allowance", err)
	}
}

// The daily budget is what a caller pacing itself under the hourly one still
// runs into.
func TestGuardKeepsTheDailyBudgetAcrossWindows(t *testing.T) {
	guard, clock := newTestGuard(t, platformpolicy.HourDay{PerHour: 1, PerDay: 2}, platformpolicy.HourDay{PerHour: 1000, PerDay: 1000})

	for hour := range 2 {
		if err := guard.Allow(callFrom(t, testSource), testScope, testAddress); err != nil {
			t.Fatalf("the request in hour %d = %v, want it allowed", hour, err)
		}
		clock.advance(time.Hour)
	}

	if err := guard.Allow(callFrom(t, testSource), testScope, testAddress); err == nil {
		t.Fatal("the third request of the day = allowed, want the daily budget to refuse it")
	}
}

// One mailbox holds one inbox however it is spelled, so the allowance follows
// the mailbox rather than the spelling.
func TestGuardTreatsOneMailboxWrittenTwoWaysAsOne(t *testing.T) {
	guard, _ := newTestGuard(t, platformpolicy.HourDay{PerHour: 1, PerDay: 100}, platformpolicy.HourDay{PerHour: 1000, PerDay: 1000})

	if err := guard.Allow(callFrom(t, testSource), testScope, " Member@Example.com "); err != nil {
		t.Fatalf("the first request = %v, want it allowed", err)
	}
	if err := guard.Allow(callFrom(t, testSource), testScope, testAddress); err == nil {
		t.Fatal("the same mailbox in another spelling = allowed, want one allowance for one inbox")
	}
}

// A sub-address tag is one more way of writing the same inbox, so rotating tags
// spends that inbox's one allowance rather than opening a new one per tag.
func TestGuardChargesTheSubAddressedVariantsOfOneInboxAsOne(t *testing.T) {
	guard, _ := newTestGuard(t, platformpolicy.HourDay{PerHour: 1, PerDay: 100}, platformpolicy.HourDay{PerHour: 1000, PerDay: 1000})

	if err := guard.Allow(callFrom(t, testSource), testScope, "john+1@example.com"); err != nil {
		t.Fatalf("the first tag = %v, want it allowed", err)
	}
	for _, address := range []string{"john+2@example.com", "John@Example.com"} {
		err := guard.Allow(callFrom(t, testSource), testScope, address)
		if connect.CodeOf(err) != connect.CodeResourceExhausted {
			t.Fatalf("%s code = %v, want resource_exhausted from the inbox's one allowance (err=%v)", address, connect.CodeOf(err), err)
		}
	}

	if err := guard.Allow(callFrom(t, testSource), testScope, "jane@example.com"); err != nil {
		t.Fatalf("another inbox = %v, want an allowance of its own", err)
	}
}

// A storefront's traffic must not spend the allowance the reader of another one
// needs for their own password reset.
func TestGuardKeepsScopesApart(t *testing.T) {
	guard, _ := newTestGuard(t, platformpolicy.HourDay{PerHour: 1, PerDay: 100}, platformpolicy.HourDay{PerHour: 1000, PerDay: 1000})

	if err := guard.Allow(callFrom(t, testSource), testScope, testAddress); err != nil {
		t.Fatalf("the first scope's request = %v, want it allowed", err)
	}
	if err := guard.Allow(callFrom(t, testSource), testOtherScope, testAddress); err != nil {
		t.Fatalf("another scope's request = %v, want an allowance of its own", err)
	}
	if err := guard.Allow(callFrom(t, testSource), PlatformScope, testAddress); err != nil {
		t.Fatalf("the platform console's request = %v, want an allowance of its own", err)
	}
}

// What bounds one origin spreading itself over addresses and scopes is the
// origin's own allowance, which no scope is part of.
func TestGuardChargesOneOriginAcrossAddressesAndScopes(t *testing.T) {
	guard, _ := newTestGuard(t, platformpolicy.HourDay{PerHour: 1000, PerDay: 1000}, platformpolicy.HourDay{PerHour: 2, PerDay: 100})

	if err := guard.Allow(callFrom(t, testSource), testScope, "first@example.com"); err != nil {
		t.Fatalf("the first request = %v, want it allowed", err)
	}
	if err := guard.Allow(callFrom(t, testSource), testOtherScope, "second@example.com"); err != nil {
		t.Fatalf("the second request = %v, want it allowed", err)
	}
	if err := guard.Allow(callFrom(t, testSource), PlatformScope, "third@example.com"); err == nil {
		t.Fatal("a third address from the same origin = allowed, want the origin's allowance to refuse it")
	}
	if err := guard.Allow(callFrom(t, "198.51.100.7"), testScope, "fourth@example.com"); err != nil {
		t.Fatalf("another origin's request = %v, want an allowance of its own", err)
	}
}

// An IPv6 client sends from any address of its /64, so the origin is the /64:
// a new address in it per request buys no allowance of its own.
func TestGuardChargesOneIPv6PrefixAsOneOrigin(t *testing.T) {
	guard, _ := newTestGuard(t, platformpolicy.HourDay{PerHour: 1000, PerDay: 1000}, platformpolicy.HourDay{PerHour: 2, PerDay: 100})

	if err := guard.Allow(callFrom(t, "2001:db8:1:2::1"), testScope, "first@example.com"); err != nil {
		t.Fatalf("the first request = %v, want it allowed", err)
	}
	if err := guard.Allow(callFrom(t, "2001:db8:1:2:ffff:ffff:ffff:ffff"), testScope, "second@example.com"); err != nil {
		t.Fatalf("the second request = %v, want it allowed", err)
	}
	if err := guard.Allow(callFrom(t, "2001:db8:1:2::abcd"), testScope, "third@example.com"); connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("a third address of the same /64 code = %v, want resource_exhausted (err=%v)", connect.CodeOf(err), err)
	}
	if err := guard.Allow(callFrom(t, "2001:db8:1:3::1"), testScope, "fourth@example.com"); err != nil {
		t.Fatalf("a request from the next /64 = %v, want an allowance of its own", err)
	}
}

// The forms this guards answer a registered address exactly as they answer a
// free one, and a refusal that named one of them would give that away.
func TestGuardRefusesEveryAddressTheSameWay(t *testing.T) {
	guard, _ := newTestGuard(t, platformpolicy.HourDay{PerHour: 1000, PerDay: 1000}, platformpolicy.HourDay{PerHour: 1, PerDay: 100})

	if err := guard.Allow(callFrom(t, testSource), testScope, "registered@example.com"); err != nil {
		t.Fatalf("the first request = %v, want it allowed", err)
	}

	registered := guard.Allow(callFrom(t, testSource), testScope, "registered@example.com")
	free := guard.Allow(callFrom(t, testSource), testScope, "free@example.com")
	if registered == nil || free == nil {
		t.Fatalf("refusals = %v and %v, want both refused", registered, free)
	}
	if registered.Error() != free.Error() {
		t.Fatalf("the registered address is refused with %q and the free one with %q, want one answer", registered, free)
	}
	if connect.CodeOf(registered) != connect.CodeOf(free) {
		t.Fatalf("codes = %v and %v, want one answer", connect.CodeOf(registered), connect.CodeOf(free))
	}
}

// A stranger held off by the origin's allowance must not have spent the mailbox
// allowance of every address they named on the way there, or refusing them
// would itself be the flood the mailbox rule exists to stop.
func TestGuardDoesNotSpendTheMailboxAllowanceOnARefusedOrigin(t *testing.T) {
	guard, _ := newTestGuard(t, platformpolicy.HourDay{PerHour: 1, PerDay: 100}, platformpolicy.HourDay{PerHour: 1, PerDay: 100})

	if err := guard.Allow(callFrom(t, testSource), testScope, "first@example.com"); err != nil {
		t.Fatalf("the first request = %v, want it allowed", err)
	}
	if err := guard.Allow(callFrom(t, testSource), testScope, testAddress); err == nil {
		t.Fatal("a second request from the same origin = allowed, want it refused")
	}

	// The mailbox that request named received nothing, so its own allowance is
	// untouched when it asks from somewhere else.
	if err := guard.Allow(callFrom(t, "198.51.100.7"), testScope, testAddress); err != nil {
		t.Fatalf("the mailbox's own request = %v, want its allowance intact", err)
	}
}

// A refusal says how long the wait is, so a reader can be told when to come
// back instead of being left to guess.
func TestGuardSaysHowLongToWait(t *testing.T) {
	guard, _ := newTestGuard(t, platformpolicy.HourDay{PerHour: 1, PerDay: 100}, platformpolicy.HourDay{PerHour: 1000, PerDay: 1000})

	if err := guard.Allow(callFrom(t, testSource), testScope, testAddress); err != nil {
		t.Fatalf("the first request = %v, want it allowed", err)
	}
	ctx, info := testutil.NewServerContext(t.Context())
	err := guard.Allow(clientip.NewContext(ctx, testSource), testScope, testAddress)
	if connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("code = %v, want resource_exhausted (err=%v)", connect.CodeOf(err), err)
	}
	// The hour this address is in has half of itself left to run.
	if got := info.ResponseHeader().Get("Retry-After"); got != "1800" {
		t.Fatalf("Retry-After = %q, want the 1800s left of the window", got)
	}
}

func TestGuardAllowEachGivesBackWhatARefusedBatchSpent(t *testing.T) {
	guard, _ := newTestGuard(t, platformpolicy.HourDay{PerHour: 1, PerDay: 100}, platformpolicy.HourDay{PerHour: 2, PerDay: 100})
	addresses := []string{"first@example.com", "second@example.com", "third@example.com"}

	err := guard.AllowEach(callFrom(t, testSource), testScope, addresses)
	if connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("AllowEach over the origin's allowance code = %v, want resource_exhausted (err=%v)", connect.CodeOf(err), err)
	}

	// Nothing was mailed, so the origin and both mailboxes charged before the
	// refusal have their allowance back.
	if err := guard.AllowEach(callFrom(t, testSource), testScope, addresses[:2]); err != nil {
		t.Fatalf("AllowEach within the allowance after the refusal = %v, want it allowed", err)
	}
}

// guardEntries are the two ways to charge one address, which have to agree on
// what they answer and on what a refusal costs.
var guardEntries = []struct {
	name  string
	allow func(guard *Guard, ctx context.Context, address string) error
}{
	{"Allow", func(guard *Guard, ctx context.Context, address string) error {
		return guard.Allow(ctx, testScope, address)
	}},
	{"AllowEach", func(guard *Guard, ctx context.Context, address string) error {
		return guard.AllowEach(ctx, testScope, []string{address})
	}},
}

// The origin's allowance bounds the mail one origin causes, and a request
// refused on the mailbox's causes none.
func TestGuardDoesNotSpendTheOriginAllowanceOnARefusedMailbox(t *testing.T) {
	for _, entry := range guardEntries {
		t.Run(entry.name, func(t *testing.T) {
			guard, _ := newTestGuard(t, platformpolicy.HourDay{PerHour: 1, PerDay: 100}, platformpolicy.HourDay{PerHour: 3, PerDay: 3})

			if err := entry.allow(guard, callFrom(t, testSource), testAddress); err != nil {
				t.Fatalf("the first request = %v, want it allowed", err)
			}
			for attempt := 1; attempt <= 5; attempt++ {
				if err := entry.allow(guard, callFrom(t, testSource), testAddress); connect.CodeOf(err) != connect.CodeResourceExhausted {
					t.Fatalf("repeat %d code = %v, want resource_exhausted from the mailbox's allowance (err=%v)", attempt, connect.CodeOf(err), err)
				}
			}

			// One of the origin's three went to the mail that was sent, so two
			// are left, and no more than two.
			for _, address := range []string{"second@example.com", "third@example.com"} {
				if err := entry.allow(guard, callFrom(t, testSource), address); err != nil {
					t.Fatalf("%s = %v, want the origin's allowance intact after the refusals", address, err)
				}
			}
			if err := entry.allow(guard, callFrom(t, testSource), "fourth@example.com"); connect.CodeOf(err) != connect.CodeResourceExhausted {
				t.Fatalf("a fourth mail from the origin code = %v, want resource_exhausted (err=%v)", connect.CodeOf(err), err)
			}
		})
	}
}

// failingStore counts in memory until failAfter charges have been made, and
// answers every later one with an error.
type failingStore struct {
	*ratelimit.MemoryStore
	failAfter int
}

func (s *failingStore) Incr(ctx context.Context, key string, ttl time.Duration) (int64, error) {
	if s.failAfter == 0 {
		return 0, errors.New("counters unreachable")
	}
	s.failAfter--
	return s.MemoryStore.Incr(ctx, key, ttl)
}

// A limiter that cannot count sends no mail, whichever of the two allowances it
// failed on.
func TestGuardRefusesWhenTheLimiterFails(t *testing.T) {
	for _, entry := range guardEntries {
		for _, failure := range []struct {
			name      string
			failAfter int
		}{
			{"on the origin's allowance", 0},
			// The origin is charged against an hourly and a daily rule first.
			{"on the mailbox's allowance", 2},
		} {
			t.Run(entry.name+" "+failure.name, func(t *testing.T) {
				store := &failingStore{MemoryStore: ratelimit.NewMemoryStore(), failAfter: failure.failAfter}
				guard := New(ratelimit.New(store), platformpolicy.Fixed(platformpolicy.Defaults()), slog.Default())

				if err := entry.allow(guard, callFrom(t, testSource), testAddress); connect.CodeOf(err) != connect.CodeInternal {
					t.Fatalf("code = %v, want internal (err=%v)", connect.CodeOf(err), err)
				}
				if store.failAfter != 0 {
					t.Fatalf("%d charges left before the failure, want it reached", store.failAfter)
				}
			})
		}
	}
}

// countingPolicy answers policy and counts the reads.
type countingPolicy struct {
	policy platformpolicy.Policy
	reads  int
}

func (c *countingPolicy) Policy(context.Context) (platformpolicy.Policy, error) {
	c.reads++
	return c.policy, nil
}

// A caller that charges inside a transaction reads the limits beforehand, so
// the charge itself reads nothing.
func TestResolvedChargesUnderTheLimitsItRead(t *testing.T) {
	policy := platformpolicy.Defaults()
	policy.MailRequestsPerAddress = platformpolicy.HourDay{PerHour: 1, PerDay: 100}
	source := &countingPolicy{policy: policy}
	guard := New(testutil.Limiter(), source, slog.Default())

	resolved, err := guard.Resolve(callFrom(t, testSource), testScope)
	if err != nil {
		t.Fatalf("Resolve = %v", err)
	}
	if err := resolved.AllowEach(callFrom(t, testSource), []string{testAddress}); err != nil {
		t.Fatalf("AllowEach within the allowance = %v, want it allowed", err)
	}
	if err := resolved.AllowEach(callFrom(t, testSource), []string{testAddress}); connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("AllowEach past the mailbox allowance = %v, want resource_exhausted", err)
	}
	if source.reads != 1 {
		t.Fatalf("policy reads = %d, want only Resolve's", source.reads)
	}
}

func TestRulesPairAnHourlyBurstWithADailyBudget(t *testing.T) {
	rules := Rules(platformpolicy.HourDay{PerHour: 5, PerDay: 20})

	want := []ratelimit.Rule{
		{Limit: 5, Window: time.Hour},
		{Limit: 20, Window: 24 * time.Hour},
	}
	if fmt.Sprint(rules) != fmt.Sprint(want) {
		t.Fatalf("rules = %v, want %v", rules, want)
	}
}

// A caller that reads no settings of its own still gets a limit, rather than a
// form with no bound on the mail it causes.
func TestNewDefaultLimitsAnUnconfiguredCaller(t *testing.T) {
	guard := NewDefault()
	// The policy is what this case is about. Its counters move to a clock that
	// stays inside one window, so an hour turning over mid-case refills nothing.
	guard.limiter = testutil.Limiter()
	allowance := platformpolicy.Defaults().MailRequestsPerAddress.PerHour

	for attempt := 1; attempt <= allowance; attempt++ {
		if err := guard.Allow(callFrom(t, testSource), testScope, testAddress); err != nil {
			t.Fatalf("attempt %d = %v, want the first %d allowed", attempt, err, allowance)
		}
	}
	if err := guard.Allow(callFrom(t, testSource), testScope, testAddress); connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("attempt %d = %v, want the default allowance to refuse it", allowance+1, err)
	}
}

type failingPolicy struct{}

func (failingPolicy) Policy(context.Context) (platformpolicy.Policy, error) {
	return platformpolicy.Policy{}, errors.New("database unreachable")
}

// A policy that cannot be resolved sends no mail: guessing a limit would be
// either no limit or one the operator never chose.
func TestGuardRefusesWhenThePolicyCannotBeResolved(t *testing.T) {
	guard := New(ratelimit.New(ratelimit.NewMemoryStore()), failingPolicy{}, slog.Default())

	if err := guard.Allow(callFrom(t, testSource), testScope, testAddress); connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("Allow = %v, want internal", err)
	}
	if _, err := guard.Resolve(callFrom(t, testSource), testScope); connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("Resolve = %v, want internal", err)
	}
}
