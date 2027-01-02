package outbox_test

import (
	"context"
	"database/sql"
	"encoding/json"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailrenderer"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/secretcrypto"
	internalsmtp "github.com/publira/publira/server/internal/smtp"
	"github.com/publira/publira/server/internal/testutil"
)

type purchaseReceiptEnv struct {
	pg        *testutil.PostgresEnv
	queries   *dbmodels.Queries
	encryptor *secretcrypto.Manager
	tenantID  uuid.UUID
	readerID  uuid.UUID
	seriesID  uuid.UUID
	episodeID uuid.UUID
}

// newPurchaseReceiptEnv seeds a tenant that sells in English from Tokyo, with
// a reader who can buy an episode of one series and the platform's SMTP
// settings to send the receipt through.
func newPurchaseReceiptEnv(t *testing.T, ctx context.Context) purchaseReceiptEnv {
	t.Helper()

	pg := testutil.StartIsolatedPostgres(t)
	tenant := pg.SeedTenant(t, "OUTBOXPR001", "aoto.example.test", "Aoto Press")
	if _, err := pg.DB.ExecContext(ctx,
		`UPDATE tenants SET default_locale = 'en', timezone = 'Asia/Tokyo' WHERE id = $1`, tenant.ID); err != nil {
		t.Fatalf("set tenant locale and time zone: %v", err)
	}
	reader := pg.SeedEndUser(t, tenant.ID, "OUTBOXPRU01", "reader@example.test", "Rin Amagai")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{Title: "The Lighthouse Keeper", Published: true})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		Title:  "The First Night",
		Price:  500,
		Status: testutil.EpisodeStatusPublished,
	})

	queries := dbmodels.New(pg.DB)
	encryptor, err := secretcrypto.NewManager(map[string][]byte{"test": make([]byte, 32)}, "test")
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	password, err := encryptor.EncryptString(secretcrypto.ForPlatform(secretcrypto.PurposePlatformSMTPPassword), "smtp-password")
	if err != nil {
		t.Fatalf("EncryptString: %v", err)
	}
	if _, err := queries.InsertPlatformSMTPConfig(ctx, dbmodels.InsertPlatformSMTPConfigParams{
		Host: "smtp.example.com", Port: 587, Username: "mailer", PasswordEncrypted: password,
		Encryption: "starttls", FromAddress: "no-reply@example.com",
	}); err != nil {
		t.Fatalf("InsertPlatformSMTPConfig: %v", err)
	}
	return purchaseReceiptEnv{
		pg: pg, queries: queries, encryptor: encryptor,
		tenantID: tenant.ID, readerID: reader.ID, seriesID: series.ID, episodeID: episode.ID,
	}
}

// purchase records a paid checkout the way the payment webhook does, bought at
// purchasedAt.
func (e purchaseReceiptEnv) purchase(t *testing.T, ctx context.Context, checkoutID string, purchasedAt time.Time, expiresAt sql.NullTime) dbmodels.Purchase {
	t.Helper()
	return e.purchaseIn(t, ctx, checkoutID, purchasedAt, expiresAt, false)
}

// purchaseIn is purchase in live or in the provider's test mode.
func (e purchaseReceiptEnv) purchaseIn(t *testing.T, ctx context.Context, checkoutID string, purchasedAt time.Time, expiresAt sql.NullTime, test bool) dbmodels.Purchase {
	t.Helper()

	purchase, err := e.queries.CreatePurchaseFromProviderCheckout(ctx, dbmodels.CreatePurchaseFromProviderCheckoutParams{
		ID:                 uuid.New(),
		TenantID:           e.tenantID,
		UserID:             e.readerID,
		EpisodeID:          e.episodeID,
		PriceAtPurchase:    500,
		ExpiresAt:          expiresAt,
		Provider:           "stripe",
		ProviderCheckoutID: checkoutID,
		IsTest:             test,
		Currency:           "JPY",
		Kind:               "purchase",
	})
	if err != nil {
		t.Fatalf("CreatePurchaseFromProviderCheckout: %v", err)
	}
	if _, err := e.pg.DB.ExecContext(ctx, `UPDATE purchases SET purchased_at = $2 WHERE id = $1`, purchase.ID, purchasedAt); err != nil {
		t.Fatalf("set purchased_at: %v", err)
	}
	return purchase
}

func (e purchaseReceiptEnv) event(t *testing.T, purchaseID uuid.UUID) dbmodels.OutboxEvent {
	t.Helper()

	payload, err := json.Marshal(outbox.PurchaseReceiptPayload{
		TenantID:   e.tenantID.String(),
		PurchaseID: purchaseID.String(),
	})
	if err != nil {
		t.Fatalf("marshal payload: %v", err)
	}
	return dbmodels.OutboxEvent{
		ID:             uuid.Must(uuid.NewV7()),
		TenantID:       uuid.NullUUID{UUID: e.tenantID, Valid: true},
		EventType:      outbox.EventTypePurchaseReceipt,
		Payload:        payload,
		IdempotencyKey: outbox.PurchaseReceiptIdempotencyKey(purchaseID),
	}
}

func (e purchaseReceiptEnv) handler(mailer internalsmtp.RenderedSender, renderer emailrenderer.Renderer) outbox.Handler {
	return outbox.NewPurchaseReceiptEmailHandler(outbox.HandlerConfig{
		DB: e.pg.DB, Encryptor: e.encryptor, Mailer: mailer, Renderer: renderer,
	})
}

// recordingRenderer answers every request with the same HTML and keeps what it
// was asked to render.
type recordingRenderer struct{ requests []emailrenderer.Request }

func (r *recordingRenderer) Render(_ context.Context, request emailrenderer.Request) (emailrenderer.Email, error) {
	r.requests = append(r.requests, request)
	return emailrenderer.Email{HTML: "<p>receipt</p>"}, nil
}

func TestDBPurchaseReceiptEmailTellsTheReaderWhatTheyBought(t *testing.T) {
	t.Parallel()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	env := newPurchaseReceiptEnv(t, ctx)
	purchasedAt := time.Date(2030, time.January, 15, 12, 0, 0, 0, time.UTC)
	purchase := env.purchase(t, ctx, "cs_receipt", purchasedAt,
		sql.NullTime{Time: purchasedAt.Add(48 * time.Hour), Valid: true})

	mailer := &recordingMailer{}
	renderer := &recordingRenderer{}
	if err := env.handler(mailer, renderer)(ctx, env.event(t, purchase.ID)); err != nil {
		t.Fatalf("purchase receipt handler: %v", err)
	}

	if got := mailer.recipients(); len(got) != 1 || got[0] != "reader@example.test" {
		t.Fatalf("mailed %v, want the reader alone", got)
	}
	sent := mailer.sent[0].email
	if sent.Subject != "Aoto Press purchase receipt" {
		t.Errorf("subject = %q", sent.Subject)
	}
	// The instants are written in the tenant's zone, nine hours ahead of UTC.
	for _, fragment := range []string{
		"Series: The Lighthouse Keeper",
		"Episode: The First Night",
		"Price paid: ¥500 (JPY)",
		"Purchased: Jan 15, 2030, 9:00 PM",
		"Readable until: Jan 17, 2030, 9:00 PM",
		"://aoto.example.test/my/library",
	} {
		if !strings.Contains(sent.Text, fragment) {
			t.Errorf("the mail does not carry %q:\n%s", fragment, sent.Text)
		}
	}
	if sent.HTML != "<p>receipt</p>" {
		t.Errorf("HTML = %q, want the renderer's", sent.HTML)
	}

	if len(renderer.requests) != 1 {
		t.Fatalf("rendered %d times, want once", len(renderer.requests))
	}
	request := renderer.requests[0]
	if request.Template != "purchase_receipt" || request.Locale != "en" || request.TimeZone != "Asia/Tokyo" {
		t.Errorf("rendered %s in %s and %s, want purchase_receipt in en and Asia/Tokyo", request.Template, request.Locale, request.TimeZone)
	}
	// The renderer formats the amount itself, so it receives the stored minor
	// unit and currency rather than the text the plain part was written with.
	if request.Data["amount"] != int64(500) || request.Data["currency"] != "JPY" {
		t.Errorf("amount = %#v %#v, want 500 JPY", request.Data["amount"], request.Data["currency"])
	}
	if request.Data["is_test"] != false {
		t.Errorf("is_test = %#v, want false for a live purchase", request.Data["is_test"])
	}
	if strings.Contains(sent.Text, "test mode") {
		t.Errorf("a live purchase's mail calls it a test:\n%s", sent.Text)
	}
	if request.Data["purchased_at"] != "2030-01-15T12:00:00Z" || request.Data["expires_at"] != "2030-01-17T12:00:00Z" {
		t.Errorf("instants = %v and %v, want the stored ones in RFC 3339", request.Data["purchased_at"], request.Data["expires_at"])
	}
}

// A purchase of a volume names the volume where a purchase of an episode
// names the episode, and hands the renderer the volume's title alone.
func TestDBPurchaseReceiptEmailNamesTheVolumeBought(t *testing.T) {
	t.Parallel()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	env := newPurchaseReceiptEnv(t, ctx)
	volume := env.pg.SeedVolume(t, env.tenantID, env.seriesID, testutil.VolumeSeed{
		Title:      "Volume One",
		Price:      900,
		Published:  true,
		EpisodeIDs: []uuid.UUID{env.episodeID},
	})
	purchase, err := env.queries.CreatePurchaseFromProviderVolumeCheckout(ctx, dbmodels.CreatePurchaseFromProviderVolumeCheckoutParams{
		ID:                 uuid.New(),
		TenantID:           env.tenantID,
		UserID:             env.readerID,
		VolumeID:           volume.ID,
		PriceAtPurchase:    900,
		Provider:           "stripe",
		ProviderCheckoutID: "cs_receipt_volume",
		Currency:           "JPY",
	})
	if err != nil {
		t.Fatalf("CreatePurchaseFromProviderVolumeCheckout: %v", err)
	}

	mailer := &recordingMailer{}
	renderer := &recordingRenderer{}
	if err := env.handler(mailer, renderer)(ctx, env.event(t, purchase.ID)); err != nil {
		t.Fatalf("purchase receipt handler: %v", err)
	}
	if len(mailer.sent) != 1 {
		t.Fatalf("sent %d mails, want 1", len(mailer.sent))
	}
	text := mailer.sent[0].email.Text
	for _, fragment := range []string{"Series: The Lighthouse Keeper", "Volume: Volume One", "Price paid: ¥900 (JPY)"} {
		if !strings.Contains(text, fragment) {
			t.Errorf("the mail does not carry %q:\n%s", fragment, text)
		}
	}
	if strings.Contains(text, "Episode:") {
		t.Errorf("the mail of a volume names an episode:\n%s", text)
	}
	if data := renderer.requests[0].Data; data["volume_title"] != "Volume One" || data["episode_title"] != "" {
		t.Errorf("titles = episode %#v, volume %#v; want the volume's alone", data["episode_title"], data["volume_title"])
	}
}

// A purchase with no reading period is readable for good, and its receipt
// names no end.
func TestDBPurchaseReceiptEmailNamesNoEndForAPurchaseWithoutOne(t *testing.T) {
	t.Parallel()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	env := newPurchaseReceiptEnv(t, ctx)
	purchase := env.purchase(t, ctx, "cs_receipt_forever", time.Date(2030, time.January, 15, 12, 0, 0, 0, time.UTC), sql.NullTime{})

	mailer := &recordingMailer{}
	if err := env.handler(mailer, nil)(ctx, env.event(t, purchase.ID)); err != nil {
		t.Fatalf("purchase receipt handler: %v", err)
	}
	if len(mailer.sent) != 1 {
		t.Fatalf("sent %d mails, want 1", len(mailer.sent))
	}
	if text := mailer.sent[0].email.Text; strings.Contains(text, "Readable until") {
		t.Errorf("the mail names an end the purchase does not have:\n%s", text)
	}
}

// The documented setup ends with a purchase in the provider's test mode, and
// its receipt must not read as a record of money taken.
func TestDBPurchaseReceiptEmailSaysATestPurchaseChargedNothing(t *testing.T) {
	t.Parallel()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	env := newPurchaseReceiptEnv(t, ctx)
	purchase := env.purchaseIn(t, ctx, "cs_receipt_test", time.Now(), sql.NullTime{}, true)

	mailer := &recordingMailer{}
	renderer := &recordingRenderer{}
	if err := env.handler(mailer, renderer)(ctx, env.event(t, purchase.ID)); err != nil {
		t.Fatalf("purchase receipt handler: %v", err)
	}
	if len(mailer.sent) != 1 {
		t.Fatalf("sent %d mails, want 1", len(mailer.sent))
	}
	if text := mailer.sent[0].email.Text; !strings.Contains(text, "test mode. No money was charged.") {
		t.Errorf("the mail does not say the test purchase charged nothing:\n%s", text)
	}
	if got := renderer.requests[0].Data["is_test"]; got != true {
		t.Errorf("is_test = %#v, want true", got)
	}
}

// A reader who deleted their account after paying keeps a purchase with no
// user, and there is nobody to send its receipt to.
func TestDBPurchaseReceiptEmailDropsAPurchaseWhoseReaderIsGone(t *testing.T) {
	t.Parallel()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	env := newPurchaseReceiptEnv(t, ctx)
	purchase := env.purchase(t, ctx, "cs_receipt_gone", time.Now(), sql.NullTime{})
	if _, err := env.pg.DB.ExecContext(ctx, `UPDATE purchases SET user_id = NULL WHERE id = $1`, purchase.ID); err != nil {
		t.Fatalf("detach the reader: %v", err)
	}

	mailer := &recordingMailer{}
	logger, logs := newDropLogger(t)
	handler := outbox.NewPurchaseReceiptEmailHandler(outbox.HandlerConfig{
		DB: env.pg.DB, Encryptor: env.encryptor, Logger: logger, Mailer: mailer,
	})
	event := env.event(t, purchase.ID)
	if err := handler(ctx, event); err != nil {
		t.Fatalf("purchase receipt handler: %v", err)
	}
	if len(mailer.sent) != 0 {
		t.Fatalf("sent %d mails, want none", len(mailer.sent))
	}
	assertDropLog(t, logs, event, purchase.ID.String(), "reader_not_found")
}

// A purchase the event names that its tenant does not have is not mailed for, and
// the event is done with a warning rather than dead: the worker cannot tell it
// from a purchase that was deleted, and the tenant-scoped read is what keeps the
// receipt from going out under the wrong tenant.
func TestDBPurchaseReceiptEmailDropsAPurchaseOfAnotherTenant(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	env := newPurchaseReceiptEnv(t, ctx)
	other := env.pg.SeedTenant(t, "OUTBOXPR002", "other.example.test", "Other Press")
	purchase := env.purchase(t, ctx, "cs_receipt_other", time.Now(), sql.NullTime{})

	event := env.event(t, purchase.ID)
	payload, err := json.Marshal(outbox.PurchaseReceiptPayload{TenantID: other.ID.String(), PurchaseID: purchase.ID.String()})
	if err != nil {
		t.Fatalf("marshal payload: %v", err)
	}
	event.TenantID = uuid.NullUUID{UUID: other.ID, Valid: true}
	event.Payload = payload

	mailer := &recordingMailer{}
	logger, logs := newDropLogger(t)
	handler := outbox.NewPurchaseReceiptEmailHandler(outbox.HandlerConfig{
		DB: env.pg.DB, Encryptor: env.encryptor, Logger: logger, Mailer: mailer,
	})
	if err := handler(ctx, event); err != nil {
		t.Fatalf("purchase receipt handler: %v", err)
	}
	if len(mailer.sent) != 0 {
		t.Fatalf("sent %d mails, want none", len(mailer.sent))
	}
	assertDropLog(t, logs, event, purchase.ID.String(), "purchase_not_found")
}

// A purchase of a pack names no series: it says how many of the tenant's coins
// it bought, under the tenant's word for them in its default locale, and until
// when they can be spent.
func TestDBPurchaseReceiptEmailNamesTheCoinsAPackBought(t *testing.T) {
	t.Parallel()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	env := newPurchaseReceiptEnv(t, ctx)
	env.pg.SeedCoinSettings(t, env.tenantID, testutil.CoinSettingsSeed{Names: map[string]string{"en": "Points", "ja": "ポイント"}})
	pack := env.pg.SeedCoinPack(t, env.tenantID, testutil.CoinPackSeed{Coins: 1000, BonusCoins: 100, Price: 1000})
	purchase, err := env.queries.CreatePurchaseFromProviderCoinPackCheckout(ctx, dbmodels.CreatePurchaseFromProviderCoinPackCheckoutParams{
		ID:                 uuid.New(),
		TenantID:           env.tenantID,
		UserID:             env.readerID,
		CoinPackID:         pack.ID,
		PriceAtPurchase:    1000,
		Provider:           "stripe",
		ProviderCheckoutID: "cs_receipt_pack",
		Currency:           "JPY",
	})
	if err != nil {
		t.Fatalf("CreatePurchaseFromProviderCoinPackCheckout: %v", err)
	}
	if err := env.queries.CreateCoinPackPurchase(ctx, dbmodels.CreateCoinPackPurchaseParams{
		TenantID:   env.tenantID,
		PurchaseID: purchase.ID,
		Coins:      1000,
		BonusCoins: 100,
	}); err != nil {
		t.Fatalf("CreateCoinPackPurchase: %v", err)
	}
	expiresAt := time.Date(2030, time.July, 14, 12, 0, 0, 0, time.UTC)
	if _, err := env.pg.DB.ExecContext(ctx, `
		INSERT INTO coin_grants (id, tenant_id, user_id, source, purchase_id, coins, remaining_coins, expires_at)
		VALUES ($1, $2, $3, 'pack_purchase', $4, 1100, 1100, $5)
	`, uuid.Must(uuid.NewV7()), env.tenantID, env.readerID, purchase.ID, expiresAt); err != nil {
		t.Fatalf("grant the pack's coins: %v", err)
	}

	mailer := &recordingMailer{}
	renderer := &recordingRenderer{}
	if err := env.handler(mailer, renderer)(ctx, env.event(t, purchase.ID)); err != nil {
		t.Fatalf("purchase receipt handler: %v", err)
	}
	if len(mailer.sent) != 1 {
		t.Fatalf("sent %d mails, want 1", len(mailer.sent))
	}
	text := mailer.sent[0].email.Text
	for _, fragment := range []string{"Points: 1,100 (including 100 bonus)", "Price paid: ¥1,000 (JPY)", "Spendable until: Jul 14, 2030, 9:00 PM"} {
		if !strings.Contains(text, fragment) {
			t.Errorf("the mail does not carry %q:\n%s", fragment, text)
		}
	}
	if strings.Contains(text, "Series:") || strings.Contains(text, "Episode:") {
		t.Errorf("the mail of a pack names a series or an episode:\n%s", text)
	}
	data := renderer.requests[0].Data
	if data["coin_pack_coins"] != int64(1000) || data["coin_pack_bonus_coins"] != int64(100) || data["coin_name"] != "Points" || data["coins_expire_at"] != "2030-07-14T12:00:00Z" || data["series_title"] != "" {
		t.Errorf("data = %v, want the pack's coins, the en name, their expiry, and no series", data)
	}
}

// seriesBundlePurchase records a purchase of two more episodes of the series,
// sold in an order of their own rather than the one they were created in.
func (e purchaseReceiptEnv) seriesBundlePurchase(t *testing.T, ctx context.Context, checkoutID string) dbmodels.Purchase {
	t.Helper()

	third := e.pg.SeedEpisode(t, e.tenantID, e.seriesID, testutil.EpisodeSeed{
		PublicID: "OUTBOXPRE03", Title: "The Lamp Goes Out", OrderIndex: 3, Price: 300, Status: testutil.EpisodeStatusPublished,
	})
	second := e.pg.SeedEpisode(t, e.tenantID, e.seriesID, testutil.EpisodeSeed{
		PublicID: "OUTBOXPRE02", Title: "The Storm", OrderIndex: 2, Price: 300, Status: testutil.EpisodeStatusPublished,
	})
	e.pg.SeedEpisodeTranslation(t, e.tenantID, second.ID, "ja", "Arashi")
	bundleID, err := e.queries.CreateSeriesBundle(ctx, dbmodels.CreateSeriesBundleParams{
		ID:                 uuid.Must(uuid.NewV7()),
		TenantID:           e.tenantID,
		SeriesID:           e.seriesID,
		UserID:             e.readerID,
		IdempotencyKey:     checkoutID,
		Price:              600,
		ListPrices:         []int32{300, 300},
		Prices:             []int32{300, 300},
		ReadingPeriodHours: []int32{0, 0},
		EpisodeIds:         []uuid.UUID{second.ID, third.ID},
	})
	if err != nil {
		t.Fatalf("CreateSeriesBundle: %v", err)
	}
	purchase, err := e.queries.CreatePurchaseFromProviderSeriesBundleCheckout(ctx, dbmodels.CreatePurchaseFromProviderSeriesBundleCheckoutParams{
		ID:                 uuid.New(),
		TenantID:           e.tenantID,
		UserID:             e.readerID,
		SeriesBundleID:     bundleID,
		PriceAtPurchase:    600,
		Provider:           "stripe",
		ProviderCheckoutID: checkoutID,
		Currency:           "JPY",
	})
	if err != nil {
		t.Fatalf("CreatePurchaseFromProviderSeriesBundleCheckout: %v", err)
	}
	// What the reader paid for is named whether or not it is still published.
	if _, err := e.pg.DB.ExecContext(ctx, `UPDATE episode_listings SET status = 'draft', published_at = NULL WHERE episode_id = $1`, third.ID); err != nil {
		t.Fatalf("unpublish the third episode: %v", err)
	}
	return purchase
}

// assertNamesTheBundle checks that both parts of a mail name the episodes
// seriesBundlePurchase bought, in the series' order and the mail's language.
func assertNamesTheBundle(t *testing.T, text string, data map[string]any) {
	t.Helper()

	if want := "Remaining episodes: 2 episodes\nEpisode 2: The Storm\nEpisode 3: The Lamp Goes Out\n\n"; !strings.Contains(text, want) {
		t.Errorf("the mail does not carry %q:\n%s", want, text)
	}
	want := []any{
		map[string]any{"number": int64(2), "title": "The Storm"},
		map[string]any{"number": int64(3), "title": "The Lamp Goes Out"},
	}
	if !reflect.DeepEqual(data["series_bundle_episodes"], want) || data["series_bundle_episode_count"] != int64(2) {
		t.Errorf("episodes = %#v of %#v, want %#v of 2", data["series_bundle_episodes"], data["series_bundle_episode_count"], want)
	}
}

// A purchase of the rest of a series names every episode it covered, and not
// the one the reader had already.
func TestDBPurchaseReceiptEmailNamesTheEpisodesOfTheRestOfASeries(t *testing.T) {
	t.Parallel()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	env := newPurchaseReceiptEnv(t, ctx)
	purchase := env.seriesBundlePurchase(t, ctx, "cs_receipt_bundle")

	mailer := &recordingMailer{}
	renderer := &recordingRenderer{}
	if err := env.handler(mailer, renderer)(ctx, env.event(t, purchase.ID)); err != nil {
		t.Fatalf("purchase receipt handler: %v", err)
	}
	if len(mailer.sent) != 1 {
		t.Fatalf("sent %d mails, want 1", len(mailer.sent))
	}
	text := mailer.sent[0].email.Text
	assertNamesTheBundle(t, text, renderer.requests[0].Data)
	if strings.Contains(text, "The First Night") {
		t.Errorf("the mail names an episode the purchase did not cover:\n%s", text)
	}
}
