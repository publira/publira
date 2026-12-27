package adminapi

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/proto"

	"github.com/publira/publira/server/internal/platformpolicy"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiraplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	"github.com/publira/publira/server/internal/testutil"
)

func getCommunityLimits(t *testing.T, env *adminDBEnv, tenant adminDBTenant) *publiraadminv1.GetTenantCommunityLimitSettingsResponse {
	t.Helper()
	res, err := env.tenantSettingsClient().GetTenantCommunityLimitSettings(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetTenantCommunityLimitSettingsRequest{
		Tenant: tenant.tenantContext(),
	})
	if err != nil {
		t.Fatalf("GetTenantCommunityLimitSettings: %v", err)
	}
	return res
}

func updateCommunityLimits(env *adminDBEnv, tenant adminDBTenant, overrides *publiraadminv1.TenantCommunityLimitOverrides, expectedRevision int64) (*publiraadminv1.UpdateTenantCommunityLimitSettingsResponse, error) {
	return env.tenantSettingsClient().UpdateTenantCommunityLimitSettings(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UpdateTenantCommunityLimitSettingsRequest{
		Tenant:           tenant.tenantContext(),
		Overrides:        overrides,
		ExpectedRevision: expectedRevision,
	})
}

func (e *adminDBEnv) countCommunityLimitAudits(t *testing.T, tenant adminDBTenant) int {
	t.Helper()
	return e.countRows(t, "SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND action = 'tenant_community_limits_updated' AND target_type = 'tenant_community_limits' AND target_id = $2 AND outcome = 'success'",
		tenant.Tenant.ID, tenant.Tenant.PublicID)
}

func TestDBTenantCommunityLimitSettings(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "COMTENANT001", "community.example.com", "Community Tenant", "COMADMIN0001", "admin@community.example.com")
	other := env.seedTenantWithAdmin(t, "COMTENANT002", "other-community.example.com", "Other Community Tenant", "COMADMIN0002", "admin@other-community.example.com")

	defaults := communityDefaults(platformpolicy.Defaults().Community)
	assertUnsaved := func(t *testing.T, tenant adminDBTenant) {
		t.Helper()
		got := getCommunityLimits(t, env, tenant)
		if got.Revision != 0 || !proto.Equal(got.Overrides, &publiraadminv1.TenantCommunityLimitOverrides{}) ||
			!proto.Equal(got.PlatformDefaults, defaults) || !proto.Equal(got.Effective, defaults) {
			t.Fatalf("settings with no stored row = %+v, want no overrides and the defaults %+v at revision 0", got, defaults)
		}
	}
	assertUnsaved(t, tenant)

	// Every number differs from the others, so a value stored in or read from
	// another limit's column shows.
	overrides := &publiraadminv1.TenantCommunityLimitOverrides{
		CommentPost:                   &publiraplatformv1.MinuteDayLimit{PerMinute: 4, PerDay: 41},
		CommentReport:                 &publiraplatformv1.MinuteDayLimit{PerMinute: 5, PerDay: 42},
		DuplicateCommentWindowMinutes: new(int32(43)),
		EpisodeRating:                 &publiraplatformv1.MinuteDayLimit{PerMinute: 6, PerDay: 61},
		ContactMessagePerAccount:      &publiraplatformv1.HourDayLimit{PerHour: 2, PerDay: 9},
		ContactMessagePerClient:       &publiraplatformv1.HourDayLimit{PerHour: 7, PerDay: 28},
		ViewerPreferences:             &publiraplatformv1.MinuteDayLimit{PerMinute: 8, PerDay: 81},
		NotificationSettings:          &publiraplatformv1.MinuteDayLimit{PerMinute: 11, PerDay: 111},
	}
	effective := &publiraplatformv1.CommunityLimitDefaults{
		CommentPost:                   overrides.CommentPost,
		CommentReport:                 overrides.CommentReport,
		DuplicateCommentWindowMinutes: 43,
		EpisodeRating:                 overrides.EpisodeRating,
		ContactMessagePerAccount:      overrides.ContactMessagePerAccount,
		ContactMessagePerClient:       overrides.ContactMessagePerClient,
		ViewerPreferences:             overrides.ViewerPreferences,
		NotificationSettings:          overrides.NotificationSettings,
	}

	if _, err := updateCommunityLimits(env, tenant, overrides, 3); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("save against a missing row error = %v, want failed_precondition", err)
	}
	if _, err := updateCommunityLimits(env, tenant, overrides, -1); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("negative revision error = %v, want invalid_argument", err)
	}
	assertUnsaved(t, tenant)

	// A first save that sets no override has nothing to store.
	saved, err := updateCommunityLimits(env, tenant, &publiraadminv1.TenantCommunityLimitOverrides{}, 0)
	if err != nil {
		t.Fatalf("first save with no override: %v", err)
	}
	if saved.Revision != 0 || !proto.Equal(saved.Overrides, &publiraadminv1.TenantCommunityLimitOverrides{}) || !proto.Equal(saved.Effective, defaults) {
		t.Fatalf("first save with no override = %+v, want the defaults at revision 0", saved)
	}
	assertUnsaved(t, tenant)
	if got := env.countCommunityLimitAudits(t, tenant); got != 0 {
		t.Fatalf("audit entries after a first save with no override = %d, want 0", got)
	}

	saved, err = updateCommunityLimits(env, tenant, overrides, 0)
	if err != nil {
		t.Fatalf("first save: %v", err)
	}
	if saved.Revision != 1 || !proto.Equal(saved.Overrides, overrides) || !proto.Equal(saved.PlatformDefaults, defaults) || !proto.Equal(saved.Effective, effective) {
		t.Fatalf("first save = %+v, want overrides %+v at revision 1", saved, overrides)
	}
	assertStored := func(t *testing.T, revision int64, overrides *publiraadminv1.TenantCommunityLimitOverrides, effective *publiraplatformv1.CommunityLimitDefaults) {
		t.Helper()
		got := getCommunityLimits(t, env, tenant)
		if got.Revision != revision || !proto.Equal(got.Overrides, overrides) || !proto.Equal(got.PlatformDefaults, defaults) || !proto.Equal(got.Effective, effective) {
			t.Fatalf("stored settings = %+v, want overrides %+v at revision %d", got, overrides, revision)
		}
	}
	assertStored(t, 1, overrides, effective)
	if got := env.countCommunityLimitAudits(t, tenant); got != 1 {
		t.Fatalf("audit entries after one save = %d, want 1", got)
	}

	// Another tenant sees none of it.
	assertUnsaved(t, other)

	// Saving the stored values again leaves the row at the revision it has.
	saved, err = updateCommunityLimits(env, tenant, overrides, 1)
	if err != nil {
		t.Fatalf("unchanged save: %v", err)
	}
	if saved.Revision != 1 || !proto.Equal(saved.Overrides, overrides) || !proto.Equal(saved.Effective, effective) {
		t.Fatalf("unchanged save = %+v, want overrides %+v at revision 1", saved, overrides)
	}
	assertStored(t, 1, overrides, effective)
	if got := env.countCommunityLimitAudits(t, tenant); got != 1 {
		t.Fatalf("audit entries after an unchanged save = %d, want 1", got)
	}

	for name, revision := range map[string]int64{"behind": 0, "ahead": 2} {
		if _, err := updateCommunityLimits(env, tenant, &publiraadminv1.TenantCommunityLimitOverrides{}, revision); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("save at a revision %s the row's error = %v, want failed_precondition", name, err)
		}
		if _, err := updateCommunityLimits(env, tenant, overrides, revision); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("save of the stored values at a revision %s the row's error = %v, want failed_precondition", name, err)
		}
	}
	if _, err := updateCommunityLimits(env, tenant, overrides, -1); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("negative revision on a stored row error = %v, want invalid_argument", err)
	}
	assertStored(t, 1, overrides, effective)
	if got := env.countCommunityLimitAudits(t, tenant); got != 1 {
		t.Fatalf("audit entries after refused saves = %d, want 1", got)
	}

	// The second save takes the UPDATE rather than the INSERT. It changes every
	// number, and clears the one limit it leaves out.
	overrides = &publiraadminv1.TenantCommunityLimitOverrides{
		CommentPost:                   &publiraplatformv1.MinuteDayLimit{PerMinute: 3, PerDay: 31},
		CommentReport:                 &publiraplatformv1.MinuteDayLimit{PerMinute: 4, PerDay: 32},
		DuplicateCommentWindowMinutes: new(int32(33)),
		EpisodeRating:                 &publiraplatformv1.MinuteDayLimit{PerMinute: 5, PerDay: 51},
		ContactMessagePerAccount:      &publiraplatformv1.HourDayLimit{PerHour: 1, PerDay: 8},
		ContactMessagePerClient:       &publiraplatformv1.HourDayLimit{PerHour: 6, PerDay: 27},
		ViewerPreferences:             &publiraplatformv1.MinuteDayLimit{PerMinute: 7, PerDay: 71},
	}
	effective = &publiraplatformv1.CommunityLimitDefaults{
		CommentPost:                   overrides.CommentPost,
		CommentReport:                 overrides.CommentReport,
		DuplicateCommentWindowMinutes: 33,
		EpisodeRating:                 overrides.EpisodeRating,
		ContactMessagePerAccount:      overrides.ContactMessagePerAccount,
		ContactMessagePerClient:       overrides.ContactMessagePerClient,
		ViewerPreferences:             overrides.ViewerPreferences,
		NotificationSettings:          defaults.NotificationSettings,
	}
	saved, err = updateCommunityLimits(env, tenant, overrides, 1)
	if err != nil {
		t.Fatalf("second save: %v", err)
	}
	if saved.Revision != 2 || !proto.Equal(saved.Overrides, overrides) || !proto.Equal(saved.Effective, effective) {
		t.Fatalf("second save = %+v, want overrides %+v at revision 2", saved, overrides)
	}
	assertStored(t, 2, overrides, effective)
	if got := env.countCommunityLimitAudits(t, tenant); got != 2 {
		t.Fatalf("audit entries after two saves = %d, want 2", got)
	}
}

func TestDBTenantCommunityLimitSettingsRefusesValuesLooserThanThePlatformPolicy(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "COMTENANT001", "community.example.com", "Community Tenant", "COMADMIN0001", "admin@community.example.com")

	// Each refused value is one the built-in policy would admit, so the bound
	// that refuses it is the saved policy's.
	policy := platformpolicy.Defaults()
	policy.Community = platformpolicy.CommunityLimits{
		CommentPost:                platformpolicy.MinuteDay{PerMinute: 5, PerDay: 50},
		CommentReport:              platformpolicy.MinuteDay{PerMinute: 5, PerDay: 25},
		DuplicateCommentWindow:     20 * time.Minute,
		EpisodeRating:              platformpolicy.MinuteDay{PerMinute: 15, PerDay: 150},
		ContactMessagePerAccount:   platformpolicy.HourDay{PerHour: 2, PerDay: 5},
		ContactMessagePerClient:    platformpolicy.HourDay{PerHour: 5, PerDay: 15},
		ViewerPreferencesUpdate:    platformpolicy.MinuteDay{PerMinute: 15, PerDay: 150},
		NotificationSettingsUpdate: platformpolicy.MinuteDay{PerMinute: 15, PerDay: 150},
	}
	env.PG.SavePlatformPolicy(t, policy)

	for field, overrides := range map[string]*publiraadminv1.TenantCommunityLimitOverrides{
		"comment_post":                     {CommentPost: &publiraplatformv1.MinuteDayLimit{PerMinute: 6, PerDay: 50}},
		"comment_report":                   {CommentReport: &publiraplatformv1.MinuteDayLimit{PerMinute: 5, PerDay: 26}},
		"duplicate_comment_window_minutes": {DuplicateCommentWindowMinutes: new(int32(19))},
		"episode_rating":                   {EpisodeRating: &publiraplatformv1.MinuteDayLimit{PerMinute: 16, PerDay: 150}},
		"contact_message_per_account":      {ContactMessagePerAccount: &publiraplatformv1.HourDayLimit{PerHour: 3, PerDay: 5}},
		"contact_message_per_client":       {ContactMessagePerClient: &publiraplatformv1.HourDayLimit{PerHour: 5, PerDay: 16}},
		"viewer_preferences":               {ViewerPreferences: &publiraplatformv1.MinuteDayLimit{PerMinute: 16, PerDay: 150}},
		"notification_settings":            {NotificationSettings: &publiraplatformv1.MinuteDayLimit{PerMinute: 15, PerDay: 151}},
	} {
		_, err := updateCommunityLimits(env, tenant, overrides, 0)
		if connect.CodeOf(err) != connect.CodeInvalidArgument || !strings.Contains(err.Error(), field+" must ") {
			t.Fatalf("looser %s error = %v, want invalid_argument naming the field", field, err)
		}
	}

	if got := getCommunityLimits(t, env, tenant); got.Revision != 0 {
		t.Fatalf("revision after refused saves = %d, want 0", got.Revision)
	}
	if got := env.countCommunityLimitAudits(t, tenant); got != 0 {
		t.Fatalf("audit entries after refused saves = %d, want 0", got)
	}
}

func TestDBConcurrentFirstCommunityLimitSavesKeepOne(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "COMTENANT001", "community.example.com", "Community Tenant", "COMADMIN0001", "admin@community.example.com")

	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	holder, err := env.PG.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("begin the transaction that holds the table: %v", err)
	}
	defer holder.Rollback() //nolint:errcheck
	// SHARE lets a save look for its row and stops it at the INSERT, so both
	// saves have found no row before either stores one.
	if _, err := holder.ExecContext(ctx, "LOCK TABLE tenant_community_limit_overrides IN SHARE MODE"); err != nil {
		t.Fatalf("lock the table: %v", err)
	}

	windows := []int32{20, 30}
	saves := make([]*publiraadminv1.UpdateTenantCommunityLimitSettingsResponse, len(windows))
	errs := make([]error, len(windows))
	var wg sync.WaitGroup
	for i, window := range windows {
		wg.Go(func() {
			saves[i], errs[i] = updateCommunityLimits(env, tenant, &publiraadminv1.TenantCommunityLimitOverrides{DuplicateCommentWindowMinutes: new(window)}, 0)
		})
	}
	testutil.WaitForBlockedBackends(t, env.PG.DB, len(windows))
	if err := holder.Rollback(); err != nil {
		t.Fatalf("release the table: %v", err)
	}
	wg.Wait()

	winner := 0
	if errs[winner] != nil {
		winner = 1
	}
	if errs[winner] != nil || saves[winner].Revision != 1 {
		t.Fatalf("concurrent first saves answered %+v and errors %v, want one stored at revision 1", saves, errs)
	}
	if loser := errs[1-winner]; connect.CodeOf(loser) != connect.CodeFailedPrecondition {
		t.Fatalf("the other first save error = %v, want failed_precondition", loser)
	}
	if got := getCommunityLimits(t, env, tenant); got.Revision != 1 || got.Overrides.GetDuplicateCommentWindowMinutes() != windows[winner] {
		t.Fatalf("stored settings = %+v, want the accepted window %d at revision 1", got, windows[winner])
	}
	if got := env.countCommunityLimitAudits(t, tenant); got != 1 {
		t.Fatalf("audit entries = %d, want 1", got)
	}
}
