package publicapi

import (
	"context"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/proto"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/platformpolicy"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// unsubscribeTokenFor signs the token a notification mail to user names in its
// unsubscribe URL, as the worker signs it.
func unsubscribeTokenFor(t *testing.T, tenant testutil.Tenant, userPublicID string, category outbox.NotificationCategory) string {
	t.Helper()
	token, _, err := testutil.TokenManager().IssueEmailUnsubscribeToken(userPublicID, tenant.ID.String(), string(category), time.Now())
	if err != nil {
		t.Fatalf("issue unsubscribe token for %s: %v", userPublicID, err)
	}
	return token
}

func unsubscribeRequest(tenant testutil.Tenant, token string) *publirav1.UnsubscribeNotificationEmailRequest {
	return &publirav1.UnsubscribeNotificationEmailRequest{Tenant: tenantContext(tenant), Token: token}
}

// A token turns off the one email cell it names, for the one reader it names,
// with no session behind the request, and presented again it answers the same
// and turns nothing back on.
func TestDBUnsubscribeNotificationEmailTurnsOffTheCellTheTokenNames(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTUNA", "unsubscribe-a.example.com", "Unsubscribe A")
	reader := env.PG.SeedTenantUser(t, tenant.ID, "READERUNA", "reader-unsubscribe-a@example.com", "Reader A", "tenant_member")
	other := env.PG.SeedTenantUser(t, tenant.ID, "OTHERUNA1", "other-unsubscribe-a@example.com", "Other A", "tenant_member")
	client := env.notificationClient()

	// The reader turned the announcement mail off on their own before, which
	// the unsubscribe must leave as it is.
	if _, err := env.authClient().UpdateNotificationSettings(testutil.WithBearer(context.Background(), tokenFor(t, tenant, reader)), &publirav1.UpdateNotificationSettingsRequest{
		Tenant:                    tenantContext(tenant),
		AnnouncementsEmailEnabled: proto.Bool(false),
	}); err != nil {
		t.Fatalf("UpdateNotificationSettings: %v", err)
	}

	token := unsubscribeTokenFor(t, tenant, reader.PublicID, outbox.NotificationCategoryComments)
	for _, attempt := range []string{"first", "replayed"} {
		response, err := client.UnsubscribeNotificationEmail(context.Background(), unsubscribeRequest(tenant, token))
		if err != nil {
			t.Fatalf("%s UnsubscribeNotificationEmail: %v", attempt, err)
		}
		if got, want := response.GetCategory(), publirav1.NotificationEmailCategory_NOTIFICATION_EMAIL_CATEGORY_COMMENTS; got != want {
			t.Fatalf("%s category = %v, want %v", attempt, got, want)
		}
	}

	read, err := env.authClient().GetNotificationSettings(testutil.WithBearer(context.Background(), tokenFor(t, tenant, reader)), getNotificationSettingsRequest(tenant))
	if err != nil {
		t.Fatalf("GetNotificationSettings: %v", err)
	}
	want := allNotificationPreferencesOn()
	want.CommentsEmailEnabled = false
	want.AnnouncementsEmailEnabled = false
	assertNotificationPreferences(t, "after the unsubscribe", read.GetPreferences(), want)

	if got := env.countRows(t, "SELECT COUNT(*) FROM user_notification_settings WHERE tenant_id = $1 AND user_id = $2", tenant.ID, other.ID); got != 0 {
		t.Fatalf("settings rows of another reader = %d, want none", got)
	}
}

// Each category a mail answers to turns off its own email cell.
func TestDBUnsubscribeNotificationEmailTurnsOffEachCategorysOwnCell(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTUNB", "unsubscribe-b.example.com", "Unsubscribe B")
	client := env.notificationClient()

	for index, tc := range []struct {
		category outbox.NotificationCategory
		want     func(*publirav1.NotificationPreferences)
	}{
		{outbox.NotificationCategoryFollowedEpisodes, func(p *publirav1.NotificationPreferences) { p.FollowedEpisodesEmailEnabled = false }},
		{outbox.NotificationCategoryFollowedCreators, func(p *publirav1.NotificationPreferences) { p.FollowedCreatorsEmailEnabled = false }},
		{outbox.NotificationCategoryComments, func(p *publirav1.NotificationPreferences) { p.CommentsEmailEnabled = false }},
		{outbox.NotificationCategoryAnnouncements, func(p *publirav1.NotificationPreferences) { p.AnnouncementsEmailEnabled = false }},
	} {
		t.Run(string(tc.category), func(t *testing.T) {
			suffix := string(rune('A' + index))
			reader := env.PG.SeedTenantUser(t, tenant.ID, "READERUNB"+suffix, "reader-unsubscribe-b-"+strings.ToLower(suffix)+"@example.com", "Reader B", "tenant_member")
			if _, err := client.UnsubscribeNotificationEmail(context.Background(), unsubscribeRequest(tenant, unsubscribeTokenFor(t, tenant, reader.PublicID, tc.category))); err != nil {
				t.Fatalf("UnsubscribeNotificationEmail: %v", err)
			}
			read, err := env.authClient().GetNotificationSettings(testutil.WithBearer(context.Background(), tokenFor(t, tenant, reader)), getNotificationSettingsRequest(tenant))
			if err != nil {
				t.Fatalf("GetNotificationSettings: %v", err)
			}
			want := allNotificationPreferencesOn()
			tc.want(want)
			assertNotificationPreferences(t, string(tc.category), read.GetPreferences(), want)
		})
	}
}

// A token is the whole of the credential, so one that was altered, that names
// another tenant, that is not an unsubscribe token, or that names a category
// with no email cell turns nothing off, and one whose reader is gone answers
// that the reader is not found.
func TestDBUnsubscribeNotificationEmailRefusesATokenItCannotTrust(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTUNC", "unsubscribe-c.example.com", "Unsubscribe C")
	another := env.seedTenant(t, "TENANTUND", "unsubscribe-d.example.com", "Unsubscribe D")
	reader := env.PG.SeedTenantUser(t, tenant.ID, "READERUNC", "reader-unsubscribe-c@example.com", "Reader C", "tenant_member")
	client := env.notificationClient()

	valid := unsubscribeTokenFor(t, tenant, reader.PublicID, outbox.NotificationCategoryFollowedEpisodes)
	// The first character of the signature, not the last: the last carries
	// two padding bits a lenient decoder ignores.
	signature := strings.LastIndex(valid, ".") + 1
	replacement := "A"
	if valid[signature] == 'A' {
		replacement = "B"
	}
	altered := valid[:signature] + replacement + valid[signature+1:]
	wrongCategory, _, err := testutil.TokenManager().IssueEmailUnsubscribeToken(reader.PublicID, tenant.ID.String(), string(outbox.NotificationCategoryEveryone), time.Now())
	if err != nil {
		t.Fatalf("issue a token for everyone: %v", err)
	}
	session, _, err := testutil.TokenManager().Issue(reader.PublicID, auth.AudiencePublic, tenant.ID.String(), reader.Role, reader.CredentialsVersion, time.Now())
	if err != nil {
		t.Fatalf("issue an access token: %v", err)
	}

	for name, tc := range map[string]struct {
		request *publirav1.UnsubscribeNotificationEmailRequest
		want    connect.Code
	}{
		"an altered token": {
			request: unsubscribeRequest(tenant, altered),
			want:    connect.CodeUnauthenticated,
		},
		"a token presented on another tenant": {
			request: unsubscribeRequest(another, valid),
			want:    connect.CodeUnauthenticated,
		},
		"another tenant's token": {
			request: unsubscribeRequest(tenant, unsubscribeTokenFor(t, another, reader.PublicID, outbox.NotificationCategoryFollowedEpisodes)),
			want:    connect.CodeUnauthenticated,
		},
		"an access token": {
			request: unsubscribeRequest(tenant, session),
			want:    connect.CodeUnauthenticated,
		},
		"no token": {
			request: unsubscribeRequest(tenant, ""),
			want:    connect.CodeUnauthenticated,
		},
		"a category with no email cell": {
			request: unsubscribeRequest(tenant, wrongCategory),
			want:    connect.CodeInvalidArgument,
		},
		"a reader who is gone": {
			request: unsubscribeRequest(tenant, unsubscribeTokenFor(t, tenant, "GONEREADER01", outbox.NotificationCategoryFollowedEpisodes)),
			want:    connect.CodeNotFound,
		},
	} {
		t.Run(name, func(t *testing.T) {
			_, err := client.UnsubscribeNotificationEmail(context.Background(), tc.request)
			if got := connect.CodeOf(err); got != tc.want {
				t.Fatalf("code = %v, want %v (err=%v)", got, tc.want, err)
			}
		})
	}

	if got := env.countRows(t, "SELECT COUNT(*) FROM user_notification_settings WHERE user_id = $1", reader.ID); got != 0 {
		t.Fatalf("settings rows written by refused requests = %d, want none", got)
	}
}

// The unsubscribe writes the same settings row UpdateNotificationSettings
// does, so it spends the same allowance of the reader the token names.
func TestDBUnsubscribeNotificationEmailChargesTheReaderAllowance(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnvWithGuards(t, guardsWith(func(policy *platformpolicy.Policy) {
		policy.Community.NotificationSettingsUpdate = platformpolicy.MinuteDay{PerMinute: 1, PerDay: 1}
	}))
	tenant := env.seedTenant(t, "TENANTUNE", "unsubscribe-e.example.com", "Unsubscribe E")
	reader := env.PG.SeedTenantUser(t, tenant.ID, "READERUNE", "reader-unsubscribe-e@example.com", "Reader E", "tenant_member")
	client := env.notificationClient()

	if _, err := client.UnsubscribeNotificationEmail(context.Background(), unsubscribeRequest(tenant, unsubscribeTokenFor(t, tenant, reader.PublicID, outbox.NotificationCategoryComments))); err != nil {
		t.Fatalf("UnsubscribeNotificationEmail within the allowance: %v", err)
	}
	_, err := client.UnsubscribeNotificationEmail(context.Background(), unsubscribeRequest(tenant, unsubscribeTokenFor(t, tenant, reader.PublicID, outbox.NotificationCategoryAnnouncements)))
	if connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("UnsubscribeNotificationEmail past the allowance code = %v, want resource_exhausted (err=%v)", connect.CodeOf(err), err)
	}
	if got := env.countRows(t, "SELECT COUNT(*) FROM user_notification_settings WHERE user_id = $1 AND NOT announcements_email_enabled", reader.ID); got != 0 {
		t.Fatalf("announcement cells turned off past the allowance = %d, want none", got)
	}
}
