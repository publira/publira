package dbtest

import (
	"context"
	"database/sql"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/testutil"
)

func TestDBListAnnouncementsForUserPaginatesBothDirections(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenantID := mustInsertTenant(t, ctx, pg.DB, "NOTIFTENANT1", "notif.example.com", "admin-notif.example.com", "Notification Tenant")
	userID := mustInsertUser(t, ctx, pg.DB, tenantID, "NOTIFUSER001", "notif-user@example.com", "Notification User")
	// Scheduled announcements, created in the reverse of the order they were
	// delivered in: the list follows the delivery.
	deliveredAt := time.Now().UTC().Truncate(time.Microsecond)
	createdAt := deliveredAt.Add(-time.Hour)
	ids := make([]uuid.UUID, 4)
	for index := range ids {
		offset := time.Duration(index) * time.Minute
		ids[index] = mustInsertAnnouncement(t, ctx, pg.DB, tenantID, createdAt.Add(offset), deliveredAt.Add(-offset))
	}

	queries := dbmodels.New(pg.DB)
	firstPage, err := queries.ListAnnouncementsForUserDesc(ctx, dbmodels.ListAnnouncementsForUserDescParams{
		TenantID: tenantID,
		UserID:   uuid.NullUUID{UUID: userID, Valid: true},
		Limit:    2,
	})
	if err != nil {
		t.Fatalf("ListAnnouncementsForUserDesc first page: %v", err)
	}
	if got := announcementDescIDs(firstPage); !slices.Equal(got, ids[:2]) {
		t.Fatalf("first page IDs = %v, want %v", got, ids[:2])
	}

	inclusiveNextPage, err := queries.ListAnnouncementsForUserDesc(ctx, dbmodels.ListAnnouncementsForUserDescParams{
		TenantID:          tenantID,
		UserID:            uuid.NullUUID{UUID: userID, Valid: true},
		CursorID:          uuid.NullUUID{UUID: firstPage[1].ID, Valid: true},
		CursorDeliveredAt: firstPage[1].DeliveredAt,
		CursorInclusive:   true,
		Limit:             2,
	})
	if err != nil {
		t.Fatalf("ListAnnouncementsForUserDesc inclusive page: %v", err)
	}
	if got := announcementDescIDs(inclusiveNextPage); !slices.Equal(got, ids[1:3]) {
		t.Fatalf("inclusive next page IDs = %v, want boundary included %v", got, ids[1:3])
	}

	secondPage, err := queries.ListAnnouncementsForUserDesc(ctx, dbmodels.ListAnnouncementsForUserDescParams{
		TenantID:          tenantID,
		UserID:            uuid.NullUUID{UUID: userID, Valid: true},
		CursorID:          uuid.NullUUID{UUID: firstPage[1].ID, Valid: true},
		CursorDeliveredAt: firstPage[1].DeliveredAt,
		Limit:             2,
	})
	if err != nil {
		t.Fatalf("ListAnnouncementsForUserDesc second page: %v", err)
	}
	if got := announcementDescIDs(secondPage); !slices.Equal(got, ids[2:]) {
		t.Fatalf("second page IDs = %v, want %v", got, ids[2:])
	}

	previousPage, err := queries.ListAnnouncementsForUserAsc(ctx, dbmodels.ListAnnouncementsForUserAscParams{
		TenantID:          tenantID,
		UserID:            uuid.NullUUID{UUID: userID, Valid: true},
		CursorID:          uuid.NullUUID{UUID: secondPage[0].ID, Valid: true},
		CursorDeliveredAt: secondPage[0].DeliveredAt,
		Limit:             2,
	})
	if err != nil {
		t.Fatalf("ListAnnouncementsForUserAsc previous page: %v", err)
	}
	wantPreviousScan := []uuid.UUID{ids[1], ids[0]}
	if got := announcementAscIDs(previousPage); !slices.Equal(got, wantPreviousScan) {
		t.Fatalf("previous page scan IDs = %v, want ascending scan %v", got, wantPreviousScan)
	}

	inclusivePreviousPage, err := queries.ListAnnouncementsForUserAsc(ctx, dbmodels.ListAnnouncementsForUserAscParams{
		TenantID:          tenantID,
		UserID:            uuid.NullUUID{UUID: userID, Valid: true},
		CursorID:          uuid.NullUUID{UUID: secondPage[0].ID, Valid: true},
		CursorDeliveredAt: secondPage[0].DeliveredAt,
		CursorInclusive:   true,
		Limit:             2,
	})
	if err != nil {
		t.Fatalf("ListAnnouncementsForUserAsc inclusive page: %v", err)
	}
	wantInclusivePreviousScan := []uuid.UUID{ids[2], ids[1]}
	if got := announcementAscIDs(inclusivePreviousPage); !slices.Equal(got, wantInclusivePreviousScan) {
		t.Fatalf("inclusive previous page IDs = %v, want boundary included %v", got, wantInclusivePreviousScan)
	}
}

// Announcements delivered within the same clock tick still have to land on
// separate pages, which is what the id tiebreaker in the sort key is for.
func TestDBListAnnouncementsForUserPaginatesRowsSharingDeliveredAt(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenantID := mustInsertTenant(t, ctx, pg.DB, "NOTIFTENANT2", "notif2.example.com", "admin-notif2.example.com", "Notification Tenant 2")
	userID := mustInsertUser(t, ctx, pg.DB, tenantID, "NOTIFUSER003", "notif-tie@example.com", "Tie User")
	deliveredAt := time.Now().UTC().Truncate(time.Microsecond)
	createdAt := deliveredAt.Add(-time.Hour)
	ids := make([]uuid.UUID, 3)
	for index := range ids {
		ids[index] = mustInsertAnnouncement(t, ctx, pg.DB, tenantID, createdAt.Add(time.Duration(index)*time.Minute), deliveredAt)
	}

	queries := dbmodels.New(pg.DB)
	firstPage, err := queries.ListAnnouncementsForUserDesc(ctx, dbmodels.ListAnnouncementsForUserDescParams{
		TenantID: tenantID,
		UserID:   uuid.NullUUID{UUID: userID, Valid: true},
		Limit:    2,
	})
	if err != nil {
		t.Fatalf("ListAnnouncementsForUserDesc first page: %v", err)
	}
	if len(firstPage) != 2 {
		t.Fatalf("first page count = %d, want the page filled to the limit", len(firstPage))
	}
	secondPage, err := queries.ListAnnouncementsForUserDesc(ctx, dbmodels.ListAnnouncementsForUserDescParams{
		TenantID:          tenantID,
		UserID:            uuid.NullUUID{UUID: userID, Valid: true},
		CursorID:          uuid.NullUUID{UUID: firstPage[1].ID, Valid: true},
		CursorDeliveredAt: firstPage[1].DeliveredAt,
		Limit:             2,
	})
	if err != nil {
		t.Fatalf("ListAnnouncementsForUserDesc second page: %v", err)
	}
	if len(secondPage) != 1 {
		t.Fatalf("second page count = %d, want the single remaining row", len(secondPage))
	}

	seen := append(announcementDescIDs(firstPage), announcementDescIDs(secondPage)...)
	if !slices.Equal(sortedUUIDs(seen), sortedUUIDs(ids)) {
		t.Fatalf("paged IDs = %v, want every row exactly once %v", seen, ids)
	}
}

func TestDBGetAnnouncementForUserStaysInsideTheTenant(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenantID := mustInsertTenant(t, ctx, pg.DB, "NOTIFTENANT2", "notif2.example.com", "admin-notif2.example.com", "Notification Tenant 2")
	otherTenantID := mustInsertTenant(t, ctx, pg.DB, "NOTIFTENANT3", "notif3.example.com", "admin-notif3.example.com", "Notification Tenant 3")
	userID := mustInsertUser(t, ctx, pg.DB, tenantID, "NOTIFUSER011", "notif-user2@example.com", "Notification User")
	now := time.Now().UTC().Truncate(time.Microsecond)

	ownID := mustInsertAnnouncement(t, ctx, pg.DB, tenantID, now, now)
	foreignID := mustInsertAnnouncement(t, ctx, pg.DB, otherTenantID, now, now)

	queries := dbmodels.New(pg.DB)
	own, err := queries.GetAnnouncementForUser(ctx, dbmodels.GetAnnouncementForUserParams{
		ID:       ownID,
		TenantID: tenantID,
		UserID:   uuid.NullUUID{UUID: userID, Valid: true},
	})
	if err != nil {
		t.Fatalf("GetAnnouncementForUser own tenant: %v", err)
	}
	if own.ID != ownID {
		t.Fatalf("own id = %v, want %v", own.ID, ownID)
	}

	for _, announcementID := range []uuid.UUID{foreignID, uuid.Must(uuid.NewV7())} {
		_, err := queries.GetAnnouncementForUser(ctx, dbmodels.GetAnnouncementForUserParams{
			ID:       announcementID,
			TenantID: tenantID,
			UserID:   uuid.NullUUID{UUID: userID, Valid: true},
		})
		if err != sql.ErrNoRows {
			t.Fatalf("GetAnnouncementForUser %s err = %v, want sql.ErrNoRows", announcementID, err)
		}
	}
}

func sortedUUIDs(ids []uuid.UUID) []uuid.UUID {
	sorted := slices.Clone(ids)
	slices.SortFunc(sorted, func(left, right uuid.UUID) int {
		return slices.Compare(left[:], right[:])
	})
	return sorted
}

func mustInsertAnnouncement(
	t *testing.T,
	ctx context.Context,
	db *sql.DB,
	tenantID uuid.UUID,
	createdAt time.Time,
	deliveredAt time.Time,
) uuid.UUID {
	t.Helper()
	id := uuid.Must(uuid.NewV7())
	_, err := db.ExecContext(ctx, `
		INSERT INTO announcements (
			id, tenant_id, announcement_type, created_at, delivered_at
		) VALUES ($1, $2, 'member_episode_published', $3, $4)
	`, id, tenantID, createdAt, deliveredAt)
	if err != nil {
		t.Fatalf("insert announcement: %v", err)
	}
	_, err = db.ExecContext(ctx, `
		INSERT INTO announcement_translations (id, announcement_id, tenant_id, locale, title, body)
		SELECT uuidv7(), $1, t.id, t.default_locale, 'title', 'body'
		FROM tenants t
		WHERE t.id = $2
	`, id, tenantID)
	if err != nil {
		t.Fatalf("insert announcement translation: %v", err)
	}
	return id
}

func announcementDescIDs(rows []dbmodels.ListAnnouncementsForUserDescRow) []uuid.UUID {
	ids := make([]uuid.UUID, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.ID)
	}
	return ids
}

func announcementAscIDs(rows []dbmodels.ListAnnouncementsForUserAscRow) []uuid.UUID {
	ids := make([]uuid.UUID, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.ID)
	}
	return ids
}
