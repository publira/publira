package dataexport_test

import (
	"archive/zip"
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/dataexport"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/storage"
	"github.com/publira/publira/server/internal/storage/storagetest"
	"github.com/publira/publira/server/internal/testutil"
)

// exportFixture is a tenant with one reader who holds a record of every kind
// the archive is made of, and a second reader whose records must not appear.
// The bucket holds the reader's icon.
type exportFixture struct {
	pg      *testutil.PostgresEnv
	tenant  testutil.Tenant
	reader  testutil.TenantUser
	other   testutil.TenantUser
	episode testutil.Episode
	bucket  *storagetest.Memory
}

// exportIcon is the image the fixture's reader uploaded as their icon.
var exportIcon = []byte("\x89PNG exported icon")

func newExportFixture(t *testing.T) *exportFixture {
	t.Helper()
	pg := testutil.StartIsolatedPostgres(t)
	tenant := pg.SeedTenant(t, "EXPORT000001", "export.example.com", "Export")
	reader := pg.SeedEndUser(t, tenant.ID, "EXPORTUSR001", "reader@export.example.com", "Reader")
	other := pg.SeedEndUser(t, tenant.ID, "EXPORTUSR002", "other@export.example.com", "Other")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "EXPORTSER001", Title: "The Lighthouse Keeper", Published: true})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EXPORTEPI001", Title: "The First Night", OrderIndex: 1, Price: 500})
	creator := pg.SeedCreator(t, tenant.ID, testutil.CreatorSeed{PublicID: "EXPORTCRE001", Name: "Aoi Tanaka"})
	plan := pg.SeedSubscriptionPlan(t, tenant.ID, testutil.SubscriptionPlanSeed{Name: "Monthly", StripePriceID: "price_export", PriceAmount: 980, Published: true})
	terms := pg.SeedPage(t, tenant.ID, testutil.PageSeed{Slug: "terms", Title: "Terms of service", ContentMarkdown: "Terms.", Published: true})

	f := &exportFixture{pg: pg, tenant: tenant, reader: reader, other: other, episode: episode, bucket: storagetest.NewMemory()}
	f.exec(t, `INSERT INTO series_follows (tenant_id, user_id, series_id) VALUES ($1, $2, $3)`, tenant.ID, reader.ID, series.ID)
	f.exec(t, `INSERT INTO episode_follows (tenant_id, user_id, episode_id) VALUES ($1, $2, $3)`, tenant.ID, reader.ID, episode.ID)
	f.exec(t, `INSERT INTO creator_follows (tenant_id, user_id, creator_id) VALUES ($1, $2, $3)`, tenant.ID, reader.ID, creator.ID)
	f.exec(t, `INSERT INTO series_follows (tenant_id, user_id, series_id) VALUES ($1, $2, $3)`, tenant.ID, other.ID, series.ID)
	f.exec(t, `INSERT INTO episode_reading_positions (tenant_id, user_id, episode_id, page_index, page_count) VALUES ($1, $2, $3, 3, 12)`, tenant.ID, reader.ID, episode.ID)
	f.exec(t, `INSERT INTO episode_reads (id, tenant_id, user_id, episode_id) VALUES ($1, $2, $3, $4)`, uuid.Must(uuid.NewV7()), tenant.ID, reader.ID, episode.ID)
	f.exec(t, `INSERT INTO removed_episode_reads (tenant_id, user_id, episode_id, read_at) VALUES ($1, $2, $3, now())`, tenant.ID, reader.ID, episode.ID)
	f.exec(t, `INSERT INTO episode_ratings (tenant_id, user_id, episode_id, score) VALUES ($1, $2, $3, 4)`, tenant.ID, reader.ID, episode.ID)
	f.exec(t, `INSERT INTO episode_comments (id, tenant_id, public_id, episode_id, user_id, body, status) VALUES ($1, $2, 'EXPORTCOM001', $3, $4, 'What a night.', 'pending')`,
		uuid.Must(uuid.NewV7()), tenant.ID, episode.ID, reader.ID)
	othersComment := uuid.Must(uuid.NewV7())
	f.exec(t, `INSERT INTO episode_comments (id, tenant_id, public_id, episode_id, user_id, body, status) VALUES ($1, $2, 'EXPORTCOM002', $3, $4, 'Spoilers ahead.', 'pending')`,
		othersComment, tenant.ID, episode.ID, other.ID)
	f.exec(t, `INSERT INTO episode_comment_reports (id, tenant_id, comment_id, reporter_user_id, reason) VALUES ($1, $2, $3, $4, 'spoiler')`,
		uuid.Must(uuid.NewV7()), tenant.ID, othersComment, reader.ID)
	pg.SeedPurchase(t, tenant.ID, reader.ID, episode.ID, 500)
	pg.SeedSubscription(t, tenant.ID, reader.ID, plan.ID, testutil.SubscriptionSeed{StripeSubscriptionID: "sub_export", StripeCustomerID: "cus_export", Status: "active"})
	f.exec(t, `INSERT INTO user_notification_settings (tenant_id, user_id, comments_email_enabled) VALUES ($1, $2, false)`, tenant.ID, reader.ID)
	f.exec(t, `INSERT INTO user_viewer_preferences (tenant_id, user_id, wide_viewer_enabled) VALUES ($1, $2, true)`, tenant.ID, reader.ID)
	f.exec(t, `INSERT INTO user_page_consents (tenant_id, user_id, page_version_id) VALUES ($1, $2, $3)`, tenant.ID, reader.ID, terms.VersionID)
	f.exec(t, `INSERT INTO access_tickets (id, tenant_id, public_id, episode_id, user_id, note) VALUES ($1, $2, 'EXPORTTIC001', $3, $4, 'Staff only')`,
		uuid.Must(uuid.NewV7()), tenant.ID, episode.ID, reader.ID)
	message := uuid.Must(uuid.NewV7())
	f.exec(t, `INSERT INTO contact_messages (id, tenant_id, public_id, reference, user_id, reply_to_email, subject, body, staff_note) VALUES ($1, $2, 'EXPORTMSG001', '7K3MA-9QXTB', $3, $4, 'Wrong date', 'My date of birth is wrong.', 'Staff only')`,
		message, tenant.ID, reader.ID, reader.Email)
	f.exec(t, `INSERT INTO contact_message_entries (id, tenant_id, contact_message_id, direction, body, from_email) VALUES ($1, $2, $3, 'reader', 'Any news?', $4)`,
		uuid.Must(uuid.NewV7()), tenant.ID, message, reader.Email)
	f.exec(t, `INSERT INTO user_identities (id, tenant_id, user_id, provider, subject, email_at_link) VALUES ($1, $2, $3, 'google', 'google-sub-export', $4)`,
		uuid.Must(uuid.NewV7()), tenant.ID, reader.ID, reader.Email)
	f.exec(t, `INSERT INTO user_webauthn_credentials (id, public_id, tenant_id, user_id, rp_id, credential_id, public_key, aaguid, transports, backup_eligible, backed_up, name, relying_party)
		VALUES ($1, 'EXPORTPAS001', $2, $3, 'export.example.com', '\x01', '\x02', $4, '{internal}', false, false, 'This laptop', 'site')`,
		uuid.Must(uuid.NewV7()), tenant.ID, reader.ID, uuid.Nil)

	for _, user := range []testutil.TenantUser{reader, other} {
		f.exec(t, `INSERT INTO content_events (id, tenant_id, event_type, user_id, series_id, episode_id, rating_score) VALUES ($1, $2, 'rating', $3, $4, $5, 4)`,
			uuid.Must(uuid.NewV7()), tenant.ID, user.ID, series.ID, episode.ID)
	}
	f.exec(t, `INSERT INTO reader_daily_activity (tenant_id, stat_date, user_id, series_id) VALUES ($1, '2026-11-01', $2, $3)`, tenant.ID, reader.ID, series.ID)
	f.exec(t, `INSERT INTO wait_free_ticket_states (tenant_id, user_id, series_id, next_available_at) VALUES ($1, $2, $3, now() + interval '1 day')`, tenant.ID, reader.ID, series.ID)

	notification := uuid.Must(uuid.NewV7())
	f.exec(t, `INSERT INTO notifications (id, tenant_id, user_id, notification_type, subject_key, payload, category) VALUES ($1, $2, $3, 'comment_approved', 'comment:EXPORTCOM001', '{"comment_id": "EXPORTCOM001"}', 'comments')`,
		notification, tenant.ID, reader.ID)
	f.exec(t, `INSERT INTO notification_reads (notification_id, tenant_id, user_id) VALUES ($1, $2, $3)`, notification, tenant.ID, reader.ID)
	announcement := uuid.Must(uuid.NewV7())
	f.exec(t, `INSERT INTO announcements (id, tenant_id, announcement_type) VALUES ($1, $2, 'announcement')`, announcement, tenant.ID)
	f.exec(t, `INSERT INTO announcement_translations (id, announcement_id, tenant_id, locale, title, body) VALUES ($1, $2, $3, 'en', 'Maintenance tonight', 'The site is down from midnight.')`,
		uuid.Must(uuid.NewV7()), announcement, tenant.ID)
	f.exec(t, `INSERT INTO announcement_reads (announcement_id, tenant_id, user_id) VALUES ($1, $2, $3)`, announcement, tenant.ID, reader.ID)
	f.exec(t, `INSERT INTO user_push_devices (tenant_id, user_id, token, platform) VALUES ($1, $2, 'export-push-token', 'android')`, tenant.ID, reader.ID)

	var purchase uuid.UUID
	if err := pg.DB.QueryRowContext(context.Background(), `SELECT id FROM purchases WHERE tenant_id = $1 AND user_id = $2`, tenant.ID, reader.ID).Scan(&purchase); err != nil {
		t.Fatalf("read the reader's purchase: %v", err)
	}
	code := uuid.Must(uuid.NewV7())
	f.exec(t, `INSERT INTO promotion_codes (id, tenant_id, code, discount_kind, discount_value, target_kind) VALUES ($1, $2, 'EXPORT10', 'percent', 10, 'catalog')`, code, tenant.ID)
	f.exec(t, `INSERT INTO promotion_code_redemptions (id, tenant_id, promotion_code_id, user_id, purchase_id) VALUES ($1, $2, $3, $4, $5)`,
		uuid.Must(uuid.NewV7()), tenant.ID, code, reader.ID, purchase)
	f.exec(t, `INSERT INTO coin_grants (id, tenant_id, user_id, source, coins, remaining_coins, expires_at) VALUES ($1, $2, $3, 'staff', 100, 60, now() + interval '180 days')`,
		uuid.Must(uuid.NewV7()), tenant.ID, reader.ID)
	f.exec(t, `INSERT INTO user_email_change_tokens (id, tenant_id, user_id, current_email, new_email, current_email_token_hash, new_email_token_hash, expires_at, completed_at)
		VALUES ($1, $2, $3, 'before@export.example.com', $4, 'export-current-hash', 'export-new-hash', now() + interval '1 day', now())`,
		uuid.Must(uuid.NewV7()), tenant.ID, reader.ID, reader.Email)

	icon := uuid.Must(uuid.NewV7())
	iconKey := "tenants/" + tenant.PublicID + "/users/" + reader.PublicID + "/" + icon.String() + "-original.png"
	f.exec(t, `INSERT INTO user_images (id, tenant_id, user_id) VALUES ($1, $2, $3)`, icon, tenant.ID, reader.ID)
	f.exec(t, `INSERT INTO user_image_variants (id, tenant_id, user_image_id, label, storage_provider, object_key, content_type, file_size_bytes, width, height)
		VALUES ($1, $2, $3, 'original', 's3', $4, 'image/png', $5, 256, 256)`,
		uuid.Must(uuid.NewV7()), tenant.ID, icon, iconKey, len(exportIcon))
	f.exec(t, `UPDATE users SET icon_image_id = $1 WHERE id = $2`, icon, reader.ID)
	if _, err := f.bucket.Upload(context.Background(), storage.UploadRequest{ObjectKey: iconKey, ContentType: "image/png", Data: exportIcon}); err != nil {
		t.Fatalf("store the reader's icon: %v", err)
	}
	return f
}

func (f *exportFixture) exec(t *testing.T, query string, args ...any) {
	t.Helper()
	if _, err := f.pg.DB.ExecContext(context.Background(), query, args...); err != nil {
		t.Fatalf("seed %q: %v", strings.Fields(query)[2], err)
	}
}

// request records a request for reader, as RequestMyDataExport does.
func (f *exportFixture) request(t *testing.T, user testutil.TenantUser) uuid.UUID {
	t.Helper()
	id := uuid.Must(uuid.NewV7())
	f.exec(t, `INSERT INTO user_data_exports (id, tenant_id, user_id) VALUES ($1, $2, $3)`, id, f.tenant.ID, user.ID)
	return id
}

func (f *exportFixture) row(t *testing.T, id uuid.UUID) dbmodels.UserDataExport {
	t.Helper()
	var row dbmodels.UserDataExport
	if err := f.pg.DB.QueryRowContext(context.Background(), `
		SELECT id, tenant_id, user_id, requested_at, claimed_at, ready_at, failed_at, expires_at, object_key, size_bytes
		FROM user_data_exports WHERE id = $1
	`, id).Scan(&row.ID, &row.TenantID, &row.UserID, &row.RequestedAt, &row.ClaimedAt, &row.ReadyAt, &row.FailedAt, &row.ExpiresAt, &row.ObjectKey, &row.SizeBytes); err != nil {
		t.Fatalf("read data export %s: %v", id, err)
	}
	return row
}

func unzip(t *testing.T, archive []byte) map[string][]byte {
	t.Helper()
	reader, err := zip.NewReader(bytes.NewReader(archive), int64(len(archive)))
	if err != nil {
		t.Fatalf("open the archive: %v", err)
	}
	files := make(map[string][]byte, len(reader.File))
	for _, file := range reader.File {
		r, err := file.Open()
		if err != nil {
			t.Fatalf("open %s: %v", file.Name, err)
		}
		data, err := io.ReadAll(r)
		_ = r.Close()
		if err != nil {
			t.Fatalf("read %s: %v", file.Name, err)
		}
		files[file.Name] = data
	}
	return files
}

// The archive holds a record of every kind the install keeps about the
// reader, and nothing of another reader's, so a disclosure request is
// answered without an operator querying the database by hand.
func TestDBBuildHoldsEveryKindOfRecordOfTheReaderAlone(t *testing.T) {
	t.Parallel()
	f := newExportFixture(t)

	archive, err := dataexport.Build(context.Background(), dbmodels.New(f.pg.OpenContentStatsDB(t)), f.bucket, f.tenant.ID, f.reader.ID, "en")
	if err != nil {
		t.Fatalf("Build: %v", err)
	}
	files := unzip(t, archive)

	for _, name := range []string{
		dataexport.FileFollows, dataexport.FileReadingPositions, dataexport.FileReadingHistory, dataexport.FileRemovedReads,
		dataexport.FileRatings, dataexport.FileComments, dataexport.FileCommentReports,
		dataexport.FilePurchases, dataexport.FileSubscriptions, dataexport.FileLegalPageConsent,
		dataexport.FileAccessTickets, dataexport.FileContactMessages,
		dataexport.FileEmailChanges, dataexport.FileWaitFreeTickets, dataexport.FileActivity,
		dataexport.FileActiveDays, dataexport.FilePromotionCodes, dataexport.FileCoinGrants,
		dataexport.FileNotifications, dataexport.FileAnnouncementReads, dataexport.FilePushDevices,
	} {
		var records []map[string]any
		if err := json.Unmarshal(files[name], &records); err != nil {
			t.Fatalf("%s is not a JSON list: %v\n%s", name, err, files[name])
		}
		if len(records) == 0 {
			t.Fatalf("%s holds no record, want the reader's", name)
		}
	}

	var follows []struct {
		Kind string `json:"kind"`
		Name string `json:"name"`
	}
	mustDecode(t, files[dataexport.FileFollows], &follows)
	if len(follows) != 3 {
		t.Fatalf("follows = %+v, want the reader's series, episode, and Author and none of the other reader's", follows)
	}

	var account struct {
		ID    string `json:"id"`
		Email string `json:"email"`
		Icon  *struct {
			File *string `json:"file"`
		} `json:"icon"`
	}
	mustDecode(t, files[dataexport.FileAccount], &account)
	if account.ID != f.reader.PublicID || account.Email != f.reader.Email {
		t.Fatalf("account = %+v, want %s", account, f.reader.PublicID)
	}
	if account.Icon == nil || account.Icon.File == nil || *account.Icon.File != "icon.png" || !bytes.Equal(files["icon.png"], exportIcon) {
		t.Fatalf("account icon = %s, icon.png = %q, want the uploaded icon carried as icon.png", files[dataexport.FileAccount], files["icon.png"])
	}

	var activity []struct {
		Event        string `json:"event"`
		EpisodeTitle string `json:"episode_title"`
		RatingPoints int    `json:"rating_points"`
	}
	mustDecode(t, files[dataexport.FileActivity], &activity)
	if len(activity) != 1 || activity[0].Event != "rating" || activity[0].EpisodeTitle != "The First Night" || activity[0].RatingPoints != 4 {
		t.Fatalf("activity = %s, want the reader's one rating and none of the other reader's", files[dataexport.FileActivity])
	}

	var notifications []struct {
		Content struct {
			CommentID string `json:"comment_id"`
		} `json:"content"`
		ReadAt *string `json:"read_at"`
	}
	mustDecode(t, files[dataexport.FileNotifications], &notifications)
	if len(notifications) != 1 || notifications[0].Content.CommentID != "EXPORTCOM001" || notifications[0].ReadAt == nil {
		t.Fatalf("notifications = %s, want the reader's notification with its content and when it was read", files[dataexport.FileNotifications])
	}

	var emailChanges []struct {
		FromEmail string `json:"from_email"`
	}
	mustDecode(t, files[dataexport.FileEmailChanges], &emailChanges)
	if len(emailChanges) != 1 || emailChanges[0].FromEmail != "before@export.example.com" {
		t.Fatalf("email changes = %s, want the address the reader changed from", files[dataexport.FileEmailChanges])
	}

	var methods struct {
		LinkedAccounts []map[string]any `json:"linked_accounts"`
		Passkeys       []map[string]any `json:"passkeys"`
	}
	mustDecode(t, files[dataexport.FileSignInMethods], &methods)
	if len(methods.LinkedAccounts) != 1 || len(methods.Passkeys) != 1 {
		t.Fatalf("sign-in methods = %s, want the linked Google account and the passkey", files[dataexport.FileSignInMethods])
	}

	var preferences struct {
		NotificationSettings *struct {
			Comments struct {
				Email bool `json:"email"`
			} `json:"comments"`
		} `json:"notification_settings"`
		ViewerPreferences *struct {
			WideViewer bool `json:"wide_viewer"`
		} `json:"viewer_preferences"`
	}
	mustDecode(t, files[dataexport.FilePreferences], &preferences)
	if preferences.NotificationSettings == nil || preferences.NotificationSettings.Comments.Email || preferences.ViewerPreferences == nil || !preferences.ViewerPreferences.WideViewer {
		t.Fatalf("preferences = %s, want the saved settings", files[dataexport.FilePreferences])
	}

	for name, data := range files {
		if strings.Contains(string(data), "Staff only") {
			t.Fatalf("%s carries a note staff keep for one another", name)
		}
		if strings.Contains(string(data), "Spoilers ahead.") {
			t.Fatalf("%s carries the body of another reader's comment", name)
		}
		for _, secret := range []string{"export-push-token", "export-current-hash", "export-new-hash"} {
			if strings.Contains(string(data), secret) {
				t.Fatalf("%s carries %q, the means to reach the reader's device or to complete their address change", name, secret)
			}
		}
	}

	csv := string(files[dataexport.FilePurchasesCSV])
	if !strings.HasPrefix(csv, "\uFEFFpurchase_id,purchased_at,series_title,episode_number,episode_title,price,") {
		t.Fatalf("purchases.csv starts %q, want the purchase history CSV's header", csv[:min(len(csv), 120)])
	}
	if lines := strings.Split(strings.TrimSuffix(csv, "\r\n"), "\r\n"); len(lines) != 2 || !strings.Contains(lines[1], "The First Night") {
		t.Fatalf("purchases.csv = %q, want the header and the reader's one purchase", csv)
	}
}

func mustDecode(t *testing.T, data []byte, v any) {
	t.Helper()
	if err := json.Unmarshal(data, v); err != nil {
		t.Fatalf("decode %s: %v", data, err)
	}
}

// What a reader removed from their reading history is in neither file of it. A
// subscriber's finished reads are kept for the share of their payments, so the
// archive says so in a file of their own.
func TestDBBuildListsARemovedReadApartFromTheHistory(t *testing.T) {
	t.Parallel()
	f := newExportFixture(t)
	f.exec(t, `DELETE FROM removed_episode_reads WHERE user_id = $1`, f.reader.ID)
	if err := dbmodels.New(f.pg.DB).ClearMyReadingHistory(context.Background(), dbmodels.ClearMyReadingHistoryParams{TenantID: f.tenant.ID, UserID: f.reader.ID}); err != nil {
		t.Fatalf("ClearMyReadingHistory: %v", err)
	}

	archive, err := dataexport.Build(context.Background(), dbmodels.New(f.pg.OpenContentStatsDB(t)), f.bucket, f.tenant.ID, f.reader.ID, "en")
	if err != nil {
		t.Fatalf("Build: %v", err)
	}
	files := unzip(t, archive)
	for name, want := range map[string]int{
		dataexport.FileReadingPositions: 0,
		dataexport.FileReadingHistory:   0,
		dataexport.FileRemovedReads:     1,
	} {
		var records []map[string]any
		mustDecode(t, files[name], &records)
		if len(records) != want {
			t.Errorf("%s = %s, want %d records", name, files[name], want)
		}
	}
}

// One worker pass builds what was asked for, stores it, records it, and
// queues the notice that puts it in the reader's inbox and their mail.
func TestDBRunPendingBuildsStoresAndNotifiesInOnePass(t *testing.T) {
	t.Parallel()
	f := newExportFixture(t)
	id := f.request(t, f.reader)
	bucket := f.bucket
	now := time.Date(2026, 11, 2, 6, 0, 0, 0, time.UTC)

	summary, err := dataexport.RunPending(context.Background(), dataexport.Deps{
		DB:         f.pg.OpenContentStatsDB(t),
		Storage:    bucket,
		Reclaimers: bucket,
		Logger:     slog.New(slog.DiscardHandler),
		Now:        func() time.Time { return now },
	})
	if err != nil || summary != (dataexport.Summary{Built: 1}) {
		t.Fatalf("RunPending = %+v, %v, want one built", summary, err)
	}

	row := f.row(t, id)
	if !row.ReadyAt.Valid || !row.ExpiresAt.Time.Equal(now.Add(7*24*time.Hour)) {
		t.Fatalf("data export = %+v, want ready and kept for seven days", row)
	}
	if prefix := dataexport.ObjectPrefix + f.tenant.PublicID + "/" + id.String() + "/"; !strings.HasPrefix(row.ObjectKey.String, prefix) || !strings.HasSuffix(row.ObjectKey.String, ".zip") {
		t.Fatalf("object key = %q, want a ZIP under %q", row.ObjectKey.String, prefix)
	}
	stored, ok := bucket.Object(row.ObjectKey.String)
	if !ok || int64(len(stored)) != row.SizeBytes.Int64 {
		t.Fatalf("stored archive = %d bytes (%v), want the %d the row records", len(stored), ok, row.SizeBytes.Int64)
	}
	if files := unzip(t, stored); len(files) != 27 || !bytes.Equal(files["icon.png"], exportIcon) {
		t.Fatalf("archive holds %d files, want 27, the icon among them", len(files))
	}

	f.pg.ProcessPendingOutboxEvents(t, map[string]func(context.Context, dbmodels.OutboxEvent) error{
		outbox.EventTypeDataExportReadyNotification: outbox.NewDataExportReadyNotificationHandler(outbox.HandlerConfig{DB: f.pg.OpenOutboxDB(t)}),
	})
	var category string
	var inInbox bool
	if err := f.pg.DB.QueryRowContext(context.Background(), `
		SELECT category, in_inbox FROM notifications
		WHERE tenant_id = $1 AND user_id = $2 AND notification_type = $3
	`, f.tenant.ID, f.reader.ID, outbox.NotificationTypeDataExportReady).Scan(&category, &inInbox); err != nil {
		t.Fatalf("read the reader's notification: %v", err)
	}
	if category != string(outbox.NotificationCategoryAccount) || !inInbox {
		t.Fatalf("notification = %s (in inbox %v), want an account row in the inbox", category, inInbox)
	}
	var mails int
	if err := f.pg.DB.QueryRowContext(context.Background(), `
		SELECT count(*) FROM outbox_events WHERE event_type = $1 AND payload->>'subject_key' = $2
	`, outbox.EventTypeDataExportReadyEmail, outbox.DataExportSubjectKey(id)).Scan(&mails); err != nil {
		t.Fatalf("count the mail: %v", err)
	}
	if mails != 1 {
		t.Fatalf("notification mails queued = %d, want 1", mails)
	}

	if summary, err := dataexport.RunPending(context.Background(), dataexport.Deps{DB: f.pg.OpenContentStatsDB(t), Storage: bucket, Now: func() time.Time { return now }}); err != nil || summary != (dataexport.Summary{}) {
		t.Fatalf("second pass = %+v, %v, want nothing left to build", summary, err)
	}
}

// With no object store to keep it in, a request is given up on rather than
// retried forever, so the reader can ask again once there is one.
func TestDBRunPendingFailsARequestThereIsNoObjectStoreFor(t *testing.T) {
	t.Parallel()
	f := newExportFixture(t)
	id := f.request(t, f.reader)

	summary, err := dataexport.RunPending(context.Background(), dataexport.Deps{DB: f.pg.OpenContentStatsDB(t), Logger: slog.New(slog.DiscardHandler)})
	if err != nil || summary != (dataexport.Summary{Failed: 1}) {
		t.Fatalf("RunPending = %+v, %v, want one failed", summary, err)
	}
	if row := f.row(t, id); !row.FailedAt.Valid || row.ReadyAt.Valid || !row.ExpiresAt.Valid {
		t.Fatalf("data export = %+v, want failed and due for the purge", row)
	}
}

// A stored locale that names no supported language is a fault the archive
// must not hide by being written in the tenant's language instead, so the
// request fails, and nothing is stored.
func TestDBRunPendingFailsARequestWhoseStoredLocaleIsUnsupported(t *testing.T) {
	t.Parallel()
	f := newExportFixture(t)
	f.exec(t, `UPDATE users SET last_locale = 'tlh' WHERE id = $1`, f.reader.ID)
	id := f.request(t, f.reader)
	bucket := storagetest.NewMemory()

	summary, err := dataexport.RunPending(context.Background(), dataexport.Deps{DB: f.pg.OpenContentStatsDB(t), Storage: bucket, Logger: slog.New(slog.DiscardHandler)})
	if err != nil || summary != (dataexport.Summary{Failed: 1}) {
		t.Fatalf("RunPending = %+v, %v, want one failed", summary, err)
	}
	if row := f.row(t, id); !row.FailedAt.Valid || row.ReadyAt.Valid {
		t.Fatalf("data export = %+v, want failed", row)
	}
	if keys := bucket.Keys(); len(keys) != 0 {
		t.Fatalf("bucket = %v, want nothing stored", keys)
	}
}

// failingUploads stores every archive in the bucket but those of one
// request, whose upload fails every time, as an archive too large for the
// upload's time limit would.
type failingUploads struct {
	*storagetest.Memory
	request uuid.UUID
}

func (f failingUploads) Upload(ctx context.Context, req storage.UploadRequest) (storage.UploadResult, error) {
	if strings.Contains(req.ObjectKey, f.request.String()) {
		return storage.UploadResult{}, errors.New("upload timed out")
	}
	return f.Memory.Upload(ctx, req)
}

// A request whose build fails every time is given up on once it has been
// tried MaxAttempts times, and the requests behind it are built on the first
// pass rather than waiting for it, so neither its reader nor anyone after
// them is stuck.
func TestDBRunPendingFailsARequestThatKeepsFailingAndBuildsTheRest(t *testing.T) {
	t.Parallel()
	f := newExportFixture(t)
	stuck := f.request(t, f.reader)
	behind := f.request(t, f.other)
	bucket := failingUploads{Memory: storagetest.NewMemory(), request: stuck}
	db := f.pg.OpenContentStatsDB(t)
	started := time.Date(2026, 11, 2, 6, 0, 0, 0, time.UTC)
	pass := func(attempt int) (dataexport.Summary, error) {
		at := started.Add(time.Duration(attempt-1) * (dataexport.StaleClaim + time.Minute))
		return dataexport.RunPending(context.Background(), dataexport.Deps{
			DB: db, Storage: bucket, Reclaimers: bucket, Logger: slog.New(slog.DiscardHandler), Now: func() time.Time { return at },
		})
	}

	summary, err := pass(1)
	if err == nil || !strings.Contains(err.Error(), stuck.String()) || summary != (dataexport.Summary{Built: 1}) {
		t.Fatalf("first pass = %+v, %v, want the request behind built and the stuck one's failure returned", summary, err)
	}
	if row := f.row(t, behind); !row.ReadyAt.Valid {
		t.Fatalf("request behind = %+v, want ready after the first pass", row)
	}
	for attempt := 2; attempt < dataexport.MaxAttempts; attempt++ {
		if summary, err := pass(attempt); err == nil || summary != (dataexport.Summary{}) {
			t.Fatalf("pass %d = %+v, %v, want the failure returned and the request kept", attempt, summary, err)
		}
		if row := f.row(t, stuck); row.FailedAt.Valid {
			t.Fatalf("after attempt %d, request = %+v, want it still pending", attempt, row)
		}
	}
	if summary, err := pass(dataexport.MaxAttempts); err == nil || summary != (dataexport.Summary{Failed: 1}) {
		t.Fatalf("last pass = %+v, %v, want the request failed", summary, err)
	}
	if row := f.row(t, stuck); !row.FailedAt.Valid || row.ReadyAt.Valid || !row.ExpiresAt.Valid {
		t.Fatalf("request = %+v, want failed and due for the purge", row)
	}
	if summary, err := pass(dataexport.MaxAttempts + 1); err != nil || summary != (dataexport.Summary{}) {
		t.Fatalf("pass after = %+v, %v, want nothing left to try", summary, err)
	}

	if _, err := dbmodels.New(f.pg.DB).CreateUserDataExport(context.Background(), dbmodels.CreateUserDataExportParams{
		ID:       uuid.Must(uuid.NewV7()),
		TenantID: f.tenant.ID,
		UserID:   uuid.NullUUID{UUID: f.reader.ID, Valid: true},
	}); err != nil {
		t.Fatalf("a new request by the same reader: %v, want it accepted", err)
	}
}

// A request every worker that took it up died building is given up on
// without being built again, once it has been taken up MaxAttempts times.
func TestDBRunPendingFailsARequestEveryWorkerDiedBuilding(t *testing.T) {
	t.Parallel()
	f := newExportFixture(t)
	id := f.request(t, f.reader)
	db := f.pg.OpenContentStatsDB(t)
	queries := dbmodels.New(db)
	at := time.Date(2026, 11, 2, 6, 0, 0, 0, time.UTC)
	for range dataexport.MaxAttempts {
		if _, err := queries.ClaimUserDataExportAcrossTenants(context.Background(), dbmodels.ClaimUserDataExportAcrossTenantsParams{
			ClaimedAt:   sql.NullTime{Time: at, Valid: true},
			StaleBefore: at.Add(-dataexport.StaleClaim),
		}); err != nil {
			t.Fatalf("claim at %s: %v", at, err)
		}
		at = at.Add(dataexport.StaleClaim + time.Minute)
	}
	bucket := storagetest.NewMemory()

	summary, err := dataexport.RunPending(context.Background(), dataexport.Deps{
		DB: db, Storage: bucket, Reclaimers: bucket, Logger: slog.New(slog.DiscardHandler), Now: func() time.Time { return at },
	})
	if err != nil || summary != (dataexport.Summary{Failed: 1}) {
		t.Fatalf("RunPending = %+v, %v, want one failed", summary, err)
	}
	if row := f.row(t, id); !row.FailedAt.Valid || row.ReadyAt.Valid {
		t.Fatalf("data export = %+v, want failed", row)
	}
	if keys := bucket.Keys(); len(keys) != 0 {
		t.Fatalf("bucket = %v, want nothing built", keys)
	}
}

// An archive is purged once its seven days are up, and at once with the
// account it was built for, archive and row alike; one still in its time is
// kept.
func TestDBPurgeTakesTheExpiredAndTheDeletedAccountsArchives(t *testing.T) {
	t.Parallel()
	f := newExportFixture(t)
	bucket := storagetest.NewMemory()
	built := time.Date(2026, 11, 2, 6, 0, 0, 0, time.UTC)
	build := func(user testutil.TenantUser) uuid.UUID {
		t.Helper()
		id := f.request(t, user)
		if _, err := dataexport.RunPending(context.Background(), dataexport.Deps{DB: f.pg.OpenContentStatsDB(t), Storage: bucket, Now: func() time.Time { return built }}); err != nil {
			t.Fatalf("RunPending: %v", err)
		}
		return id
	}
	expired := build(f.reader)
	kept := build(f.other)
	f.exec(t, `UPDATE user_data_exports SET expires_at = $1 WHERE id = $2`, built.Add(-time.Minute), expired)
	keptKey := f.row(t, kept).ObjectKey.String

	deleted := f.pg.SeedEndUser(t, f.tenant.ID, "EXPORTUSR003", "deleted@export.example.com", "Deleted")
	pendingOfDeleted := f.request(t, deleted)
	f.exec(t, `DELETE FROM users WHERE id = $1`, deleted.ID)
	if row := f.row(t, pendingOfDeleted); row.UserID.Valid {
		t.Fatalf("data export of a deleted account = %+v, want it to name no reader", row)
	}

	purgeDeps := dataexport.Deps{DB: f.pg.OpenContentStatsDB(t), Reclaimers: bucket, Now: func() time.Time { return built }}
	if counted, err := dataexport.Purge(context.Background(), purgeDeps, true); err != nil || counted.Requests != 2 || counted.Archives != 1 {
		t.Fatalf("dry run = %+v, %v, want the two requests counted", counted, err)
	}
	if keys := bucket.Keys(); len(keys) != 2 {
		t.Fatalf("bucket after a dry run = %v, want both archives kept", keys)
	}
	result, err := dataexport.Purge(context.Background(), purgeDeps, false)
	if err != nil {
		t.Fatalf("Purge: %v", err)
	}
	if result.Requests != 2 || result.Archives != 1 {
		t.Fatalf("Purge = %+v, want the expired request with its archive and the deleted account's", result)
	}
	if keys := bucket.Keys(); !slices.Equal(keys, []string{keptKey}) {
		t.Fatalf("bucket = %v, want only the archive still in its time", keys)
	}
	var left []uuid.UUID
	rows, err := f.pg.DB.QueryContext(context.Background(), `SELECT id FROM user_data_exports`)
	if err != nil {
		t.Fatalf("list data exports: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	for rows.Next() {
		var id uuid.UUID
		if err := rows.Scan(&id); err != nil {
			t.Fatalf("scan: %v", err)
		}
		left = append(left, id)
	}
	if !slices.Equal(left, []uuid.UUID{kept}) {
		t.Fatalf("data exports = %v, want only %s", left, kept)
	}
}

// An archive a build stored and never recorded, as one cut off between the
// two leaves, is deleted once it is a day old; one a row names is kept, and
// so is one too young to tell from a build still recording it.
func TestDBPurgeSweepsAnArchiveNoRowNames(t *testing.T) {
	t.Parallel()
	f := newExportFixture(t)
	bucket := storagetest.NewMemory()
	id := f.request(t, f.reader)
	if _, err := dataexport.RunPending(context.Background(), dataexport.Deps{DB: f.pg.OpenContentStatsDB(t), Storage: bucket}); err != nil {
		t.Fatalf("RunPending: %v", err)
	}
	recorded := f.row(t, id).ObjectKey.String
	unrecorded := dataexport.ObjectKey(f.tenant.PublicID, uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7()))
	if _, err := bucket.Upload(context.Background(), storage.UploadRequest{ObjectKey: unrecorded, Data: []byte("zip")}); err != nil {
		t.Fatalf("store an unrecorded archive: %v", err)
	}
	deps := func(at time.Time) dataexport.Deps {
		return dataexport.Deps{DB: f.pg.OpenContentStatsDB(t), Reclaimers: bucket, Now: func() time.Time { return at }}
	}

	if result, err := dataexport.Purge(context.Background(), deps(time.Now()), false); err != nil || result.Unrecorded != 0 {
		t.Fatalf("Purge of a young unrecorded archive = %+v, %v, want it kept", result, err)
	}
	if result, err := dataexport.Purge(context.Background(), deps(time.Now().Add(25*time.Hour)), true); err != nil || result.Unrecorded != 1 || len(bucket.Keys()) != 2 {
		t.Fatalf("dry run = %+v, %v (bucket %v), want the unrecorded archive counted and kept", result, err, bucket.Keys())
	}
	if result, err := dataexport.Purge(context.Background(), deps(time.Now().Add(25*time.Hour)), false); err != nil || result.Unrecorded != 1 {
		t.Fatalf("Purge a day later = %+v, %v, want the unrecorded archive deleted", result, err)
	}
	if keys := bucket.Keys(); !slices.Equal(keys, []string{recorded}) {
		t.Fatalf("bucket = %v, want the archive the row names alone", keys)
	}
}

// An icon whose image the bucket no longer holds is recorded with no file
// rather than failing the archive, which would fail again on every retry and
// leave the reader with nothing.
func TestDBBuildRecordsAnIconTheBucketNoLongerHolds(t *testing.T) {
	t.Parallel()
	f := newExportFixture(t)

	archive, err := dataexport.Build(context.Background(), dbmodels.New(f.pg.OpenContentStatsDB(t)), storagetest.NewMemory(), f.tenant.ID, f.reader.ID, "en")
	if err != nil {
		t.Fatalf("Build: %v", err)
	}
	files := unzip(t, archive)
	var account struct {
		Icon *struct {
			File       *string `json:"file"`
			UploadedAt string  `json:"uploaded_at"`
		} `json:"icon"`
	}
	mustDecode(t, files[dataexport.FileAccount], &account)
	if account.Icon == nil || account.Icon.File != nil || account.Icon.UploadedAt == "" {
		t.Fatalf("account = %s, want the icon recorded with no file", files[dataexport.FileAccount])
	}
	if _, ok := files["icon.png"]; ok {
		t.Fatal("archive carries icon.png, want no image the bucket does not hold")
	}
}
