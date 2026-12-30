package dayroll

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/revalidate"
	"github.com/publira/publira/server/internal/tenantday"
)

type revalidateCall struct {
	tenantID string
	tags     []string
}

type stubRevalidator struct {
	calls []revalidateCall
	err   error
}

func (s *stubRevalidator) RevalidateTags(_ context.Context, tenantID uuid.UUID, tags []string) error {
	s.calls = append(s.calls, revalidateCall{tenantID: tenantID.String(), tags: tags})
	return s.err
}

// expectCalls checks that the calls since the last check are one per tenant in
// want, in order, each made for that tenant and naming that tenant's tag.
func (s *stubRevalidator) expectCalls(t *testing.T, when string, want ...tenantday.Tenant) {
	t.Helper()
	wantCalls := make([]revalidateCall, 0, len(want))
	for _, tenant := range want {
		wantCalls = append(wantCalls, revalidateCall{
			tenantID: tenant.ID.String(),
			tags:     []string{"tenant:" + tenant.ID.String() + ":today"},
		})
	}
	if !slices.EqualFunc(s.calls, wantCalls, func(got, want revalidateCall) bool {
		return got.tenantID == want.tenantID && slices.Equal(got.tags, want.tags)
	}) {
		t.Fatalf("revalidate calls %s = %v, want %v", when, s.calls, wantCalls)
	}
	s.calls = nil
}

func quietLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

var (
	seoul       = tenantday.Tenant{ID: uuid.MustParse("018f0e6a-0000-7000-8000-000000000001"), TimeZone: "Asia/Seoul"}
	losAngeles  = tenantday.Tenant{ID: uuid.MustParse("018f0e6a-0000-7000-8000-000000000002"), TimeZone: "America/Los_Angeles"}
	unloadable  = tenantday.Tenant{ID: uuid.MustParse("018f0e6a-0000-7000-8000-000000000003"), TimeZone: "Mars/Olympus_Mons"}
	everyTenant = func(tenants ...tenantday.Tenant) Lister {
		return func(context.Context) ([]tenantday.Tenant, error) { return tenants, nil }
	}
)

func at(t *testing.T, value string) time.Time {
	t.Helper()
	parsed, err := time.Parse(time.RFC3339, value)
	if err != nil {
		t.Fatalf("parse %q: %v", value, err)
	}
	return parsed
}

func TestRunOnceDropsEveryTenantOnItsFirstPass(t *testing.T) {
	reval := &stubRevalidator{}
	runner := New(everyTenant(seoul, losAngeles), reval, quietLogger())

	runner.RunOnce(context.Background(), at(t, "2026-03-02T12:00:00Z"))

	reval.expectCalls(t, "on the first pass", seoul, losAngeles)
}

func TestRunOnceDropsOncePerDay(t *testing.T) {
	reval := &stubRevalidator{}
	runner := New(everyTenant(seoul), reval, quietLogger())

	// Three passes inside one Seoul day, then one after its midnight.
	runner.RunOnce(context.Background(), at(t, "2026-03-02T01:00:00Z"))
	runner.RunOnce(context.Background(), at(t, "2026-03-02T09:00:00Z"))
	runner.RunOnce(context.Background(), at(t, "2026-03-02T14:00:00Z"))
	reval.expectCalls(t, "within one day", seoul)

	runner.RunOnce(context.Background(), at(t, "2026-03-02T15:30:00Z"))
	reval.expectCalls(t, "after midnight", seoul)
}

// 15:00 UTC is already the next day in Seoul and still the day before in Los
// Angeles, which is what makes one pass turn one tenant over and not the other.
func TestRunOnceFollowsEachTenantsOwnMidnight(t *testing.T) {
	reval := &stubRevalidator{}
	runner := New(everyTenant(seoul, losAngeles), reval, quietLogger())

	runner.RunOnce(context.Background(), at(t, "2026-03-02T12:00:00Z"))
	reval.expectCalls(t, "on the first pass", seoul, losAngeles)

	runner.RunOnce(context.Background(), at(t, "2026-03-02T15:30:00Z"))
	reval.expectCalls(t, "after Seoul's midnight", seoul)
}

// Los Angeles changes its clocks at 02:00, so the changeover day starts at one
// offset from UTC and ends at another, and is 23 or 25 hours long.
func TestRunOnceFollowsMidnightAcrossADaylightSavingChange(t *testing.T) {
	tests := map[string]struct {
		changeoverStarts string
		changeoverEnds   string
	}{
		"spring forward": {changeoverStarts: "2026-03-08T08:00:00Z", changeoverEnds: "2026-03-09T07:00:00Z"},
		"fall back":      {changeoverStarts: "2026-11-01T07:00:00Z", changeoverEnds: "2026-11-02T08:00:00Z"},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			reval := &stubRevalidator{}
			runner := New(everyTenant(losAngeles), reval, quietLogger())
			starts, ends := at(t, tt.changeoverStarts), at(t, tt.changeoverEnds)

			runner.RunOnce(context.Background(), starts.Add(-time.Second))
			reval.expectCalls(t, "on the day before the change", losAngeles)
			runner.RunOnce(context.Background(), starts)
			reval.expectCalls(t, "at the start of the changeover day", losAngeles)
			runner.RunOnce(context.Background(), ends.Add(-time.Second))
			reval.expectCalls(t, "at the end of the changeover day")
			runner.RunOnce(context.Background(), ends)
			reval.expectCalls(t, "at the start of the day after the change", losAngeles)
		})
	}
}

// The date held from the old zone is ahead of the one the new zone is on, so
// the runner has to turn the tenant back a day, and then follow the new zone's
// midnight rather than the old one's.
func TestRunOnceFollowsATenantWhoseTimeZoneChanged(t *testing.T) {
	reval := &stubRevalidator{}
	tenant := seoul
	runner := New(func(context.Context) ([]tenantday.Tenant, error) {
		return []tenantday.Tenant{tenant}, nil
	}, reval, quietLogger())

	// 3 March in Seoul and still 2 March in Los Angeles.
	runner.RunOnce(context.Background(), at(t, "2026-03-02T15:30:00Z"))
	reval.expectCalls(t, "in the old zone", tenant)

	tenant.TimeZone = losAngeles.TimeZone
	runner.RunOnce(context.Background(), at(t, "2026-03-02T15:31:00Z"))
	reval.expectCalls(t, "on the first pass in the new zone", tenant)
	runner.RunOnce(context.Background(), at(t, "2026-03-03T07:59:59Z"))
	reval.expectCalls(t, "before the new zone's midnight")
	runner.RunOnce(context.Background(), at(t, "2026-03-03T08:00:00Z"))
	reval.expectCalls(t, "at the new zone's midnight", tenant)
	runner.RunOnce(context.Background(), at(t, "2026-03-03T15:30:00Z"))
	reval.expectCalls(t, "after the old zone's midnight")
}

func TestRunOnceRetriesATenantWhoseDropFailed(t *testing.T) {
	reval := &stubRevalidator{err: errors.New("web-storefront is unreachable")}
	runner := New(everyTenant(seoul), reval, quietLogger())

	runner.RunOnce(context.Background(), at(t, "2026-03-02T12:00:00Z"))
	reval.expectCalls(t, "on the pass that fails", seoul)

	reval.err = nil
	runner.RunOnce(context.Background(), at(t, "2026-03-02T12:01:00Z"))
	reval.expectCalls(t, "on the pass after the failure", seoul)
}

func TestRunOnceLeavesTheOtherTenantsWhenOneZoneWillNotLoad(t *testing.T) {
	reval := &stubRevalidator{}
	runner := New(everyTenant(unloadable, seoul), reval, quietLogger())

	runner.RunOnce(context.Background(), at(t, "2026-03-02T12:00:00Z"))

	reval.expectCalls(t, "with one zone unusable", seoul)
}

func TestRunOnceDropsNothingWhenTheTenantsCannotBeListed(t *testing.T) {
	reval := &stubRevalidator{}
	failing := func(context.Context) ([]tenantday.Tenant, error) {
		return nil, errors.New("the database is unreachable")
	}
	runner := New(failing, reval, quietLogger())

	runner.RunOnce(context.Background(), at(t, "2026-03-02T12:00:00Z"))

	reval.expectCalls(t, "with no tenant list")
}

func TestRunOnceRecordsTheDayWithNoRevalidatorConfigured(t *testing.T) {
	runner := New(everyTenant(seoul), (*revalidate.Requester)(nil), quietLogger())

	runner.RunOnce(context.Background(), at(t, "2026-03-02T12:00:00Z"))

	if got := runner.rolled[seoul.ID]; got != "2026-03-02" {
		t.Fatalf("recorded day = %q, want 2026-03-02", got)
	}
}
