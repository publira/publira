package publicapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"regexp"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/DATA-DOG/go-sqlmock"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/pagination"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	publirav1connect "github.com/publira/publira/server/internal/proto/gen/publira/v1/publirav1connect"
	"github.com/publira/publira/server/internal/testutil"
)

const testPublicUserPublicID = "USR001"

func issueTestPublicToken(tenantID string) string {
	token, _, err := testutil.TokenManager().Issue(
		testPublicUserPublicID,
		auth.AudiencePublic,
		tenantID,
		"tenant_member",
		1,
		time.Now(),
	)
	if err != nil {
		panic(err)
	}
	return token
}

func expectAuthSession(mock sqlmock.Sqlmock, tenantID, userID uuid.UUID, now time.Time) {
	expectSessionNotSignedOut(mock)
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetUserByPublicID)).
		WithArgs(tenantID, testPublicUserPublicID).
		WillReturnRows(sqlmock.NewRows([]string{"id", "public_id", "email", "password_hash", "name", "created_at", "status", "tenant_id", "email_verified_at", "credentials_version", "birth_date", "icon_image_id", "icon_preset_id", "last_locale", "password_proven_at", "email_undeliverable_at", "email_complained_at", "email_proven_at", "email_changed_at"}).
			AddRow(userID, testPublicUserPublicID, "member@example.com", "", "Member User", now, "active", uuid.NullUUID{UUID: tenantID, Valid: true}, now, int32(1), nil, nil, nil, nil, nil, nil, nil, nil, nil))

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListTenantUserRoles)).
		WithArgs(tenantID, userID).
		WillReturnRows(sqlmock.NewRows([]string{"role"}).AddRow("tenant_member"))
}

// expectLegalPagesAgreed answers the check an RPC a reader who owes an
// agreement may not call makes after the session, for a reader who owes none.
func expectLegalPagesAgreed(mock sqlmock.Sqlmock, tenantID, userID uuid.UUID) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetReaderLegalPageAgreements)).
		WithArgs(userID, tenantID).
		WillReturnRows(sqlmock.NewRows([]string{"terms_agreed", "privacy_agreed"}).AddRow(true, true))
}

// The mock answers each query once and refuses one it was not told to expect,
// so a second read of the tenant or of the reader fails the call.
func TestAuthenticateAccessTokenReadsTheTenantAndTheReaderOnce(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now()
	testServer, mock := newTestPublicServer(t)
	expectTenantScope(mock, tenantID, now)
	expectAuthSession(mock, tenantID, userID, now)

	client := publirav1connect.NewAuthServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.GetMe(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.GetMeRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("GetMe: %v", err)
	}
	if got := resp.GetUser().GetPublicId(); got != testPublicUserPublicID {
		t.Fatalf("user = %q, want %q", got, testPublicUserPublicID)
	}
	assertPublicExpectations(t, mock)
}

func TestTenantByContextReadsATenantTheRequestIsNotBoundTo(t *testing.T) {
	boundID := uuid.Must(uuid.NewV7())
	namedID := uuid.Must(uuid.NewV7())
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	server := mustPublicServer(t, db, dbmodels.New(db), nil)
	expectTenantLookup(mock, namedID, "NAMED", time.Now())

	ctx := withRequestTenant(context.Background(), dbmodels.Tenant{ID: boundID, PublicID: "BOUND"})
	tenant, err := server.tenantByContext(ctx, &publirattypesv1.TenantContext{TenantId: namedID.String()})
	if err != nil {
		t.Fatalf("tenantByContext: %v", err)
	}
	if tenant.ID != namedID {
		t.Fatalf("tenant = %s, want %s", tenant.ID, namedID)
	}
	assertPublicExpectations(t, mock)
}

func announcementColumns() *sqlmock.Rows {
	return sqlmock.NewRows([]string{
		"id", "tenant_id", "announcement_type", "link_url", "metadata", "created_at", "pinned", "pinned_until", "delivery", "audience", "deliver_at", "delivered_at", "locale", "title", "body", "is_read", "read_at",
	})
}

func addAnnouncementRow(
	rows *sqlmock.Rows,
	id, tenantID uuid.UUID,
	title string,
	createdAt time.Time,
) *sqlmock.Rows {
	return rows.AddRow(
		id,
		tenantID,
		"member_episode_published",
		"/series/S001/episodes/E001",
		json.RawMessage("{}"),
		createdAt,
		false,
		sql.NullTime{},
		"preferred",
		nil,
		sql.NullTime{},
		createdAt,
		"ja",
		title,
		"The latest episode is out",
		true,
		createdAt,
	)
}

func newAnnouncementClient(
	t *testing.T,
	tenantID, userID uuid.UUID,
	now time.Time,
) (publirav1connect.AuthServiceClient, sqlmock.Sqlmock) {
	t.Helper()
	testServer, mock := newTestPublicServer(t)
	expectTenantScope(mock, tenantID, now)
	expectAuthSession(mock, tenantID, userID, now)
	return publirav1connect.NewAuthServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL))), mock
}

func newListAnnouncementsRequest(tenantID uuid.UUID) *publirav1.ListAnnouncementsRequest {
	return &publirav1.ListAnnouncementsRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	}
}

func announcementTitles(items []*publirav1.AnnouncementItem) []string {
	titles := make([]string, 0, len(items))
	for _, item := range items {
		titles = append(titles, item.Title)
	}
	return titles
}

func TestAuthListAnnouncementsSuccess(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	announcementID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock := newAnnouncementClient(t, tenantID, userID, now)
	expectMemberScope(mock, userID)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListAnnouncementsForUserDesc)).
		WithArgs("ja", uuid.NullUUID{UUID: userID, Valid: true}, tenantID, uuid.NullUUID{}, false, sql.NullTime{}, int32(21)).
		WillReturnRows(addAnnouncementRow(announcementColumns(), announcementID, tenantID, "New Episode", now))

	req := newListAnnouncementsRequest(tenantID)
	req.Limit = -1
	resp, err := client.ListAnnouncements(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), req)
	if err != nil {
		t.Fatalf("ListAnnouncements: %v", err)
	}

	if len(resp.Announcements) != 1 {
		t.Fatalf("announcements count = %d, want 1", len(resp.Announcements))
	}
	if resp.Announcements[0].LinkUrl != "/series/S001/episodes/E001" {
		t.Fatalf("link_url = %q, want /series/S001/episodes/E001", resp.Announcements[0].LinkUrl)
	}
	if !resp.Announcements[0].IsRead {
		t.Fatalf("is_read = false, want true")
	}
	if resp.PreviousToken != "" || resp.NextToken != "" {
		t.Fatalf("tokens = (%q, %q), want both empty", resp.PreviousToken, resp.NextToken)
	}

	assertPublicExpectations(t, mock)
}

func TestAuthListAnnouncementsFirstPageReportsNextToken(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	client, mock := newAnnouncementClient(t, tenantID, userID, now)
	expectMemberScope(mock, userID)
	ids := []uuid.UUID{uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())}

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListAnnouncementsForUserDesc)).
		WithArgs("ja", uuid.NullUUID{UUID: userID, Valid: true}, tenantID, uuid.NullUUID{}, false, sql.NullTime{}, int32(3)).
		WillReturnRows(addAnnouncementRow(
			addAnnouncementRow(
				addAnnouncementRow(announcementColumns(), ids[0], tenantID, "first", now),
				ids[1], tenantID, "second", now.Add(-time.Minute),
			),
			ids[2], tenantID, "third", now.Add(-2*time.Minute),
		))

	req := newListAnnouncementsRequest(tenantID)
	req.Limit = 2
	resp, err := client.ListAnnouncements(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), req)
	if err != nil {
		t.Fatalf("ListAnnouncements: %v", err)
	}
	if got := announcementTitles(resp.Announcements); !slices.Equal(got, []string{"first", "second"}) {
		t.Fatalf("titles = %v, want the over-fetched row dropped", got)
	}
	if resp.PreviousToken != "" {
		t.Fatalf("previous_token = %q, want empty on the first page", resp.PreviousToken)
	}
	cursor, err := pagination.Decode(resp.NextToken)
	if err != nil {
		t.Fatalf("decode next_token: %v", err)
	}
	wantKeys := []string{now.Add(-time.Minute).Format(time.RFC3339Nano), ids[1].String()}
	if cursor.Direction != pagination.Forward || !slices.Equal(cursor.Keys, wantKeys) {
		t.Fatalf("next_token = %+v, want forward keys %v", cursor, wantKeys)
	}

	assertPublicExpectations(t, mock)
}

func TestAuthListAnnouncementsFollowsNextToken(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	boundaryID := uuid.Must(uuid.NewV7())
	boundaryAt := now.Add(-time.Minute)
	client, mock := newAnnouncementClient(t, tenantID, userID, now)
	expectMemberScope(mock, userID)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListAnnouncementsForUserDesc)).
		WithArgs("ja", uuid.NullUUID{UUID: userID, Valid: true}, tenantID, boundaryID, false, boundaryAt, int32(3)).
		WillReturnRows(addAnnouncementRow(announcementColumns(), uuid.Must(uuid.NewV7()), tenantID, "last", now.Add(-2*time.Minute)))

	req := newListAnnouncementsRequest(tenantID)
	req.Limit = 2
	req.Token = pagination.Encode(pagination.Forward, boundaryAt.Format(time.RFC3339Nano), boundaryID.String())
	resp, err := client.ListAnnouncements(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), req)
	if err != nil {
		t.Fatalf("ListAnnouncements: %v", err)
	}
	if resp.PreviousToken == "" {
		t.Fatal("previous_token is empty, want a token back to the page the client came from")
	}
	if resp.NextToken != "" {
		t.Fatalf("next_token = %q, want empty on the last page", resp.NextToken)
	}

	assertPublicExpectations(t, mock)
}

func TestAuthListAnnouncementsFollowsPreviousTokenBackwards(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC().Truncate(time.Microsecond)
	boundaryID := uuid.Must(uuid.NewV7())
	boundaryAt := now.Add(-10 * time.Minute)
	client, mock := newAnnouncementClient(t, tenantID, userID, now)
	expectMemberScope(mock, userID)

	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListAnnouncementsForUserAsc)).
		WithArgs("ja", uuid.NullUUID{UUID: userID, Valid: true}, tenantID, boundaryID, false, boundaryAt, int32(3)).
		WillReturnRows(addAnnouncementRow(
			addAnnouncementRow(announcementColumns(), uuid.Must(uuid.NewV7()), tenantID, "older", now.Add(-2*time.Minute)),
			uuid.Must(uuid.NewV7()), tenantID, "newer", now.Add(-time.Minute),
		))

	req := newListAnnouncementsRequest(tenantID)
	req.Limit = 2
	req.Token = pagination.Encode(pagination.Backward, boundaryAt.Format(time.RFC3339Nano), boundaryID.String())
	resp, err := client.ListAnnouncements(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), req)
	if err != nil {
		t.Fatalf("ListAnnouncements: %v", err)
	}
	if got := announcementTitles(resp.Announcements); !slices.Equal(got, []string{"newer", "older"}) {
		t.Fatalf("titles = %v, want backward page restored to descending order", got)
	}
	if resp.PreviousToken != "" {
		t.Fatalf("previous_token = %q, want empty once the scan reached the first page", resp.PreviousToken)
	}
	if resp.NextToken == "" {
		t.Fatal("next_token is empty, want a token back to the page the client came from")
	}

	assertPublicExpectations(t, mock)
}

func TestAuthListAnnouncementsEmptyPageKeepsAWayBack(t *testing.T) {
	tests := []struct {
		name                string
		direction           pagination.Direction
		wantQuery           string
		wantRecoveryQuery   string
		wantRecoveredTitles []string
	}{
		{
			name:                "forward",
			direction:           pagination.Forward,
			wantQuery:           dbmodels.ListAnnouncementsForUserDesc,
			wantRecoveryQuery:   dbmodels.ListAnnouncementsForUserAsc,
			wantRecoveredTitles: []string{"newer", "boundary"},
		},
		{
			name:                "backward",
			direction:           pagination.Backward,
			wantQuery:           dbmodels.ListAnnouncementsForUserAsc,
			wantRecoveryQuery:   dbmodels.ListAnnouncementsForUserDesc,
			wantRecoveredTitles: []string{"boundary", "older"},
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			tenantID := uuid.Must(uuid.NewV7())
			userID := uuid.Must(uuid.NewV7())
			now := time.Now().UTC().Truncate(time.Microsecond)
			boundaryID := uuid.Must(uuid.NewV7())
			client, mock := newAnnouncementClient(t, tenantID, userID, now)
			expectMemberScope(mock, userID)

			mock.ExpectQuery(regexp.QuoteMeta(test.wantQuery)).
				WithArgs("ja", uuid.NullUUID{UUID: userID, Valid: true}, tenantID, boundaryID, false, now, int32(21)).
				WillReturnRows(announcementColumns())

			req := newListAnnouncementsRequest(tenantID)
			req.Token = pagination.Encode(test.direction, now.Format(time.RFC3339Nano), boundaryID.String())
			resp, err := client.ListAnnouncements(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), req)
			if err != nil {
				t.Fatalf("ListAnnouncements: %v", err)
			}
			recoveryToken := resp.PreviousToken
			recoveryDirection := pagination.Backward
			if test.direction == pagination.Backward {
				recoveryToken = resp.NextToken
				recoveryDirection = pagination.Forward
			}
			wantRecoveryToken := pagination.EncodeTimeUUIDRecovery(recoveryDirection, now, boundaryID)
			if recoveryToken != wantRecoveryToken {
				t.Fatalf("recovery token = %q, want %q", recoveryToken, wantRecoveryToken)
			}

			expectTenantScope(mock, tenantID, now)
			expectAuthSession(mock, tenantID, userID, now)
			expectMemberScope(mock, userID)
			recoveryRows := addAnnouncementRow(announcementColumns(), boundaryID, tenantID, "boundary", now)
			if test.direction == pagination.Forward {
				recoveryRows = addAnnouncementRow(recoveryRows, uuid.Must(uuid.NewV7()), tenantID, "newer", now.Add(time.Minute))
			} else {
				recoveryRows = addAnnouncementRow(recoveryRows, uuid.Must(uuid.NewV7()), tenantID, "older", now.Add(-time.Minute))
			}
			mock.ExpectQuery(regexp.QuoteMeta(test.wantRecoveryQuery)).
				WithArgs("ja", uuid.NullUUID{UUID: userID, Valid: true}, tenantID, boundaryID, true, now, int32(21)).
				WillReturnRows(recoveryRows)

			recoveryReq := newListAnnouncementsRequest(tenantID)
			recoveryReq.Token = recoveryToken
			recovered, err := client.ListAnnouncements(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), recoveryReq)
			if err != nil {
				t.Fatalf("ListAnnouncements recovery: %v", err)
			}
			if got := announcementTitles(recovered.Announcements); !slices.Equal(got, test.wantRecoveredTitles) {
				t.Fatalf("recovered titles = %v, want %v", got, test.wantRecoveredTitles)
			}

			assertPublicExpectations(t, mock)
		})
	}
}

// Recovery happens once. When the boundary row itself is gone the recovery
// query is empty too, and both tokens stay empty so the client falls back to
// the first page instead of bouncing between empty pages.
func TestAuthListAnnouncementsEmptyRecoveryPageDropsBothTokens(t *testing.T) {
	tests := []struct {
		name      string
		direction pagination.Direction
		wantQuery string
	}{
		{
			name:      "recovering backward",
			direction: pagination.Backward,
			wantQuery: dbmodels.ListAnnouncementsForUserAsc,
		},
		{
			name:      "recovering forward",
			direction: pagination.Forward,
			wantQuery: dbmodels.ListAnnouncementsForUserDesc,
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			tenantID := uuid.Must(uuid.NewV7())
			userID := uuid.Must(uuid.NewV7())
			now := time.Now().UTC().Truncate(time.Microsecond)
			boundaryID := uuid.Must(uuid.NewV7())
			client, mock := newAnnouncementClient(t, tenantID, userID, now)
			expectMemberScope(mock, userID)

			mock.ExpectQuery(regexp.QuoteMeta(test.wantQuery)).
				WithArgs("ja", uuid.NullUUID{UUID: userID, Valid: true}, tenantID, boundaryID, true, now, int32(21)).
				WillReturnRows(announcementColumns())

			req := newListAnnouncementsRequest(tenantID)
			req.Token = pagination.EncodeTimeUUIDRecovery(test.direction, now, boundaryID)
			resp, err := client.ListAnnouncements(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), req)
			if err != nil {
				t.Fatalf("ListAnnouncements: %v", err)
			}
			if len(resp.Announcements) != 0 {
				t.Fatalf("announcements = %v, want an empty page", announcementTitles(resp.Announcements))
			}
			if resp.PreviousToken != "" || resp.NextToken != "" {
				t.Fatalf(
					"previous_token = %q / next_token = %q, want both empty once recovery also came back empty",
					resp.PreviousToken, resp.NextToken,
				)
			}

			assertPublicExpectations(t, mock)
		})
	}
}

func TestAuthListAnnouncementsInvalidToken(t *testing.T) {
	boundaryAt := time.Now().UTC().Truncate(time.Microsecond).Format(time.RFC3339Nano)
	boundaryID := uuid.Must(uuid.NewV7()).String()

	// Every one of these fails before the query runs, so no row is mocked.
	tests := map[string]string{
		"not a token":        "not-a-valid-token",
		"too few keys":       pagination.Encode(pagination.Forward, boundaryAt),
		"too many keys":      pagination.Encode(pagination.Forward, boundaryAt, boundaryID, "inclusive", "extra"),
		"unknown third key":  pagination.Encode(pagination.Forward, boundaryAt, boundaryID, "exclusive"),
		"created_at not iso": pagination.Encode(pagination.Forward, "2026-08-11 00:00:00", boundaryID),
		"id not a uuid":      pagination.Encode(pagination.Forward, boundaryAt, "not-a-uuid"),
	}

	for name, token := range tests {
		t.Run(name, func(t *testing.T) {
			tenantID := uuid.Must(uuid.NewV7())
			userID := uuid.Must(uuid.NewV7())
			now := time.Now().UTC().Truncate(time.Microsecond)
			client, mock := newAnnouncementClient(t, tenantID, userID, now)

			req := newListAnnouncementsRequest(tenantID)
			req.Token = token
			_, err := client.ListAnnouncements(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), req)
			if connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("ListAnnouncements code = %v, want %v", connect.CodeOf(err), connect.CodeInvalidArgument)
			}
			if err.Error() != "invalid_argument: token is invalid" {
				t.Fatalf("error = %q, want token internals hidden", err)
			}

			assertPublicExpectations(t, mock)
		})
	}
}

func TestAuthGetAnnouncement(t *testing.T) {
	t.Run("success", func(t *testing.T) {
		tenantID := uuid.Must(uuid.NewV7())
		userID := uuid.Must(uuid.NewV7())
		announcementID := uuid.Must(uuid.NewV7())
		now := time.Now().UTC().Truncate(time.Microsecond)
		client, mock := newAnnouncementClient(t, tenantID, userID, now)
		expectMemberScope(mock, userID)

		mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetAnnouncementForUser)).
			WithArgs("ja", userID, announcementID, tenantID).
			WillReturnRows(addAnnouncementRow(announcementColumns(), announcementID, tenantID, "New Episode", now))
		mock.ExpectQuery(regexp.QuoteMeta(dbmodels.ListAnnouncementTranslationLocales)).
			WithArgs(tenantID, announcementID).
			WillReturnRows(sqlmock.NewRows([]string{"locale"}).AddRow("en").AddRow("ja"))

		resp, err := client.GetAnnouncement(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.GetAnnouncementRequest{
			Tenant:         &publirattypesv1.TenantContext{TenantId: tenantID.String()},
			AnnouncementId: announcementID.String(),
		})
		if err != nil {
			t.Fatalf("GetAnnouncement: %v", err)
		}
		if resp.Announcement == nil {
			t.Fatal("announcement is nil")
		}
		if resp.Announcement.Id != announcementID.String() {
			t.Fatalf("id = %q, want %q", resp.Announcement.Id, announcementID)
		}
		if resp.Announcement.LinkUrl != "/series/S001/episodes/E001" {
			t.Fatalf("link_url = %q, want /series/S001/episodes/E001", resp.Announcement.LinkUrl)
		}
		if !resp.Announcement.IsRead {
			t.Fatalf("is_read = false, want true")
		}
		if resp.Announcement.Locale != "ja" {
			t.Fatalf("locale = %q, want ja", resp.Announcement.Locale)
		}
		if !slices.Equal(resp.Locales, []string{"en", "ja"}) {
			t.Fatalf("locales = %v, want [en ja]", resp.Locales)
		}

		assertPublicExpectations(t, mock)
	})

	t.Run("invalid-announcement-id", func(t *testing.T) {
		tenantID := uuid.Must(uuid.NewV7())
		userID := uuid.Must(uuid.NewV7())
		now := time.Now().UTC()
		client, mock := newAnnouncementClient(t, tenantID, userID, now)

		_, err := client.GetAnnouncement(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.GetAnnouncementRequest{
			Tenant:         &publirattypesv1.TenantContext{TenantId: tenantID.String()},
			AnnouncementId: "not-a-uuid",
		})
		if connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("code = %v, want %v", connect.CodeOf(err), connect.CodeInvalidArgument)
		}

		assertPublicExpectations(t, mock)
	})

	t.Run("not-found", func(t *testing.T) {
		tenantID := uuid.Must(uuid.NewV7())
		userID := uuid.Must(uuid.NewV7())
		announcementID := uuid.Must(uuid.NewV7())
		now := time.Now().UTC()
		client, mock := newAnnouncementClient(t, tenantID, userID, now)
		expectMemberScope(mock, userID)

		mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetAnnouncementForUser)).
			WithArgs("ja", userID, announcementID, tenantID).
			WillReturnRows(announcementColumns())

		_, err := client.GetAnnouncement(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.GetAnnouncementRequest{
			Tenant:         &publirattypesv1.TenantContext{TenantId: tenantID.String()},
			AnnouncementId: announcementID.String(),
		})
		if connect.CodeOf(err) != connect.CodeNotFound {
			t.Fatalf("code = %v, want %v", connect.CodeOf(err), connect.CodeNotFound)
		}
		if err.Error() != "not_found: announcement not found" {
			t.Fatalf("error = %q, want existence hidden", err)
		}

		assertPublicExpectations(t, mock)
	})

	t.Run("database-error-is-hidden", func(t *testing.T) {
		tenantID := uuid.Must(uuid.NewV7())
		userID := uuid.Must(uuid.NewV7())
		announcementID := uuid.Must(uuid.NewV7())
		now := time.Now().UTC()
		client, mock := newAnnouncementClient(t, tenantID, userID, now)
		expectMemberScope(mock, userID)

		mock.ExpectQuery(regexp.QuoteMeta(dbmodels.GetAnnouncementForUser)).
			WithArgs("ja", userID, announcementID, tenantID).
			WillReturnError(errors.New(`pq: relation "announcements" does not exist`))

		_, err := client.GetAnnouncement(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.GetAnnouncementRequest{
			Tenant:         &publirattypesv1.TenantContext{TenantId: tenantID.String()},
			AnnouncementId: announcementID.String(),
		})
		if connect.CodeOf(err) != connect.CodeInternal {
			t.Fatalf("code = %v, want %v", connect.CodeOf(err), connect.CodeInternal)
		}
		if err.Error() != "internal: internal server error" {
			t.Fatalf("error = %q, want database details hidden", err)
		}

		assertPublicExpectations(t, mock)
	})
}

func TestAuthMarkAnnouncementAsRead(t *testing.T) {
	t.Run("success", func(t *testing.T) {
		testServer, mock := newTestPublicServer(t)

		tenantID := uuid.Must(uuid.NewV7())
		userID := uuid.Must(uuid.NewV7())
		announcementID := uuid.Must(uuid.NewV7())
		now := time.Now().UTC()

		expectTenantScope(mock, tenantID, now)
		expectAuthSession(mock, tenantID, userID, now)
		expectLegalPagesAgreed(mock, tenantID, userID)
		expectNoSavedPlatformPolicy(mock)
		expectMemberScope(mock, userID)
		mock.ExpectQuery(regexp.QuoteMeta(dbmodels.MarkAnnouncementAsRead)).
			WithArgs(announcementID, tenantID, userID).
			WillReturnRows(sqlmock.NewRows([]string{"announcement_id", "user_id", "read_at", "tenant_id"}).
				AddRow(announcementID, userID, now, tenantID))

		client := publirav1connect.NewAuthServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
		resp, err := client.MarkAnnouncementAsRead(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.MarkAnnouncementAsReadRequest{
			Tenant:         &publirattypesv1.TenantContext{TenantId: tenantID.String()},
			AnnouncementId: announcementID.String(),
		})
		if err != nil {
			t.Fatalf("MarkAnnouncementAsRead: %v", err)
		}
		if !resp.Marked {
			t.Fatalf("marked = false, want true")
		}

		assertPublicExpectations(t, mock)
	})

	t.Run("invalid-announcement-id", func(t *testing.T) {
		testServer, mock := newTestPublicServer(t)

		tenantID := uuid.Must(uuid.NewV7())
		userID := uuid.Must(uuid.NewV7())
		now := time.Now().UTC()

		expectTenantScope(mock, tenantID, now)
		expectAuthSession(mock, tenantID, userID, now)
		expectLegalPagesAgreed(mock, tenantID, userID)
		expectNoSavedPlatformPolicy(mock)

		client := publirav1connect.NewAuthServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
		_, err := client.MarkAnnouncementAsRead(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.MarkAnnouncementAsReadRequest{
			Tenant:         &publirattypesv1.TenantContext{TenantId: tenantID.String()},
			AnnouncementId: "not-a-uuid",
		})
		if connect.CodeOf(err) != connect.CodeInvalidArgument {
			t.Fatalf("code = %v, want %v", connect.CodeOf(err), connect.CodeInvalidArgument)
		}

		assertPublicExpectations(t, mock)
	})

	t.Run("not-found", func(t *testing.T) {
		testServer, mock := newTestPublicServer(t)

		tenantID := uuid.Must(uuid.NewV7())
		userID := uuid.Must(uuid.NewV7())
		announcementID := uuid.Must(uuid.NewV7())
		now := time.Now().UTC()

		expectTenantScope(mock, tenantID, now)
		expectAuthSession(mock, tenantID, userID, now)
		expectLegalPagesAgreed(mock, tenantID, userID)
		expectNoSavedPlatformPolicy(mock)
		expectMemberScope(mock, userID)
		mock.ExpectQuery(regexp.QuoteMeta(dbmodels.MarkAnnouncementAsRead)).
			WithArgs(announcementID, tenantID, userID).
			WillReturnRows(sqlmock.NewRows([]string{"announcement_id", "user_id", "read_at", "tenant_id"}))

		client := publirav1connect.NewAuthServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
		_, err := client.MarkAnnouncementAsRead(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.MarkAnnouncementAsReadRequest{
			Tenant:         &publirattypesv1.TenantContext{TenantId: tenantID.String()},
			AnnouncementId: announcementID.String(),
		})
		if connect.CodeOf(err) != connect.CodeNotFound {
			t.Fatalf("code = %v, want %v", connect.CodeOf(err), connect.CodeNotFound)
		}

		assertPublicExpectations(t, mock)
	})
}

func TestAuthMarkAllAnnouncementsAsRead(t *testing.T) {
	testServer, mock := newTestPublicServer(t)

	tenantID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	now := time.Now().UTC()

	expectTenantScope(mock, tenantID, now)
	expectAuthSession(mock, tenantID, userID, now)
	expectLegalPagesAgreed(mock, tenantID, userID)
	expectNoSavedPlatformPolicy(mock)
	expectMemberScope(mock, userID)
	mock.ExpectExec(regexp.QuoteMeta(dbmodels.MarkAllAnnouncementsAsRead)).
		WithArgs(tenantID, userID).
		WillReturnResult(sqlmock.NewResult(0, 3))

	client := publirav1connect.NewAuthServiceClient(connect.NewClient(connecthttp.NewTransport(testServer.Client(), testServer.URL)))
	resp, err := client.MarkAllAnnouncementsAsRead(testutil.WithBearer(context.Background(), issueTestPublicToken(tenantID.String())), &publirav1.MarkAllAnnouncementsAsReadRequest{
		Tenant: &publirattypesv1.TenantContext{TenantId: tenantID.String()},
	})
	if err != nil {
		t.Fatalf("MarkAllAnnouncementsAsRead: %v", err)
	}
	if resp.MarkedCount != 3 {
		t.Fatalf("marked_count = %d, want 3", resp.MarkedCount)
	}

	assertPublicExpectations(t, mock)
}

// expectSessionNotSignedOut answers the session check's question whether the
// token's session has signed out: it has not.
func expectSessionNotSignedOut(mock sqlmock.Sqlmock) {
	mock.ExpectQuery(regexp.QuoteMeta(dbmodels.UserSessionSignedOut)).
		WithArgs(sqlmock.AnyArg(), sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"exists"}).AddRow(false))
}
