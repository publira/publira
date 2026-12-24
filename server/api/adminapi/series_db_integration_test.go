package adminapi

import (
	"context"
	"slices"
	"strings"
	"testing"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"github.com/publira/publira/server/internal/creatorroles"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// seedTwoTenants returns two tenants that share a server, so the second one
// stands in for "somebody else's data" in isolation checks.
func seedTwoTenants(t *testing.T, env *adminDBEnv) (adminDBTenant, adminDBTenant) {
	t.Helper()

	first := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	second := env.seedTenantWithAdmin(t, "TENANTB", "tenant-b.example.com", "Tenant B", "TBUSER01", "admin@tenant-b.example.com")
	return first, second
}

func TestDBCreateSeriesPersistsAndReadsBack(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()

	created, err := client.CreateSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateSeriesRequest{
		Tenant:             tenant.tenantContext(),
		Title:              "Integration Series",
		Synopsis:           "A series stored in a real database",
		ReadingPeriodHours: 72,
		IsPublished:        true,
	})
	if err != nil {
		t.Fatalf("CreateSeries: %v", err)
	}
	series := created.Series
	if series == nil {
		t.Fatal("CreateSeries returned nil series")
	}
	if series.PublicId == "" {
		t.Fatal("series.public_id is empty")
	}
	if series.Title != "Integration Series" {
		t.Fatalf("series.title = %q, want Integration Series", series.Title)
	}
	if series.Synopsis != "A series stored in a real database" {
		t.Fatalf("series.synopsis = %q", series.Synopsis)
	}
	if series.ReadingPeriodHours != 72 {
		t.Fatalf("series.reading_period_hours = %d, want 72", series.ReadingPeriodHours)
	}
	if !series.IsPublished {
		t.Fatal("series.is_published = false, want true")
	}
	if series.PublishedAt == "" {
		t.Fatal("series.published_at is empty for a published series")
	}

	got, err := client.GetSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetSeriesRequest{
		Tenant:   tenant.tenantContext(),
		PublicId: series.PublicId,
	})
	if err != nil {
		t.Fatalf("GetSeries: %v", err)
	}
	if got.Series.Title != series.Title || got.Series.Synopsis != series.Synopsis {
		t.Fatalf("GetSeries = %+v, want title/synopsis of %+v", got.Series, series)
	}

	listed, err := client.ListSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ListSeriesRequest{
		Tenant: tenant.tenantContext(),
	})
	if err != nil {
		t.Fatalf("ListSeries: %v", err)
	}
	if len(listed.Series) != 1 || listed.Series[0].PublicId != series.PublicId {
		t.Fatalf("ListSeries = %v, want the single created series %s", seriesPublicIDs(listed.Series), series.PublicId)
	}

	// The row must carry the tenant, which is also what RLS filters on.
	if count := env.countRows(t,
		"SELECT count(*) FROM series WHERE public_id = $1 AND tenant_id = $2",
		series.PublicId, tenant.Tenant.ID,
	); count != 1 {
		t.Fatalf("series rows for tenant = %d, want 1", count)
	}
}

func TestDBUpdateSeriesPersistsChanges(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()

	created, err := client.CreateSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateSeriesRequest{
		Tenant:   tenant.tenantContext(),
		Title:    "Draft Title",
		Synopsis: "Draft synopsis",
	})
	if err != nil {
		t.Fatalf("CreateSeries: %v", err)
	}
	publicID := created.Series.PublicId
	if created.Series.IsPublished {
		t.Fatal("series.is_published = true, want an unpublished draft")
	}

	updated, err := client.UpdateSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UpdateSeriesRequest{
		Tenant:             tenant.tenantContext(),
		SeriesId:           env.seriesID(t, publicID),
		Title:              "Published Title",
		Synopsis:           new("Published synopsis"),
		ReadingPeriodHours: new(int32(24)),
		IsPublished:        true,
	})
	if err != nil {
		t.Fatalf("UpdateSeries: %v", err)
	}
	if updated.Series.Title != "Published Title" {
		t.Fatalf("updated title = %q, want Published Title", updated.Series.Title)
	}

	got, err := client.GetSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetSeriesRequest{
		Tenant:   tenant.tenantContext(),
		PublicId: publicID,
	})
	if err != nil {
		t.Fatalf("GetSeries after update: %v", err)
	}
	if got.Series.Title != "Published Title" {
		t.Fatalf("reloaded title = %q, want Published Title", got.Series.Title)
	}
	if got.Series.Synopsis != "Published synopsis" {
		t.Fatalf("reloaded synopsis = %q, want Published synopsis", got.Series.Synopsis)
	}
	if got.Series.ReadingPeriodHours != 24 {
		t.Fatalf("reloaded reading_period_hours = %d, want 24", got.Series.ReadingPeriodHours)
	}
	if !got.Series.IsPublished || got.Series.PublishedAt == "" {
		t.Fatalf("reloaded publication = (%v, %q), want published with a timestamp", got.Series.IsPublished, got.Series.PublishedAt)
	}
}

// The three listing fields survive a real write and read: the schedule is
// stored ascending and distinct whatever order it arrived in, and an update
// that states it replaces the whole set rather than merging into it.
func TestDBSeriesListingMetadataRoundTrips(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()

	created, err := client.CreateSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateSeriesRequest{
		Tenant:           tenant.tenantContext(),
		Title:            "Weekly Story",
		IsPublished:      true,
		Status:           publirattypesv1.SeriesStatus_SERIES_STATUS_ONGOING,
		ScheduleWeekdays: []int32{5, 2, 5},
		AgeRating:        publirattypesv1.SeriesAgeRating_SERIES_AGE_RATING_R15,
	})
	if err != nil {
		t.Fatalf("CreateSeries: %v", err)
	}
	publicID := created.Series.PublicId
	if want := []int32{2, 5}; !slices.Equal(created.Series.ScheduleWeekdays, want) {
		t.Fatalf("created schedule_weekdays = %v, want %v", created.Series.ScheduleWeekdays, want)
	}
	if created.Series.AgeRating != publirattypesv1.SeriesAgeRating_SERIES_AGE_RATING_R15 {
		t.Fatalf("created age_rating = %s, want R15", created.Series.AgeRating)
	}

	listed, err := client.ListSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ListSeriesRequest{
		Tenant: tenant.tenantContext(),
	})
	if err != nil {
		t.Fatalf("ListSeries: %v", err)
	}
	if len(listed.Series) != 1 {
		t.Fatalf("ListSeries returned %d series, want 1", len(listed.Series))
	}
	if want := []int32{2, 5}; !slices.Equal(listed.Series[0].ScheduleWeekdays, want) {
		t.Fatalf("listed schedule_weekdays = %v, want %v", listed.Series[0].ScheduleWeekdays, want)
	}

	if _, err := client.UpdateSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UpdateSeriesRequest{
		Tenant:         tenant.tenantContext(),
		SeriesId:       env.seriesID(t, publicID),
		Title:          "Weekly Story",
		IsPublished:    true,
		Status:         publirattypesv1.SeriesStatus_SERIES_STATUS_COMPLETED.Enum(),
		WeeklySchedule: &publiraadminv1.SeriesScheduleWeekdays{},
		AgeRating:      publirattypesv1.SeriesAgeRating_SERIES_AGE_RATING_ALL.Enum(),
	}); err != nil {
		t.Fatalf("UpdateSeries: %v", err)
	}

	got, err := client.GetSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetSeriesRequest{
		Tenant:   tenant.tenantContext(),
		PublicId: publicID,
	})
	if err != nil {
		t.Fatalf("GetSeries: %v", err)
	}
	if got.Series.Status != publirattypesv1.SeriesStatus_SERIES_STATUS_COMPLETED {
		t.Fatalf("reloaded status = %s, want COMPLETED", got.Series.Status)
	}
	if got.Series.AgeRating != publirattypesv1.SeriesAgeRating_SERIES_AGE_RATING_ALL {
		t.Fatalf("reloaded age_rating = %s, want ALL", got.Series.AgeRating)
	}
	if len(got.Series.ScheduleWeekdays) != 0 {
		t.Fatalf("reloaded schedule_weekdays = %v, want the empty schedule the update stated", got.Series.ScheduleWeekdays)
	}
}

// Unspecified is the series following its tenant, and it has to be storable
// both ways round, because a series that overrode the tenant must be able to
// go back.
func TestDBSeriesCommentModeOverrideRoundTrips(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTC", "tenant-c.example.com", "Tenant C", "TCUSER01", "admin@tenant-c.example.com")
	client := env.seriesClient()

	created, err := client.CreateSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateSeriesRequest{
		Tenant:      tenant.tenantContext(),
		Title:       "Quiet Story",
		IsPublished: true,
	})
	if err != nil {
		t.Fatalf("CreateSeries: %v", err)
	}
	publicID := created.Series.PublicId
	if created.CommentMode != publirattypesv1.CommentMode_COMMENT_MODE_UNSPECIFIED {
		t.Fatalf("created comment_mode = %s, want UNSPECIFIED so a new series follows its tenant", created.CommentMode)
	}

	updated, err := client.UpdateSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UpdateSeriesRequest{
		Tenant:      tenant.tenantContext(),
		SeriesId:    env.seriesID(t, publicID),
		Title:       "Quiet Story",
		IsPublished: true,
		CommentMode: publirattypesv1.CommentMode_COMMENT_MODE_DISABLED.Enum(),
	})
	if err != nil {
		t.Fatalf("UpdateSeries: %v", err)
	}
	if updated.CommentMode != publirattypesv1.CommentMode_COMMENT_MODE_DISABLED {
		t.Fatalf("updated comment_mode = %s, want DISABLED", updated.CommentMode)
	}

	got, err := client.GetSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetSeriesRequest{
		Tenant:   tenant.tenantContext(),
		PublicId: publicID,
	})
	if err != nil {
		t.Fatalf("GetSeries: %v", err)
	}
	if got.CommentMode != publirattypesv1.CommentMode_COMMENT_MODE_DISABLED {
		t.Fatalf("reloaded comment_mode = %s, want DISABLED", got.CommentMode)
	}

	cleared, err := client.UpdateSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UpdateSeriesRequest{
		Tenant:      tenant.tenantContext(),
		SeriesId:    env.seriesID(t, publicID),
		Title:       "Quiet Story",
		IsPublished: true,
		CommentMode: publirattypesv1.CommentMode_COMMENT_MODE_UNSPECIFIED.Enum(),
	})
	if err != nil {
		t.Fatalf("UpdateSeries clearing the override: %v", err)
	}
	if cleared.CommentMode != publirattypesv1.CommentMode_COMMENT_MODE_UNSPECIFIED {
		t.Fatalf("cleared comment_mode = %s, want UNSPECIFIED", cleared.CommentMode)
	}
}

// A save that states only the title leaves every listing field as it was,
// including the ones whose stored value is not their default.
// Without update_mask the publication has no absent state, so the save
// states it to keep the series public; the listing fields have one.
func TestDBUpdateSeriesKeepsTheListingFieldsItLeavesUnset(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()

	created, err := client.CreateSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateSeriesRequest{
		Tenant:             tenant.tenantContext(),
		Title:              "Kept Story",
		Synopsis:           "Kept synopsis",
		ReadingPeriodHours: 48,
		IsPublished:        true,
		Status:             publirattypesv1.SeriesStatus_SERIES_STATUS_HIATUS,
		ScheduleWeekdays:   []int32{1, 4},
		AgeRating:          publirattypesv1.SeriesAgeRating_SERIES_AGE_RATING_R15,
		CommentMode:        publirattypesv1.CommentMode_COMMENT_MODE_DISABLED,
		ReadingDirection:   publirattypesv1.ReadingDirection_READING_DIRECTION_LEFT_TO_RIGHT,
		SpreadStartIndex:   new(int32),
	})
	if err != nil {
		t.Fatalf("CreateSeries: %v", err)
	}
	publicID := created.Series.PublicId

	updated, err := client.UpdateSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UpdateSeriesRequest{
		Tenant:      tenant.tenantContext(),
		SeriesId:    env.seriesID(t, publicID),
		Title:       "Renamed Story",
		IsPublished: true,
	})
	if err != nil {
		t.Fatalf("UpdateSeries: %v", err)
	}
	if updated.Series.Title != "Renamed Story" {
		t.Fatalf("updated title = %q, want Renamed Story", updated.Series.Title)
	}

	got, err := client.GetSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetSeriesRequest{
		Tenant:   tenant.tenantContext(),
		PublicId: publicID,
	})
	if err != nil {
		t.Fatalf("GetSeries: %v", err)
	}
	series := got.Series
	if series.Synopsis != "Kept synopsis" || series.ReadingPeriodHours != 48 {
		t.Fatalf("reloaded synopsis, reading_period_hours = %q, %d, want Kept synopsis, 48", series.Synopsis, series.ReadingPeriodHours)
	}
	if series.Status != publirattypesv1.SeriesStatus_SERIES_STATUS_HIATUS || series.AgeRating != publirattypesv1.SeriesAgeRating_SERIES_AGE_RATING_R15 {
		t.Fatalf("reloaded status, age_rating = %s, %s, want HIATUS, R15", series.Status, series.AgeRating)
	}
	if want := []int32{1, 4}; !slices.Equal(series.ScheduleWeekdays, want) {
		t.Fatalf("reloaded schedule_weekdays = %v, want %v", series.ScheduleWeekdays, want)
	}
	if got.CommentMode != publirattypesv1.CommentMode_COMMENT_MODE_DISABLED {
		t.Fatalf("reloaded comment_mode = %s, want DISABLED", got.CommentMode)
	}
	if got.ReadingDirection != publirattypesv1.ReadingDirection_READING_DIRECTION_LEFT_TO_RIGHT || got.SpreadStartIndex != 0 {
		t.Fatalf("reloaded layout = %s from %d, want LEFT_TO_RIGHT from 0", got.ReadingDirection, got.SpreadStartIndex)
	}
}

// Stating a field writes it even when the value is its default: each listing
// field goes back to what a new series carries.
func TestDBUpdateSeriesWritesTheDefaultsItStates(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()

	created, err := client.CreateSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateSeriesRequest{
		Tenant:             tenant.tenantContext(),
		Title:              "Reset Story",
		Synopsis:           "Old synopsis",
		ReadingPeriodHours: 48,
		IsPublished:        true,
		Status:             publirattypesv1.SeriesStatus_SERIES_STATUS_COMPLETED,
		ScheduleWeekdays:   []int32{2},
		AgeRating:          publirattypesv1.SeriesAgeRating_SERIES_AGE_RATING_R18,
		CommentMode:        publirattypesv1.CommentMode_COMMENT_MODE_DISABLED,
		ReadingDirection:   publirattypesv1.ReadingDirection_READING_DIRECTION_LEFT_TO_RIGHT,
		SpreadStartIndex:   new(int32),
	})
	if err != nil {
		t.Fatalf("CreateSeries: %v", err)
	}
	publicID := created.Series.PublicId

	updated, err := client.UpdateSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UpdateSeriesRequest{
		Tenant:             tenant.tenantContext(),
		SeriesId:           env.seriesID(t, publicID),
		Title:              "Reset Story",
		IsPublished:        true,
		Synopsis:           new(""),
		ReadingPeriodHours: new(int32(0)),
		Status:             publirattypesv1.SeriesStatus_SERIES_STATUS_UNSPECIFIED.Enum(),
		WeeklySchedule:     &publiraadminv1.SeriesScheduleWeekdays{},
		AgeRating:          publirattypesv1.SeriesAgeRating_SERIES_AGE_RATING_UNSPECIFIED.Enum(),
		CommentMode:        publirattypesv1.CommentMode_COMMENT_MODE_UNSPECIFIED.Enum(),
		ReadingDirection:   publirattypesv1.ReadingDirection_READING_DIRECTION_UNSPECIFIED.Enum(),
		SpreadStartIndex:   new(int32(1)),
	})
	if err != nil {
		t.Fatalf("UpdateSeries: %v", err)
	}

	got, err := client.GetSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetSeriesRequest{
		Tenant:   tenant.tenantContext(),
		PublicId: updated.Series.PublicId,
	})
	if err != nil {
		t.Fatalf("GetSeries: %v", err)
	}
	series := got.Series
	if series.Synopsis != "" || series.ReadingPeriodHours != 0 {
		t.Fatalf("reloaded synopsis, reading_period_hours = %q, %d, want both cleared", series.Synopsis, series.ReadingPeriodHours)
	}
	if series.Status != publirattypesv1.SeriesStatus_SERIES_STATUS_ONGOING || series.AgeRating != publirattypesv1.SeriesAgeRating_SERIES_AGE_RATING_ALL {
		t.Fatalf("reloaded status, age_rating = %s, %s, want ONGOING, ALL", series.Status, series.AgeRating)
	}
	if len(series.ScheduleWeekdays) != 0 {
		t.Fatalf("reloaded schedule_weekdays = %v, want empty", series.ScheduleWeekdays)
	}
	if got.CommentMode != publirattypesv1.CommentMode_COMMENT_MODE_UNSPECIFIED {
		t.Fatalf("reloaded comment_mode = %s, want UNSPECIFIED", got.CommentMode)
	}
	if got.ReadingDirection != publirattypesv1.ReadingDirection_READING_DIRECTION_RIGHT_TO_LEFT || got.SpreadStartIndex != 1 {
		t.Fatalf("reloaded layout = %s from %d, want RIGHT_TO_LEFT from 1", got.ReadingDirection, got.SpreadStartIndex)
	}
}

// A weekday outside the week never reaches the CHECK constraint: the RPC
// refuses it, and the series keeps the schedule it had.
func TestDBUpdateSeriesRejectsAWeekdayOutsideTheWeek(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()

	created, err := client.CreateSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateSeriesRequest{
		Tenant:           tenant.tenantContext(),
		Title:            "Weekly Story",
		ScheduleWeekdays: []int32{3},
	})
	if err != nil {
		t.Fatalf("CreateSeries: %v", err)
	}

	_, err = client.UpdateSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UpdateSeriesRequest{
		Tenant:         tenant.tenantContext(),
		SeriesId:       created.Series.Id,
		Title:          "Weekly Story",
		WeeklySchedule: &publiraadminv1.SeriesScheduleWeekdays{Weekdays: []int32{3, 9}},
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("UpdateSeries code = %v, want %v", connect.CodeOf(err), connect.CodeInvalidArgument)
	}

	got, err := client.GetSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetSeriesRequest{
		Tenant:   tenant.tenantContext(),
		PublicId: created.Series.PublicId,
	})
	if err != nil {
		t.Fatalf("GetSeries: %v", err)
	}
	if want := []int32{3}; !slices.Equal(got.Series.ScheduleWeekdays, want) {
		t.Fatalf("schedule_weekdays = %v, want the untouched %v", got.Series.ScheduleWeekdays, want)
	}
}

func TestDBListSeriesExcludesOtherTenants(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	first, second := seedTwoTenants(t, env)
	client := env.seriesClient()

	mine, err := client.CreateSeries(testutil.WithBearer(context.Background(), first.token()), &publiraadminv1.CreateSeriesRequest{
		Tenant: first.tenantContext(),
		Title:  "Tenant A Series",
	})
	if err != nil {
		t.Fatalf("CreateSeries for tenant A: %v", err)
	}
	theirs, err := client.CreateSeries(testutil.WithBearer(context.Background(), second.token()), &publiraadminv1.CreateSeriesRequest{
		Tenant: second.tenantContext(),
		Title:  "Tenant B Series",
	})
	if err != nil {
		t.Fatalf("CreateSeries for tenant B: %v", err)
	}

	listed, err := client.ListSeries(testutil.WithBearer(context.Background(), first.token()), &publiraadminv1.ListSeriesRequest{
		Tenant: first.tenantContext(),
	})
	if err != nil {
		t.Fatalf("ListSeries for tenant A: %v", err)
	}
	got := seriesPublicIDs(listed.Series)
	if !slices.Equal(got, []string{mine.Series.PublicId}) {
		t.Fatalf("tenant A sees %v, want only %s", got, mine.Series.PublicId)
	}

	_, err = client.GetSeries(testutil.WithBearer(context.Background(), first.token()), &publiraadminv1.GetSeriesRequest{
		Tenant:   first.tenantContext(),
		PublicId: theirs.Series.PublicId,
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("GetSeries across tenants code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}
}

func TestDBUpdateSeriesOfAnotherTenantReturnsNotFound(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	first, second := seedTwoTenants(t, env)
	client := env.seriesClient()

	theirs, err := client.CreateSeries(testutil.WithBearer(context.Background(), second.token()), &publiraadminv1.CreateSeriesRequest{
		Tenant: second.tenantContext(),
		Title:  "Tenant B Series",
	})
	if err != nil {
		t.Fatalf("CreateSeries for tenant B: %v", err)
	}

	_, err = client.UpdateSeries(testutil.WithBearer(context.Background(), first.token()), &publiraadminv1.UpdateSeriesRequest{
		Tenant:   first.tenantContext(),
		SeriesId: theirs.Series.Id,
		Title:    "Hijacked Title",
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("UpdateSeries across tenants code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}

	// The write must not have landed anyway.
	if count := env.countRows(t, "SELECT count(*) FROM series_translations WHERE title = $1", "Hijacked Title"); count != 0 {
		t.Fatalf("series titled Hijacked Title = %d, want 0", count)
	}
}

func TestDBSeriesSessionOfAnotherTenantIsRejected(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	first, second := seedTwoTenants(t, env)
	client := env.seriesClient()

	// Tenant B's admin token pointed at tenant A: the session lookup runs under
	// tenant A's RLS context, where that user does not exist.
	req := &publiraadminv1.ListSeriesRequest{Tenant: first.tenantContext()}
	_, err := client.ListSeries(testutil.WithBearer(context.Background(), second.token()), req)
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("ListSeries with a foreign session code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}
}

func TestDBCreateSeriesRejectsEmptyTitle(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")

	_, err := env.seriesClient().CreateSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateSeriesRequest{
		Tenant: tenant.tenantContext(),
		Title:  "   ",
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("CreateSeries code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}
	if count := env.countRows(t, "SELECT count(*) FROM series"); count != 0 {
		t.Fatalf("series rows = %d, want 0 after a rejected create", count)
	}
}

func TestDBCreateSeriesWithUnknownLabelReturnsInvalidArgument(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")

	_, err := env.seriesClient().CreateSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateSeriesRequest{
		Tenant:  tenant.tenantContext(),
		Title:   "Series With Label",
		LabelId: uuid.NewString(),
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("CreateSeries code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}
}

func TestDBCreateSeriesUnknownCreatorLeavesNoRows(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")

	_, err := env.seriesClient().CreateSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateSeriesRequest{
		Tenant:         tenant.tenantContext(),
		Title:          "Orphan Series",
		Synopsis:       "Should not persist",
		CreatorCredits: []*publiraadminv1.SeriesCreatorCredit{{CreatorId: uuid.NewString(), RoleId: env.leadingCreatorRoleID(t, tenant)}},
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("CreateSeries code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}
	if count := env.countRows(t, "SELECT count(*) FROM series WHERE tenant_id = $1", tenant.Tenant.ID); count != 0 {
		t.Fatalf("series rows = %d, want 0 after a rejected create", count)
	}
	if count := env.countRows(t, "SELECT count(*) FROM series_listings WHERE tenant_id = $1", tenant.Tenant.ID); count != 0 {
		t.Fatalf("series_listings rows = %d, want 0 after a rejected create", count)
	}
	if count := env.countRows(t, "SELECT count(*) FROM series_creators WHERE tenant_id = $1", tenant.Tenant.ID); count != 0 {
		t.Fatalf("series_creators rows = %d, want 0 after a rejected create", count)
	}
}

func TestDBUpdateSeriesUnknownCreatorPreservesExistingLinks(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()

	createdCreator, err := env.creatorClient().CreateCreator(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateCreatorRequest{
		Tenant: tenant.tenantContext(),
		Name:   "Existing Creator",
	})
	if err != nil {
		t.Fatalf("CreateCreator: %v", err)
	}
	creatorPublicID := createdCreator.Creator.PublicId

	created, err := client.CreateSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateSeriesRequest{
		Tenant:         tenant.tenantContext(),
		Title:          "Original Title",
		Synopsis:       "Original synopsis",
		CreatorCredits: env.creatorCredits(t, tenant, createdCreator.Creator.Id),
	})
	if err != nil {
		t.Fatalf("CreateSeries: %v", err)
	}
	publicID := created.Series.PublicId

	_, err = client.UpdateSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UpdateSeriesRequest{
		Tenant:         tenant.tenantContext(),
		SeriesId:       env.seriesID(t, publicID),
		Title:          "Hijacked Title",
		Synopsis:       new("Hijacked synopsis"),
		CreatorCredits: []*publiraadminv1.SeriesCreatorCredit{{CreatorId: uuid.NewString(), RoleId: env.leadingCreatorRoleID(t, tenant)}},
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("UpdateSeries code = %v, want invalid_argument (err=%v)", connect.CodeOf(err), err)
	}

	got, err := client.GetSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetSeriesRequest{
		Tenant:   tenant.tenantContext(),
		PublicId: publicID,
	})
	if err != nil {
		t.Fatalf("GetSeries after failed update: %v", err)
	}
	if got.Series.Title != "Original Title" {
		t.Fatalf("title after failed update = %q, want Original Title", got.Series.Title)
	}
	if got.Series.Synopsis != "Original synopsis" {
		t.Fatalf("synopsis after failed update = %q, want Original synopsis", got.Series.Synopsis)
	}
	if len(got.Series.Creators) != 1 || got.Series.Creators[0].PublicId != creatorPublicID {
		t.Fatalf("creators after failed update = %+v, want the original creator %s", got.Series.Creators, creatorPublicID)
	}
	if count := env.countRows(t, "SELECT count(*) FROM series_creators WHERE tenant_id = $1", tenant.Tenant.ID); count != 1 {
		t.Fatalf("series_creators rows = %d, want 1 after a rejected update", count)
	}
	if count := env.countRows(t, "SELECT count(*) FROM series_translations WHERE title = $1", "Hijacked Title"); count != 0 {
		t.Fatalf("series titled Hijacked Title = %d, want 0", count)
	}
}

func TestDBSeriesCreditSharesReadBack(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()

	creatorIDs := make([]string, 0, 2)
	for _, name := range []string{"Share Author", "Share Artist"} {
		created, err := env.creatorClient().CreateCreator(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateCreatorRequest{
			Tenant: tenant.tenantContext(),
			Name:   name,
		})
		if err != nil {
			t.Fatalf("CreateCreator %s: %v", name, err)
		}
		creatorIDs = append(creatorIDs, created.Creator.Id)
	}
	credits := env.creatorCredits(t, tenant, creatorIDs...)
	credits[0].ShareBps = 1000

	created, err := client.CreateSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateSeriesRequest{
		Tenant:         tenant.tenantContext(),
		Title:          "Shared Series",
		CreatorCredits: credits,
	})
	if err != nil {
		t.Fatalf("CreateSeries: %v", err)
	}
	if got := seriesCreditShares(created.CreatorCredits); !slices.Equal(got, []int32{1000, 0}) {
		t.Fatalf("CreateSeries shares = %v, want [1000 0]", got)
	}

	credits[0].ShareBps = 3000
	credits[1].ShareBps = 2000
	updated, err := client.UpdateSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UpdateSeriesRequest{
		Tenant:         tenant.tenantContext(),
		SeriesId:       created.Series.Id,
		Title:          "Shared Series",
		CreatorCredits: credits,
	})
	if err != nil {
		t.Fatalf("UpdateSeries: %v", err)
	}
	if got := seriesCreditShares(updated.CreatorCredits); !slices.Equal(got, []int32{3000, 2000}) {
		t.Fatalf("UpdateSeries shares = %v, want [3000 2000]", got)
	}

	got, err := client.GetSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetSeriesRequest{
		Tenant:   tenant.tenantContext(),
		PublicId: created.Series.PublicId,
	})
	if err != nil {
		t.Fatalf("GetSeries: %v", err)
	}
	for index, credit := range got.CreatorCredits {
		if credit.CreatorId != credits[index].CreatorId || credit.RoleId != credits[index].RoleId {
			t.Fatalf("GetSeries credit %d = %+v, want %+v", index, credit, credits[index])
		}
	}
	if shares := seriesCreditShares(got.CreatorCredits); !slices.Equal(shares, []int32{3000, 2000}) {
		t.Fatalf("GetSeries shares = %v, want [3000 2000]", shares)
	}
}

func seriesCreditShares(credits []*publiraadminv1.SeriesCreatorCredit) []int32 {
	shares := make([]int32, 0, len(credits))
	for _, credit := range credits {
		shares = append(shares, credit.ShareBps)
	}
	return shares
}

func TestDBListSeriesPaginatesWithTokens(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()

	createdPublicIDs := make([]string, 0, 3)
	for _, title := range []string{"First", "Second", "Third"} {
		resp, err := client.CreateSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateSeriesRequest{
			Tenant: tenant.tenantContext(),
			Title:  title + " Series",
		})
		if err != nil {
			t.Fatalf("CreateSeries %s: %v", title, err)
		}
		createdPublicIDs = append(createdPublicIDs, resp.Series.PublicId)
	}

	first, err := client.ListSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ListSeriesRequest{
		Tenant: tenant.tenantContext(),
		Limit:  2,
	})
	if err != nil {
		t.Fatalf("ListSeries first page: %v", err)
	}
	if len(first.Series) != 2 || first.PreviousToken != "" || first.NextToken == "" {
		t.Fatalf("first page = %d series, tokens (%q, %q); want 2, empty previous, non-empty next",
			len(first.Series), first.PreviousToken, first.NextToken)
	}

	second, err := client.ListSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ListSeriesRequest{
		Tenant: tenant.tenantContext(),
		Limit:  2,
		Token:  first.NextToken,
	})
	if err != nil {
		t.Fatalf("ListSeries second page: %v", err)
	}
	if len(second.Series) != 1 || second.PreviousToken == "" || second.NextToken != "" {
		t.Fatalf("second page = %d series, tokens (%q, %q); want 1, non-empty previous, empty next",
			len(second.Series), second.PreviousToken, second.NextToken)
	}

	listed := append(seriesPublicIDs(first.Series), seriesPublicIDs(second.Series)...)
	slices.Sort(listed)
	slices.Sort(createdPublicIDs)
	if !slices.Equal(listed, createdPublicIDs) {
		t.Fatalf("paged public IDs = %v, want %v", listed, createdPublicIDs)
	}

	back, err := client.ListSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ListSeriesRequest{
		Tenant: tenant.tenantContext(),
		Limit:  2,
		Token:  second.PreviousToken,
	})
	if err != nil {
		t.Fatalf("ListSeries previous page: %v", err)
	}
	if !slices.Equal(seriesPublicIDs(back.Series), seriesPublicIDs(first.Series)) {
		t.Fatalf("previous page = %v, want %v", seriesPublicIDs(back.Series), seriesPublicIDs(first.Series))
	}
}

func TestDBListSeriesNarrowsToOneLabel(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant, other := seedTwoTenants(t, env)
	labels := env.labelClient()
	client := env.seriesClient()

	createLabel := func(owner adminDBTenant, name string) string {
		t.Helper()
		resp, err := labels.CreateLabel(testutil.WithBearer(context.Background(), owner.token()), &publiraadminv1.CreateLabelRequest{
			Tenant: owner.tenantContext(),
			Name:   name,
		})
		if err != nil {
			t.Fatalf("CreateLabel %s: %v", name, err)
		}
		return resp.Label.Id
	}
	createSeries := func(title, labelID string) string {
		t.Helper()
		resp, err := client.CreateSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.CreateSeriesRequest{
			Tenant:  tenant.tenantContext(),
			Title:   title,
			LabelId: labelID,
		})
		if err != nil {
			t.Fatalf("CreateSeries %s: %v", title, err)
		}
		return resp.Series.PublicId
	}

	labelID := createLabel(tenant, "Harbor Press")
	otherLabelID := createLabel(tenant, "Lighthouse Books")
	theirLabelID := createLabel(other, "Tenant B Label")

	labelled := []string{
		createSeries("First Under The Label", labelID),
		createSeries("Second Under The Label", labelID),
		createSeries("Third Under The Label", labelID),
	}
	createSeries("Under Another Label", otherLabelID)
	createSeries("Under No Label", "")

	list := func(label, token string) *publiraadminv1.ListSeriesResponse {
		t.Helper()
		resp, err := client.ListSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ListSeriesRequest{
			Tenant:  tenant.tenantContext(),
			Limit:   2,
			LabelId: label,
			Token:   token,
		})
		if err != nil {
			t.Fatalf("ListSeries label %q: %v", label, err)
		}
		return resp
	}

	first := list(labelID, "")
	if len(first.Series) != 2 || first.NextToken == "" {
		t.Fatalf("first page = %d series, next %q; want 2 and a next page", len(first.Series), first.NextToken)
	}
	second := list(labelID, first.NextToken)
	if len(second.Series) != 1 || second.NextToken != "" {
		t.Fatalf("second page = %d series, next %q; want 1 and no next page", len(second.Series), second.NextToken)
	}
	listed := append(seriesPublicIDs(first.Series), seriesPublicIDs(second.Series)...)
	slices.Sort(listed)
	slices.Sort(labelled)
	if !slices.Equal(listed, labelled) {
		t.Fatalf("series under the label = %v, want %v", listed, labelled)
	}

	if theirs := list(theirLabelID, ""); len(theirs.Series) != 0 {
		t.Fatalf("another tenant's label = %v, want no series", seriesPublicIDs(theirs.Series))
	}
}

func TestDBListSeriesFindsByTitleOrIdentifier(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant, other := seedTwoTenants(t, env)
	client := env.seriesClient()

	createSeries := func(owner adminDBTenant, title string, status publirattypesv1.SeriesStatus) *publirattypesv1.Series {
		t.Helper()
		resp, err := client.CreateSeries(testutil.WithBearer(context.Background(), owner.token()), &publiraadminv1.CreateSeriesRequest{
			Tenant:   owner.tenantContext(),
			Title:    title,
			Synopsis: "A synopsis naming the lighthouse",
			Status:   status,
		})
		if err != nil {
			t.Fatalf("CreateSeries %s: %v", title, err)
		}
		return resp.Series
	}
	ongoing := publirattypesv1.SeriesStatus_SERIES_STATUS_ONGOING
	completed := publirattypesv1.SeriesStatus_SERIES_STATUS_COMPLETED

	// The oldest rows, so that a list of two reaches them only past its first
	// page.
	oldest := createSeries(tenant, "Harbor Lights", ongoing)
	middle := createSeries(tenant, "Harbor Lights", completed)
	newest := createSeries(tenant, "Return to HARBOR Lights", ongoing)
	percent := createSeries(tenant, "100% Night_Shelf", ongoing)
	createSeries(tenant, "Night Shelf", ongoing)
	createSeries(tenant, "Day Shelf", ongoing)
	theirs := createSeries(other, "Harbor Lights", ongoing)

	list := func(query, token string, status publirattypesv1.SeriesStatus) *publiraadminv1.ListSeriesResponse {
		t.Helper()
		resp, err := client.ListSeries(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.ListSeriesRequest{
			Tenant: tenant.tenantContext(),
			Limit:  2,
			Query:  query,
			Status: status,
			Token:  token,
		})
		if err != nil {
			t.Fatalf("ListSeries query %q: %v", query, err)
		}
		return resp
	}
	unspecified := publirattypesv1.SeriesStatus_SERIES_STATUS_UNSPECIFIED

	for _, tt := range []struct {
		name   string
		query  string
		status publirattypesv1.SeriesStatus
		want   []string
	}{
		{name: "part of a title in another case", query: "to harbor", want: []string{newest.PublicId}},
		{name: "a title two series share, beside the status filter", query: "Harbor Lights", status: completed, want: []string{middle.PublicId}},
		{name: "a public id", query: oldest.PublicId, want: []string{oldest.PublicId}},
		{name: "a primary key", query: oldest.Id, want: []string{oldest.PublicId}},
		{name: "a primary key in upper case", query: strings.ToUpper(oldest.Id), want: []string{oldest.PublicId}},
		{name: "an identifier the status filter leaves out", query: oldest.Id, status: completed},
		{name: "part of a public id", query: oldest.PublicId[:len(oldest.PublicId)-1]},
		{name: "part of a primary key", query: oldest.Id[:len(oldest.Id)-1]},
		{name: "another tenant's public id", query: theirs.PublicId},
		{name: "another tenant's primary key", query: theirs.Id},
		{name: "wildcard characters", query: "% night_", want: []string{percent.PublicId}},
		{name: "a word only the synopsis holds", query: "lighthouse"},
		{name: "nothing", query: "Mountain"},
	} {
		resp := list(tt.query, "", tt.status)
		if got := seriesPublicIDs(resp.Series); !slices.Equal(got, tt.want) {
			t.Errorf("%s: ListSeries query %q = %v, want %v", tt.name, tt.query, got, tt.want)
		}
		if resp.PreviousToken != "" || resp.NextToken != "" {
			t.Errorf("%s: tokens = (%q, %q), want both empty", tt.name, resp.PreviousToken, resp.NextToken)
		}
	}

	first := list("harbor lights", "", unspecified)
	if got := seriesPublicIDs(first.Series); !slices.Equal(got, []string{newest.PublicId, middle.PublicId}) || first.NextToken == "" {
		t.Fatalf("first page = %v, next %q; want the two newest matches and a next page", got, first.NextToken)
	}
	second := list("harbor lights", first.NextToken, unspecified)
	if got := seriesPublicIDs(second.Series); !slices.Equal(got, []string{oldest.PublicId}) || second.NextToken != "" {
		t.Fatalf("second page = %v, next %q; want the oldest match and no next page", got, second.NextToken)
	}
	back := list("harbor lights", second.PreviousToken, unspecified)
	if got := seriesPublicIDs(back.Series); !slices.Equal(got, seriesPublicIDs(first.Series)) {
		t.Fatalf("previous page = %v, want the first page again", got)
	}
}

// The title the query matches is the one the list answers, so a translation in
// a locale the list does not show finds nothing.
func TestDBListSeriesMatchesTheTitleItShows(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()
	ctx := testutil.WithBearer(context.Background(), tenant.token())

	created, err := client.CreateSeries(ctx, &publiraadminv1.CreateSeriesRequest{
		Tenant: tenant.tenantContext(),
		Title:  "Hoshi no Toshokan",
	})
	if err != nil {
		t.Fatalf("CreateSeries: %v", err)
	}
	if _, err := client.UpdateSeries(ctx, &publiraadminv1.UpdateSeriesRequest{
		Tenant:   tenant.tenantContext(),
		SeriesId: created.Series.Id,
		Locale:   "en",
		Title:    "Starlit Library",
	}); err != nil {
		t.Fatalf("UpdateSeries in en: %v", err)
	}

	for query, want := range map[string][]string{
		"toshokan": {created.Series.PublicId},
		"starlit":  nil,
	} {
		resp, err := client.ListSeries(ctx, &publiraadminv1.ListSeriesRequest{Tenant: tenant.tenantContext(), Query: query})
		if err != nil {
			t.Fatalf("ListSeries query %q: %v", query, err)
		}
		if got := seriesPublicIDs(resp.Series); !slices.Equal(got, want) {
			t.Errorf("ListSeries query %q = %v, want %v", query, got, want)
		}
	}
}

// An integration that edits one aspect of a series names it in update_mask,
// and the series keeps everything else as stored: its title, its publication,
// its tags, genres, credits, and label, and its listing fields. What the
// request holds for a field the mask does not name is not written either.
func TestDBUpdateSeriesWithAMaskKeepsWhatItDoesNotName(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	writer := createAPIKey(t, env, tenant, publiraadminv1.ApiKeyScope_API_KEY_SCOPE_CATALOG_WRITE)
	adminCtx := testutil.WithBearer(context.Background(), tenant.token())
	client := env.seriesClient()

	fantasy := createGenre(t, env.genreClient(), tenant, "Fantasy")
	label, err := env.labelClient().CreateLabel(adminCtx, &publiraadminv1.CreateLabelRequest{Tenant: tenant.tenantContext(), Name: "Night Shelf"})
	if err != nil {
		t.Fatalf("CreateLabel: %v", err)
	}
	creator, err := env.creatorClient().CreateCreator(adminCtx, &publiraadminv1.CreateCreatorRequest{Tenant: tenant.tenantContext(), Name: "Aoi Sakura"})
	if err != nil {
		t.Fatalf("CreateCreator: %v", err)
	}
	role := env.PG.CreatorRoleByName(t, tenant.Tenant.ID, creatorroles.Defaults[0].Name)

	created, err := client.CreateSeries(adminCtx, &publiraadminv1.CreateSeriesRequest{
		Tenant:      tenant.tenantContext(),
		Title:       "Kept Story",
		Synopsis:    "Old synopsis",
		IsPublished: true,
		LabelId:     label.Label.Id,
		GenreIds:    []string{fantasy.Id},
		TagNames:    []string{"Time Travel"},
		CreatorCredits: []*publiraadminv1.SeriesCreatorCredit{
			{CreatorId: creator.Creator.Id, RoleId: role.ID.String()},
		},
		Status:    publirattypesv1.SeriesStatus_SERIES_STATUS_HIATUS,
		AgeRating: publirattypesv1.SeriesAgeRating_SERIES_AGE_RATING_R15,
	})
	if err != nil {
		t.Fatalf("CreateSeries: %v", err)
	}

	updated, err := client.UpdateSeries(testutil.WithBearer(context.Background(), writer.Key), &publiraadminv1.UpdateSeriesRequest{
		Tenant:     tenant.tenantContext(),
		SeriesId:   created.Series.Id,
		Synopsis:   new("Revised synopsis"),
		Title:      "Not named, so not written",
		Status:     publirattypesv1.SeriesStatus_SERIES_STATUS_COMPLETED.Enum(),
		UpdateMask: &fieldmaskpb.FieldMask{Paths: []string{"synopsis"}},
	})
	if err != nil {
		t.Fatalf("UpdateSeries with a catalog:write key: %v", err)
	}

	got, err := client.GetSeries(adminCtx, &publiraadminv1.GetSeriesRequest{Tenant: tenant.tenantContext(), PublicId: created.Series.PublicId})
	if err != nil {
		t.Fatalf("GetSeries: %v", err)
	}
	for name, series := range map[string]*publirattypesv1.Series{"UpdateSeries": updated.Series, "GetSeries": got.Series} {
		if series.Synopsis != "Revised synopsis" {
			t.Fatalf("%s synopsis = %q, want the one the mask named", name, series.Synopsis)
		}
		if series.Title != "Kept Story" {
			t.Fatalf("%s title = %q, want the stored one", name, series.Title)
		}
		if !series.IsPublished || series.PublishedAt != created.Series.PublishedAt {
			t.Fatalf("%s publication = (%v, %q), want the stored (true, %q)", name, series.IsPublished, series.PublishedAt, created.Series.PublishedAt)
		}
		if series.GetLabel().GetId() != label.Label.Id {
			t.Fatalf("%s label = %q, want the stored %q", name, series.GetLabel().GetId(), label.Label.Id)
		}
		if names := genreNames(series.Genres); !slices.Equal(names, []string{"Fantasy"}) {
			t.Fatalf("%s genres = %v, want the stored [Fantasy]", name, names)
		}
		if names := tagNames(series.Tags); !slices.Equal(names, []string{"Time Travel"}) {
			t.Fatalf("%s tags = %v, want the stored [Time Travel]", name, names)
		}
		if len(series.Creators) != 1 || series.Creators[0].Id != creator.Creator.Id {
			t.Fatalf("%s credits = %v, want the stored credit", name, series.Creators)
		}
		if series.Status != publirattypesv1.SeriesStatus_SERIES_STATUS_HIATUS || series.AgeRating != publirattypesv1.SeriesAgeRating_SERIES_AGE_RATING_R15 {
			t.Fatalf("%s status, age_rating = %s, %s, want the stored HIATUS, R15", name, series.Status, series.AgeRating)
		}
	}
	if len(updated.CreatorCredits) != 1 || updated.CreatorCredits[0].RoleId != role.ID.String() {
		t.Fatalf("UpdateSeries creator_credits = %v, want the stored credit", updated.CreatorCredits)
	}
}

// A field update_mask names is written from the request, its default included:
// naming the publication with neither of its fields set takes the series off
// the site.
func TestDBUpdateSeriesWithAMaskWritesThePublicationItNames(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	ctx := testutil.WithBearer(context.Background(), tenant.token())
	client := env.seriesClient()

	created, err := client.CreateSeries(ctx, &publiraadminv1.CreateSeriesRequest{
		Tenant:      tenant.tenantContext(),
		Title:       "Withdrawn Story",
		IsPublished: true,
	})
	if err != nil {
		t.Fatalf("CreateSeries: %v", err)
	}

	updated, err := client.UpdateSeries(ctx, &publiraadminv1.UpdateSeriesRequest{
		Tenant:     tenant.tenantContext(),
		SeriesId:   created.Series.Id,
		UpdateMask: &fieldmaskpb.FieldMask{Paths: []string{"is_published"}},
	})
	if err != nil {
		t.Fatalf("UpdateSeries: %v", err)
	}
	if updated.Series.IsPublished || updated.Series.PublishedAt != "" {
		t.Fatalf("publication = (%v, %q), want the series off the site", updated.Series.IsPublished, updated.Series.PublishedAt)
	}
	if updated.Series.Title != "Withdrawn Story" {
		t.Fatalf("title = %q, want the stored one", updated.Series.Title)
	}
}

// A mask the request cannot write from is refused before anything is written.
func TestDBUpdateSeriesRefusesAMaskItCannotWriteFrom(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	ctx := testutil.WithBearer(context.Background(), tenant.token())
	client := env.seriesClient()

	created, err := client.CreateSeries(ctx, &publiraadminv1.CreateSeriesRequest{Tenant: tenant.tenantContext(), Title: "Masked Story"})
	if err != nil {
		t.Fatalf("CreateSeries: %v", err)
	}

	for name, paths := range map[string][]string{
		"no field":           {},
		"a selector":         {"series_id"},
		"an unknown name":    {"subtitle"},
		"a name twice":       {"title", "title"},
		"an empty title":     {"title"},
		"an eye-catch field": {"eye_catch_image_data"},
	} {
		_, err := client.UpdateSeries(ctx, &publiraadminv1.UpdateSeriesRequest{
			Tenant:     tenant.tenantContext(),
			SeriesId:   created.Series.Id,
			UpdateMask: &fieldmaskpb.FieldMask{Paths: paths},
		})
		if connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("UpdateSeries with a mask naming %s = %v, want %v", name, connect.CodeOf(err), connect.CodeInvalidArgument)
		}
	}
}
