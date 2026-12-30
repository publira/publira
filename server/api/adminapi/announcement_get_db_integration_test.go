package adminapi

import (
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"

	"github.com/publira/publira/server/internal/auth"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// GetAnnouncement answers a Tenant auditor what ListAnnouncements lists of the
// same announcement, its translations and audience included, scheduled or
// delivered.
func TestDBGetAnnouncementAnswersWhatTheListDoes(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "GETTENANT01", "get.example.com", "Get Tenant", "GETADMIN0001", "admin@get.example.com")
	auditor := admin.as(env.PG.SeedTenantUser(t, admin.Tenant.ID, "GETAUDITOR01", "auditor@get.example.com", "Get Auditor", auth.RoleTenantAuditor))
	series := env.PG.SeedSeries(t, admin.Tenant.ID, testutil.SeriesSeed{PublicID: "GETSERIES001", Title: "Followed Series", Published: true})
	client := env.announcementClient()

	for _, req := range []*publiraadminv1.CreateAnnouncementRequest{
		{
			Translations: []*publiraadminv1.AnnouncementTranslation{
				{Locale: "en", Title: "Volume 3 is out", Body: "Read it today."},
				{Locale: "ja", Title: "Volume 3 is out (ja)", Body: "Read it today. (ja)"},
			},
			LinkUrl: "/series/GETSERIES001",
			Audience: &publiraadminv1.AnnouncementAudience{Conditions: []*publiraadminv1.AnnouncementAudienceCondition{
				{Condition: &publiraadminv1.AnnouncementAudienceCondition_FollowsSeries_{
					FollowsSeries: &publiraadminv1.AnnouncementAudienceCondition_FollowsSeries{SeriesId: series.ID.String()},
				}},
			}},
		},
		{
			Translations: []*publiraadminv1.AnnouncementTranslation{{Title: "Maintenance", Body: "Closed at nine."}},
			Pinned:       true,
			DeliverAt:    time.Now().Add(time.Hour).UTC().Format(time.RFC3339),
		},
	} {
		req.Tenant = admin.tenantContext()
		if _, err := client.CreateAnnouncement(testutil.WithBearer(t.Context(), admin.token()), req); err != nil {
			t.Fatalf("CreateAnnouncement: %v", err)
		}
	}

	ctx := testutil.WithBearer(t.Context(), auditor.token())
	listed, err := client.ListAnnouncements(ctx, &publiraadminv1.ListAnnouncementsRequest{Tenant: auditor.tenantContext()})
	if err != nil {
		t.Fatalf("ListAnnouncements: %v", err)
	}
	if len(listed.Announcements) != 2 {
		t.Fatalf("listed %d announcements, want 2", len(listed.Announcements))
	}
	for _, want := range listed.Announcements {
		got, err := client.GetAnnouncement(ctx, &publiraadminv1.GetAnnouncementRequest{Tenant: auditor.tenantContext(), AnnouncementId: want.Id})
		if err != nil {
			t.Fatalf("GetAnnouncement %q: %v", want.Title, err)
		}
		if !proto.Equal(got.Announcement, want) {
			t.Errorf("GetAnnouncement = %v, want what the list answers: %v", got.Announcement, want)
		}
	}
}

// Another tenant's announcement is answered as one that does not exist, to an
// operator and to the web service credential alike.
func TestDBGetAnnouncementRefusesAnIDTheTenantDoesNotHave(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnvWithServiceToken(t, testutil.ServiceToken(t, testWebServiceToken))
	tenant := env.seedTenantWithAdmin(t, "GETTENANTA1", "get-a.example.com", "Tenant A", "GETADMINA001", "admin@get-a.example.com")
	other := env.seedTenantWithAdmin(t, "GETTENANTB1", "get-b.example.com", "Tenant B", "GETADMINB001", "admin@get-b.example.com")
	client := env.announcementClient()

	others, err := client.CreateAnnouncement(testutil.WithBearer(t.Context(), other.token()), &publiraadminv1.CreateAnnouncementRequest{
		Tenant:       other.tenantContext(),
		Translations: []*publiraadminv1.AnnouncementTranslation{{Title: "Tenant B only", Body: "Body."}},
	})
	if err != nil {
		t.Fatalf("CreateAnnouncement: %v", err)
	}

	for _, tc := range []struct {
		name string
		id   string
		want connect.Code
	}{
		{name: "another tenant's", id: others.Announcement.Id, want: connect.CodeNotFound},
		{name: "nobody's", id: uuid.Must(uuid.NewV7()).String(), want: connect.CodeNotFound},
		{name: "not a UUID", id: "announcement", want: connect.CodeInvalidArgument},
	} {
		for caller, token := range map[string]string{
			"an operator":            tenant.token(),
			"the service credential": testWebServiceToken,
		} {
			t.Run(tc.name+" to "+caller, func(t *testing.T) {
				_, err := client.GetAnnouncement(testutil.WithBearer(t.Context(), token), &publiraadminv1.GetAnnouncementRequest{
					Tenant:         tenant.tenantContext(),
					AnnouncementId: tc.id,
				})
				if connect.CodeOf(err) != tc.want {
					t.Fatalf("GetAnnouncement error = %v, want %v", err, tc.want)
				}
			})
		}
	}
}
