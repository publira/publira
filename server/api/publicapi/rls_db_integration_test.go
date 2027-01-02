package publicapi

import (
	"context"
	"database/sql"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// insufficientPrivilege is the SQLSTATE PostgreSQL raises when a row would break
// a row-level security policy.
const insufficientPrivilege = "42501"

// assertInsufficientPrivilege fails unless err is that refusal. A bare "some
// error came back" would be satisfied by a unique constraint the planted row
// happened to break, which says nothing about the policy under test.
func assertInsufficientPrivilege(t *testing.T, err error, what string) {
	t.Helper()

	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.Code != insufficientPrivilege {
		t.Fatalf("%s error = %v, want SQLSTATE %s", what, err, insufficientPrivilege)
	}
}

// These tests bypass the handlers and talk to PostgreSQL as publira_public
// directly. The RPC-level cases prove the handlers filter by tenant; these prove
// the database refuses to hand over another tenant's rows even when a query
// forgets to, which is the guarantee the public API leans on when a storefront
// request is answered on a shared connection pool.

func TestDBPublicRoleSeesOnlyTheScopedTenant(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	first, second := env.seedTwoTenants(t)

	mine := env.PG.SeedSeries(t, first.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Tenant A Series", Published: true})
	theirs := env.PG.SeedSeries(t, second.ID, testutil.SeriesSeed{PublicID: "SERIESB00001", Title: "Tenant B Series", Published: true})

	env.withTenantConn(t, first.ID, func(ctx context.Context, conn *sql.Conn) {
		var visible int
		if err := conn.QueryRowContext(ctx, "SELECT count(*) FROM series").Scan(&visible); err != nil {
			t.Fatalf("count series: %v", err)
		}
		if visible != 1 {
			t.Fatalf("visible series = %d, want only the one owned by tenant A", visible)
		}

		var title string
		err := conn.QueryRowContext(ctx, "SELECT title FROM series_translations WHERE series_id = $1", theirs.ID).Scan(&title)
		if !errors.Is(err, sql.ErrNoRows) {
			t.Fatalf("read tenant B series as tenant A: err = %v (title %q), want sql.ErrNoRows", err, title)
		}

		if err := conn.QueryRowContext(ctx, "SELECT title FROM series_translations WHERE series_id = $1", mine.ID).Scan(&title); err != nil {
			t.Fatalf("read own series: %v", err)
		}
		if title != "Tenant A Series" {
			t.Fatalf("own series title = %q, want Tenant A Series", title)
		}
	})
}

// tenantRelation is a relation of the public schema that holds tenants' rows:
// a table with a tenant_id column, or a view that has one or reads from a
// relation that does.
type tenantRelation struct {
	name string
	// kind is pg_class.relkind: r and p for a table, v for a view, m for a
	// materialized view.
	kind            string
	rowSecurity     bool
	hasPolicy       bool
	securityInvoker bool
	// publicReadable is whether publira_public may SELECT any column of it,
	// which is all a count(*) needs.
	publicReadable bool
}

// tenantRelations reads the tenant relations out of the catalog rather than a
// list, so a table or a view a later migration adds is covered the day it is
// created.
func tenantRelations(t *testing.T, ctx context.Context, db *sql.DB) []tenantRelation {
	t.Helper()

	rows, err := db.QueryContext(ctx, `
		WITH RECURSIVE tenant_relations(oid) AS (
			SELECT c.oid
			FROM pg_class c
			JOIN pg_namespace n ON n.oid = c.relnamespace
			JOIN pg_attribute a ON a.attrelid = c.oid
			WHERE n.nspname = 'public'
				AND c.relkind IN ('r', 'p', 'v', 'm')
				AND a.attname = 'tenant_id'
				AND NOT a.attisdropped
		UNION
			-- A view's query is stored as a rewrite rule, which depends on
			-- every relation the query reads.
			SELECT r.ev_class
			FROM pg_rewrite r
			JOIN pg_depend d ON d.classid = 'pg_rewrite'::regclass AND d.objid = r.oid AND d.refclassid = 'pg_class'::regclass
			JOIN tenant_relations tr ON tr.oid = d.refobjid
			WHERE r.ev_class <> d.refobjid
		)
		SELECT c.relname, c.relkind::text, c.relrowsecurity,
			EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid),
			EXISTS (SELECT 1 FROM unnest(c.reloptions) o WHERE lower(o) IN ('security_invoker=true', 'security_invoker=on')),
			has_any_column_privilege('publira_public', c.oid, 'SELECT')
		FROM tenant_relations tr
		JOIN pg_class c ON c.oid = tr.oid
		ORDER BY c.relname
	`)
	if err != nil {
		t.Fatalf("list the tenant relations: %v", err)
	}
	defer rows.Close() //nolint:errcheck

	var relations []tenantRelation
	for rows.Next() {
		var r tenantRelation
		if err := rows.Scan(&r.name, &r.kind, &r.rowSecurity, &r.hasPolicy, &r.securityInvoker, &r.publicReadable); err != nil {
			t.Fatalf("scan a tenant relation: %v", err)
		}
		relations = append(relations, r)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("read the tenant relations: %v", err)
	}
	if len(relations) == 0 {
		t.Fatal("found no tenant relations, so this test would assert nothing")
	}
	return relations
}

// tenantRelationsWithoutRowLevelSecurity are the relations with a tenant_id
// column that deliberately carry no policy.
var tenantRelationsWithoutRowLevelSecurity = map[string]bool{
	// The platform audit log names the tenant an operator acted on, so it spans
	// tenants by design. Its grant is what keeps it from the tenant roles, which
	// TestDBPlatformTablesAreOutOfReachOfTheTenantRoles holds.
	"platform_audit_logs": true,
}

// Every relation that holds tenants' rows refuses them to a connection that has
// not named its tenant: a table by enabling row-level security with a policy,
// a view by running as its caller, so that the policies of the tables beneath
// it apply. A view otherwise answers with its owner's rights, and its owner
// applies the migrations and bypasses row-level security. A materialized view
// can carry neither, so none may be built over tenants' rows.
func TestDBEveryTenantRelationIsIsolatedByRowLevelSecurity(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	found := map[string]bool{}
	for _, relation := range tenantRelations(t, ctx, pg.DB) {
		found[relation.name] = true
		if tenantRelationsWithoutRowLevelSecurity[relation.name] {
			continue
		}
		switch relation.kind {
		case "r", "p":
			if !relation.rowSecurity {
				t.Errorf("table %s holds tenants' rows without row-level security enabled", relation.name)
			} else if !relation.hasPolicy {
				t.Errorf("table %s enables row-level security with no policy", relation.name)
			}
		case "v":
			if !relation.securityInvoker {
				t.Errorf("view %s reads tenants' rows without security_invoker, so it answers with its owner's rights", relation.name)
			}
		default:
			t.Errorf("%s (relkind %s) holds tenants' rows and can carry no row-level security", relation.name, relation.kind)
		}
	}
	for name := range tenantRelationsWithoutRowLevelSecurity {
		if !found[name] {
			t.Errorf("%s is exempt from row-level security but is no tenant relation, so the exemption is stale", name)
		}
	}
}

// The fail-closed direction: a connection that never set app.current_tenant_id
// sees nothing, so a public code path that skips the tenant-scoping interceptor
// cannot leak one storefront's catalog into another's. It counts every tenant
// relation the role can read, as the catalog lists them, so a table a later
// migration grants it is counted without anyone adding it here. Each is seeded
// first — a count of zero over an empty table would hold whether or not the
// policy is there.
func TestDBPublicRoleSeesNothingWithoutTenantSetting(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	first, second := env.seedTwoTenants(t)

	series := env.PG.SeedSeries(t, first.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Tenant A Series", Published: true})
	env.PG.SeedSeries(t, second.ID, testutil.SeriesSeed{PublicID: "SERIESB00001", Title: "Tenant B Series", Published: true})
	// Published long enough ago for the free-after-publication rule seeded
	// below to cover it, so series_free_after_episodes has a row to withhold.
	episode := env.PG.SeedEpisode(t, first.ID, series.ID, testutil.EpisodeSeed{
		PublicID:    "EPISODEA0001",
		Title:       "Tenant A Episode",
		Status:      testutil.EpisodeStatusPublished,
		Price:       500,
		PublishedAt: time.Now().Add(-40 * 24 * time.Hour),
	})
	// A free episode as well as the priced one, so published_free_episodes has
	// a row of its own to withhold.
	freeEpisode := env.PG.SeedEpisode(t, first.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "EPISODEA0002",
		Title:    "Tenant A Free Episode",
		Status:   testutil.EpisodeStatusPublished,
	})
	seed := func(what, query string, args ...any) {
		t.Helper()
		if _, err := env.PG.DB.ExecContext(context.Background(), query, args...); err != nil {
			t.Fatalf("seed %s: %v", what, err)
		}
	}

	creator := env.PG.SeedCreator(t, first.ID, testutil.CreatorSeed{PublicID: "CREATORA0001", Name: "Aoi Sakura"})
	env.PG.SeedSeriesCreator(t, first.ID, series.ID, creator.ID, "")
	env.PG.SeedEpisodeCreator(t, first.ID, episode.ID, creator.ID, "")
	label := env.PG.SeedLabel(t, first.ID, testutil.LabelSeed{PublicID: "LABELA000001", Name: "Tenant A Label"})
	genre := env.PG.SeedGenre(t, first.ID, testutil.GenreSeed{PublicID: "GENREA000001", Name: "Fantasy"})
	env.PG.SeedSeriesGenre(t, first.ID, series.ID, genre.ID)
	tag := env.PG.SeedTag(t, first.ID, testutil.TagSeed{Name: "Swordplay"})
	env.PG.SeedSeriesTag(t, first.ID, series.ID, tag.ID)
	env.PG.SeedEpisodeFreeWindow(t, first.ID, episode.ID, time.Now().Add(-time.Hour), time.Now().Add(time.Hour))
	env.PG.SeedEpisodeCampaignPrice(t, first.ID, episode.ID, 300, time.Now().Add(-time.Hour), time.Now().Add(time.Hour))

	seriesImageID := uuid.Must(uuid.NewV7())
	seed("series image", "INSERT INTO series_images (id, tenant_id, series_id) VALUES ($1, $2, $3)", seriesImageID, first.ID, series.ID)
	seed("series image variant", `INSERT INTO series_image_variants
		(id, tenant_id, series_image_id, label, variant_type, storage_provider, object_key, content_type, file_size_bytes, width, height)
		VALUES ($1, $2, $3, 'portrait-320', 'portrait', 's3', 'tenants/series.webp', 'image/webp', 1, 320, 480)`,
		uuid.Must(uuid.NewV7()), first.ID, seriesImageID)
	creatorImageID := uuid.Must(uuid.NewV7())
	seed("creator image", "INSERT INTO creator_images (id, tenant_id, creator_id) VALUES ($1, $2, $3)", creatorImageID, first.ID, creator.ID)
	seed("creator image variant", `INSERT INTO creator_image_variants
		(id, tenant_id, creator_image_id, label, storage_provider, object_key, content_type, file_size_bytes, width, height)
		VALUES ($1, $2, $3, 'avatar-160', 's3', 'tenants/creator.webp', 'image/webp', 1, 160, 160)`,
		uuid.Must(uuid.NewV7()), first.ID, creatorImageID)
	labelImageID := uuid.Must(uuid.NewV7())
	seed("label image", "INSERT INTO label_images (id, tenant_id, label_id) VALUES ($1, $2, $3)", labelImageID, first.ID, label.ID)
	seed("label image variant", `INSERT INTO label_image_variants
		(id, tenant_id, label_image_id, label, variant_type, storage_provider, object_key, content_type, file_size_bytes, width, height)
		VALUES ($1, $2, $3, 'portrait-320', 'portrait', 's3', 'tenants/label.webp', 'image/webp', 1, 320, 480)`,
		uuid.Must(uuid.NewV7()), first.ID, labelImageID)
	genreImageID := uuid.Must(uuid.NewV7())
	seed("genre image", "INSERT INTO genre_images (id, tenant_id, genre_id) VALUES ($1, $2, $3)", genreImageID, first.ID, genre.ID)
	seed("genre image variant", `INSERT INTO genre_image_variants
		(id, tenant_id, genre_image_id, label, variant_type, storage_provider, object_key, content_type, file_size_bytes, width, height)
		VALUES ($1, $2, $3, 'portrait-320', 'portrait', 's3', 'tenants/genre.webp', 'image/webp', 1, 320, 480)`,
		uuid.Must(uuid.NewV7()), first.ID, genreImageID)
	episodeEyeCatchImageID := uuid.Must(uuid.NewV7())
	seed("episode eye-catch image", "INSERT INTO episode_eye_catch_images (id, tenant_id, episode_id) VALUES ($1, $2, $3)", episodeEyeCatchImageID, first.ID, episode.ID)
	seed("episode eye-catch image variant", `INSERT INTO episode_eye_catch_image_variants
		(id, tenant_id, episode_eye_catch_image_id, label, variant_type, storage_provider, object_key, content_type, file_size_bytes, width, height)
		VALUES ($1, $2, $3, 'portrait-320', 'portrait', 's3', 'tenants/episode-eye-catch.webp', 'image/webp', 1, 320, 480)`,
		uuid.Must(uuid.NewV7()), first.ID, episodeEyeCatchImageID)
	env.PG.SeedCampaignBanner(t, first.ID, testutil.CampaignBannerSeed{Published: true})
	tenantImageID := uuid.Must(uuid.NewV7())
	seed("tenant image", "INSERT INTO tenant_images (id, tenant_id) VALUES ($1, $2)", tenantImageID, first.ID)
	seed("tenant image variant", `INSERT INTO tenant_image_variants
		(id, tenant_id, tenant_image_id, label, variant_type, storage_provider, object_key, content_type, file_size_bytes, width, height)
		VALUES ($1, $2, $3, 'logo-1x', 'logo', 's3', 'tenants/logo.webp', 'image/webp', 1, 320, 320)`,
		uuid.Must(uuid.NewV7()), first.ID, tenantImageID)
	seed("tenant config", "INSERT INTO tenant_config (tenant_id) VALUES ($1)", first.ID)
	seed("tenant site copy", "INSERT INTO tenant_config_translations (id, tenant_id, locale, site_tagline) VALUES ($1, $2, 'ja', 'Read on')", uuid.Must(uuid.NewV7()), first.ID)
	seed("tenant theme", "INSERT INTO tenant_themes (tenant_id) VALUES ($1)", first.ID)
	seed("tenant dark theme", `INSERT INTO tenant_theme_dark (tenant_id,
		background_color, foreground_color, surface_color, surface_foreground_color,
		card_color, card_foreground_color, popover_color, popover_foreground_color,
		primary_color, primary_foreground_color, secondary_color, secondary_foreground_color,
		accent_color, accent_foreground_color, muted_color, muted_foreground_color,
		border_color, input_color, ring_color,
		success_color, success_foreground_color, warning_color, warning_foreground_color,
		destructive_color, destructive_foreground_color, info_color, info_foreground_color)
		VALUES ($1, '#000000', '#ffffff', '#000000', '#ffffff', '#000000', '#ffffff', '#000000', '#ffffff',
			'#000000', '#ffffff', '#000000', '#ffffff', '#000000', '#ffffff', '#000000', '#ffffff',
			'#000000', '#000000', '#ffffff',
			'#000000', '#ffffff', '#000000', '#ffffff', '#000000', '#ffffff', '#000000', '#ffffff')`, first.ID)
	seed("tenant brand mark", "INSERT INTO tenant_brand_marks (tenant_id, kind, image_id, terms_url, terms_accepted_at) VALUES ($1, 'x_share', $2, 'https://example.com/guidelines', NOW())", first.ID, tenantImageID)
	seed("community limit overrides", "INSERT INTO tenant_community_limit_overrides (tenant_id) VALUES ($1)", first.ID)
	seed("ranking snapshot", `INSERT INTO content_ranking_snapshots (id, tenant_id, ranking_key, period_start, period_end, entity_type, surface, items)
		VALUES ($1, $2, 'daily', CURRENT_DATE, CURRENT_DATE, 'series', 'web', '[]')`, uuid.Must(uuid.NewV7()), first.ID)

	member := env.PG.SeedEndUser(t, first.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	// A reader holds no tenant role, so the role row comes from a staff account.
	env.PG.SeedTenantAdmin(t, first.ID, "ADMINA000001", "admin@tenant-a.example.com", "Admin")
	env.PG.SeedPurchase(t, first.ID, member.ID, episode.ID, episode.Price)
	// The episode above is also inside a free window, so this one is what only
	// a grant opens.
	purchasedEpisode := env.PG.SeedEpisode(t, first.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "EPISODEA0003",
		Title:    "Tenant A Purchased Episode",
		Status:   testutil.EpisodeStatusPublished,
		Price:    300,
	})
	env.PG.SeedPurchase(t, first.ID, member.ID, purchasedEpisode.ID, purchasedEpisode.Price)
	env.PG.SeedCreatorAccount(t, first.ID, creator.ID, member.ID)
	userImageID := uuid.Must(uuid.NewV7())
	seed("user image", "INSERT INTO user_images (id, tenant_id, user_id) VALUES ($1, $2, $3)", userImageID, first.ID, member.ID)
	seed("user image variant", `INSERT INTO user_image_variants
		(id, tenant_id, user_image_id, label, storage_provider, object_key, content_type, file_size_bytes, width, height)
		VALUES ($1, $2, $3, 'original', 's3', 'tenants/user.png', 'image/png', 1, 512, 512)`,
		uuid.Must(uuid.NewV7()), first.ID, userImageID)
	readerIconPresetID := uuid.Must(uuid.NewV7())
	seed("reader icon preset", "INSERT INTO reader_icon_presets (id, tenant_id) VALUES ($1, $2)", readerIconPresetID, first.ID)
	seed("reader icon preset variant", `INSERT INTO reader_icon_preset_variants
		(id, tenant_id, reader_icon_preset_id, label, storage_provider, object_key, content_type, file_size_bytes, width, height)
		VALUES ($1, $2, $3, 'original', 's3', 'tenants/preset.png', 'image/png', 1, 512, 512)`,
		uuid.Must(uuid.NewV7()), first.ID, readerIconPresetID)
	seed("reader features", "INSERT INTO user_recommend_features (tenant_id, user_id) VALUES ($1, $2)", first.ID, member.ID)
	seed("series features", "INSERT INTO item_recommend_features (tenant_id, entity_type, entity_id) VALUES ($1, 'series', $2)", first.ID, series.ID)
	seed("store purchase intent", "INSERT INTO store_purchase_intents (id, tenant_id, user_id, episode_id, price, product_id, currency) VALUES ($1, $2, $3, $4, $5, $6, 'JPY')", uuid.Must(uuid.NewV7()), first.ID, member.ID, episode.ID, 500, "episode_500")
	seed("held store refund", "INSERT INTO unapplied_store_refunds (tenant_id, store, store_transaction_id) VALUES ($1, 'app_store', $2)", first.ID, "2000000000000001")
	seed("held refund", "INSERT INTO unapplied_refunds (tenant_id, provider, provider_payment_id, refunded_amount, currency) VALUES ($1, 'stripe', $2, $3, 'JPY')", first.ID, "pi_rls_held", 500)
	seed("held dispute", "INSERT INTO unapplied_disputes (tenant_id, provider, provider_payment_id) VALUES ($1, 'stripe', $2)", first.ID, "pi_rls_disputed")
	seed("expired checkout", "INSERT INTO expired_checkouts (tenant_id, user_id, episode_id, provider, provider_checkout_id) VALUES ($1, $2, $3, 'stripe', $4)", first.ID, member.ID, episode.ID, "cs_rls_expired")
	seed("stored checkout", "INSERT INTO payment_checkouts (tenant_id, provider, checkout_id, purchase) VALUES ($1, 'paypay', $2, '{}')", first.ID, "checkout_rls_stored")
	volume := env.PG.SeedVolume(t, first.ID, series.ID, testutil.VolumeSeed{PublicID: "VOLUMEA00001", Published: true, EpisodeIDs: []uuid.UUID{freeEpisode.ID}})
	volumeCoverImageID := uuid.Must(uuid.NewV7())
	seed("volume cover image", "INSERT INTO volume_cover_images (id, tenant_id, volume_id) VALUES ($1, $2, $3)", volumeCoverImageID, first.ID, volume.ID)
	seed("volume cover image variant", `INSERT INTO volume_cover_image_variants
		(id, tenant_id, volume_cover_image_id, label, variant_type, storage_provider, object_key, content_type, file_size_bytes, width, height)
		VALUES ($1, $2, $3, 'portrait-320', 'portrait', 's3', 'tenants/volume-cover.webp', 'image/webp', 1, 320, 480)`,
		uuid.Must(uuid.NewV7()), first.ID, volumeCoverImageID)
	seed("expired volume checkout", "INSERT INTO expired_volume_checkouts (tenant_id, user_id, volume_id, provider, provider_checkout_id) VALUES ($1, $2, $3, 'stripe', $4)", first.ID, member.ID, volume.ID, "cs_rls_volume_expired")
	volumePurchaseID := uuid.Must(uuid.NewV7())
	// Partly refunded after the royalty statement below counted it, so the
	// refunds the statements have yet to carry have a row of it.
	seed("volume purchase", "INSERT INTO purchases (id, tenant_id, user_id, volume_id, price_at_purchase, refunded_amount, currency) VALUES ($1, $2, $3, $4, 900, 100, 'JPY')", volumePurchaseID, first.ID, member.ID, volume.ID)
	seed("volume purchase episode", `INSERT INTO volume_purchase_episodes (tenant_id, purchase_id, episode_id, "position", list_price, price) VALUES ($1, $2, $3, 0, 0, 900)`, first.ID, volumePurchaseID, freeEpisode.ID)
	promotionCodeID := uuid.Must(uuid.NewV7())
	seed("promotion code", "INSERT INTO promotion_codes (id, tenant_id, code, discount_kind, discount_value, target_kind) VALUES ($1, $2, 'RLSCODE', 'percent', 10, 'catalog')", promotionCodeID, first.ID)
	seed("promotion code redemption", "INSERT INTO promotion_code_redemptions (id, tenant_id, promotion_code_id, user_id, purchase_id) VALUES ($1, $2, $3, $4, $5)", uuid.Must(uuid.NewV7()), first.ID, promotionCodeID, member.ID, volumePurchaseID)
	seed("promotion code hold", "INSERT INTO promotion_code_holds (tenant_id, user_id, promotion_code_id, episode_id, kind, expires_at, attempt_id) VALUES ($1, $2, $3, $4, 'purchase', now() + interval '1 day', $5)", first.ID, member.ID, promotionCodeID, episode.ID, uuid.Must(uuid.NewV7()))
	seed("promotion code checkout hold", "INSERT INTO promotion_code_checkout_holds (tenant_id, checkout_id, user_id, promotion_code_id, episode_id, kind, closed) VALUES ($1, 'cs_pending', $2, $3, $4, 'purchase', false)", first.ID, member.ID, promotionCodeID, episode.ID)
	webhookEndpointID := uuid.Must(uuid.NewV7())
	seed("webhook endpoint", "INSERT INTO tenant_webhook_endpoints (id, tenant_id, url, secret_encrypted, secret_hint, event_types) VALUES ($1, $2, 'https://hooks.example.com/publira', 'sealed', 'whsec_••••abcd', ARRAY['purchase.completed'])", webhookEndpointID, first.ID)
	seed("webhook delivery", "INSERT INTO webhook_deliveries (id, tenant_id, endpoint_id, event_type, event_id, payload) VALUES ($1, $2, $3, 'purchase.completed', 'evt_rls', '{}')", uuid.Must(uuid.NewV7()), first.ID, webhookEndpointID)
	seriesBundleID := uuid.Must(uuid.NewV7())
	seed("series bundle", "INSERT INTO series_bundles (id, tenant_id, series_id, user_id, idempotency_key, price) VALUES ($1, $2, $3, $4, 'series-remainder-checkout:rls', 500)", seriesBundleID, first.ID, series.ID, member.ID)
	seed("series bundle episode", `INSERT INTO series_bundle_episodes (tenant_id, series_bundle_id, episode_id, "position", list_price, price) VALUES ($1, $2, $3, 0, 500, 500)`, first.ID, seriesBundleID, episode.ID)
	// A plan over the series, so the episode the reader reads below is one the
	// plan pays a share of its payment to.
	plan := env.PG.SeedSubscriptionPlan(t, first.ID, testutil.SubscriptionPlanSeed{Scope: "series", SeriesIDs: []uuid.UUID{series.ID}, Published: true})
	subscriptionID := env.PG.SeedSubscription(t, first.ID, member.ID, plan.ID, testutil.SubscriptionSeed{})
	seed("subscription checkout", "INSERT INTO subscription_checkouts (tenant_id, user_id, plan_id, stripe_checkout_session_id) VALUES ($1, $2, $3, 'cs_rls_open')", first.ID, member.ID, plan.ID)
	seed("store subscription intent", "INSERT INTO store_subscription_intents (id, tenant_id, user_id, plan_id, product_id) VALUES ($1, $2, $3, $4, 'plan_monthly')", uuid.Must(uuid.NewV7()), first.ID, member.ID, plan.ID)
	seed("coin settings", "INSERT INTO tenant_coin_config (tenant_id, selling) VALUES ($1, true)", first.ID)
	seed("coin name", "INSERT INTO tenant_coin_name_translations (id, tenant_id, locale, name) VALUES ($1, $2, 'en', 'Points')", uuid.Must(uuid.NewV7()), first.ID)
	coinPackID := uuid.Must(uuid.NewV7())
	seed("coin pack", "INSERT INTO tenant_coin_packs (id, tenant_id, public_id, coins, price, on_sale) VALUES ($1, $2, 'COINPACKA001', 100, 100, true)", coinPackID, first.ID)
	coinGrantID := uuid.Must(uuid.NewV7())
	coinTransactionID := uuid.Must(uuid.NewV7())
	seed("coin grant", "INSERT INTO coin_grants (id, tenant_id, user_id, source, coins, remaining_coins, expires_at) VALUES ($1, $2, $3, 'staff', 100, 100, NOW() + interval '30 days')", coinGrantID, first.ID, member.ID)
	seed("coin transaction", "INSERT INTO coin_transactions (id, tenant_id, user_id, kind, coins, grant_id) VALUES ($1, $2, $3, 'grant', 100, $4)", coinTransactionID, first.ID, member.ID, coinGrantID)
	seed("coin spend allocation", "INSERT INTO coin_spend_allocations (tenant_id, transaction_id, grant_id, coins, amount) VALUES ($1, $2, $3, 10, 0)", first.ID, coinTransactionID, coinGrantID)
	seed("access ticket", "INSERT INTO access_tickets (id, tenant_id, public_id, episode_id, user_id) VALUES ($1, $2, $3, $4, $5)", uuid.Must(uuid.NewV7()), first.ID, "TICKETA00001", episode.ID, member.ID)
	seed("wait-free rule", "INSERT INTO series_wait_free_settings (tenant_id, series_id, enabled) VALUES ($1, $2, true)", first.ID, series.ID)
	seed("wait-free ticket state", "INSERT INTO wait_free_ticket_states (tenant_id, user_id, series_id, next_available_at) VALUES ($1, $2, $3, NOW())", first.ID, member.ID, series.ID)
	seed("content event", "INSERT INTO content_events (id, tenant_id, event_type, user_id, series_id, debounce_bucket) VALUES ($1, $2, 'series_view', $3, $4, 0)", uuid.Must(uuid.NewV7()), first.ID, member.ID, series.ID)
	seed("episode read", "INSERT INTO episode_reads (id, tenant_id, user_id, episode_id) VALUES ($1, $2, $3, $4)", uuid.Must(uuid.NewV7()), first.ID, member.ID, episode.ID)
	seed("removed episode read", "INSERT INTO removed_episode_reads (id, tenant_id, user_id, episode_id, read_at) VALUES (uuidv7(), $1, $2, $3, now())", first.ID, member.ID, purchasedEpisode.ID)
	seed("reading position", "INSERT INTO episode_reading_positions (tenant_id, user_id, episode_id, page_index, page_count) VALUES ($1, $2, $3, 1, 10)", first.ID, member.ID, episode.ID)
	seed("viewer preferences", "INSERT INTO user_viewer_preferences (tenant_id, user_id, wide_viewer_enabled) VALUES ($1, $2, true)", first.ID, member.ID)
	// The rating carries its own count rows: the triggers on episode_ratings
	// write the episode's tally and the series' one, so three tables are seeded
	// by this single insert.
	seed("episode rating", "INSERT INTO episode_ratings (tenant_id, user_id, episode_id, score) VALUES ($1, $2, $3, 5)", first.ID, member.ID, episode.ID)
	seed("content daily stats", "INSERT INTO content_daily_stats (id, tenant_id, stat_date, entity_type, entity_id, complete_count, rating_count, rating_sum) VALUES ($1, $2, CURRENT_DATE, 'series', $3, 1, 1, 5)", uuid.Must(uuid.NewV7()), first.ID, series.ID)
	seed("tenant rating totals", "INSERT INTO tenant_rating_totals (tenant_id, points, completed_reads) VALUES ($1, 5, 1)", first.ID)
	seed("email verification token", "INSERT INTO user_email_verification_tokens (id, tenant_id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, 'verify-hash', NOW() + INTERVAL '1 hour')", uuid.Must(uuid.NewV7()), first.ID, member.ID)
	seed("password reset token", "INSERT INTO user_password_reset_tokens (id, tenant_id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, 'reset-hash', NOW() + INTERVAL '1 hour')", uuid.Must(uuid.NewV7()), first.ID, member.ID)
	seed("email change token", `INSERT INTO user_email_change_tokens (id, tenant_id, user_id, current_email, new_email, current_email_token_hash, new_email_token_hash, expires_at)
		VALUES ($1, $2, $3, 'member@tenant-a.example.com', 'moved@tenant-a.example.com', 'current-hash', 'new-hash', NOW() + INTERVAL '1 hour')`,
		uuid.Must(uuid.NewV7()), first.ID, member.ID)
	seed("push device", "INSERT INTO user_push_devices (tenant_id, user_id, token, platform) VALUES ($1, $2, 'fcm-token-a', 'android')", first.ID, member.ID)
	seed("series follow", "INSERT INTO series_follows (tenant_id, user_id, series_id) VALUES ($1, $2, $3)", first.ID, member.ID, series.ID)
	seed("episode follow", "INSERT INTO episode_follows (tenant_id, user_id, episode_id) VALUES ($1, $2, $3)", first.ID, member.ID, episode.ID)
	// The follow carries its tally: the trigger on creator_follows writes
	// creator_follower_counts.
	seed("creator follow", "INSERT INTO creator_follows (tenant_id, user_id, creator_id) VALUES ($1, $2, $3)", first.ID, member.ID, creator.ID)
	statementID := uuid.Must(uuid.NewV7())
	// Closed before its month ended, so a payment recorded in that month after
	// the close is late and one recorded before it is left unshared.
	seed("royalty statement", `INSERT INTO royalty_statements (id, tenant_id, period, time_zone, total_gross, total_refunded, total_adjustment, total_payout, starts_at, ends_at, currency, closed_at)
		VALUES ($1, $2, '2026-01-01', 'UTC', 500, 0, 0, 50, '2026-01-01T00:00:00Z', '2026-02-01T00:00:00Z', 'JPY', '2026-01-20T00:00:00Z')`, statementID, first.ID)
	seed("royalty statement line", `INSERT INTO royalty_statement_lines (tenant_id, statement_id, line_number, creator_id, creator_name, series_title, episode_title, sale_count, gross_amount, refunded_amount, share_bps, payout_amount)
		VALUES ($1, $2, 1, $3, 'Creator', 'Series', 'Episode', 1, 500, 0, 1000, 50)`, first.ID, statementID, creator.ID)
	commentID := uuid.Must(uuid.NewV7())
	seed("comment", "INSERT INTO episode_comments (id, tenant_id, public_id, episode_id, user_id, body, status, published_at) VALUES ($1, $2, 'COMMENTA0001', $3, $4, 'A comment about this episode.', 'published', NOW())", commentID, first.ID, episode.ID, member.ID)
	seed("comment report", "INSERT INTO episode_comment_reports (id, tenant_id, comment_id, reporter_user_id, reason) VALUES ($1, $2, $3, $4, 'spam')", uuid.Must(uuid.NewV7()), first.ID, commentID, member.ID)
	privacy := env.PG.SeedPage(t, first.ID, testutil.PageSeed{Slug: "privacy", Title: "Privacy Policy", Published: true})
	seed("page consent", "INSERT INTO user_page_consents (tenant_id, user_id, page_version_id) VALUES ($1, $2, $3)", first.ID, member.ID, privacy.VersionID)
	seed("apple sign-in", "INSERT INTO tenant_apple_sign_in_config (tenant_id, services_id) VALUES ($1, 'com.example.tenant-a.web')", first.ID)
	seed("google sign-in", "INSERT INTO tenant_google_sign_in_config (tenant_id, web_client_id) VALUES ($1, '123-abc.apps.googleusercontent.com')", first.ID)
	seed("console sign-in", "INSERT INTO tenant_console_sign_in_config (tenant_id, google_client_id) VALUES ($1, '123-console.apps.googleusercontent.com')", first.ID)
	seed("microsoft sign-in", "INSERT INTO tenant_microsoft_sign_in_config (tenant_id, client_id) VALUES ($1, '11111111-2222-3333-4444-555555555555')", first.ID)
	seed("email rejection settings", "INSERT INTO tenant_email_rejection_settings (tenant_id, reject_disposable_domains) VALUES ($1, true)", first.ID)
	seed("email rejection entry", "INSERT INTO tenant_email_rejection_entries (tenant_id, entry) VALUES ($1, 'blocked.example')", first.ID)
	seed("analytics settings", "INSERT INTO tenant_analytics_settings (tenant_id, gtm_container_id) VALUES ($1, 'GTM-TENANTA')", first.ID)
	seed("site verification", "INSERT INTO tenant_site_verification (tenant_id, google_site_verification) VALUES ($1, 'TenantACode')", first.ID)
	seed("crawler settings", "INSERT INTO tenant_crawler_settings (tenant_id, excluded_user_agents, excluded_paths) VALUES ($1, '{GPTBot}', '{/drafts}')", first.ID)
	seed("sign-up settings", "INSERT INTO tenant_sign_up_settings (tenant_id, sign_up_open, closed_message) VALUES ($1, false, 'Closed')", first.ID)
	seed("episode image settings", "INSERT INTO tenant_episode_image_settings (tenant_id, pages_shuffled) VALUES ($1, true)", first.ID)
	seed("linked identity", "INSERT INTO user_identities (id, tenant_id, user_id, provider, subject, email_at_link, refresh_token_encrypted, refresh_token_client_id) VALUES ($1, $2, $3, 'apple', 'apple-subject', 'member@tenant-a.example.com', 'enc:probe', 'com.example.tenant-a.web')", uuid.Must(uuid.NewV7()), first.ID, member.ID)
	seed("sign-in nonce", "INSERT INTO sign_in_nonces (tenant_id, nonce_hash, expires_at) VALUES ($1, 'nonce-hash', NOW() + INTERVAL '1 hour')", first.ID)
	seed("signed-out session", "INSERT INTO user_signed_out_sessions (jti, tenant_id, user_id, expires_at) VALUES ($1, $2, $3, NOW() + INTERVAL '1 hour')", uuid.Must(uuid.NewV7()), first.ID, member.ID)
	env.PG.SeedEpisodeImage(t, first.ID, episode.ID, 1)
	env.PG.SeedEpisodeText(t, first.ID, freeEpisode.ID, "Tenant A text")
	announcementID := insertAnnouncement(t, env, first.ID, "/series/SERIESA00001", "Tenant A Announcement")
	seed("announcement read", "INSERT INTO announcement_reads (announcement_id, tenant_id, user_id) VALUES ($1, $2, $3)", announcementID, first.ID, member.ID)
	seed("notification settings", "INSERT INTO user_notification_settings (tenant_id, user_id, email_notifications_enabled) VALUES ($1, $2, false)", first.ID, member.ID)
	bellID := insertTenantNotification(t, env, first.ID, member.ID, "episode_published", "episode:EPISODEA0001", `{"episode_id":"EPISODEA0001"}`)
	seed("notification read", "INSERT INTO notification_reads (notification_id, user_id, tenant_id) VALUES ($1, $2, $3)", bellID, member.ID, first.ID)
	contactMessageID := uuid.Must(uuid.NewV7())
	seed("contact message", "INSERT INTO contact_messages (id, tenant_id, public_id, reply_to_email, body) VALUES ($1, $2, $3, $4, $5)", contactMessageID, first.ID, "CONTACTRLS01", "reader@example.test", "A question for Tenant A.")
	seed("contact message entry", "INSERT INTO contact_message_entries (id, tenant_id, contact_message_id, direction, body, from_email) VALUES ($1, $2, $3, 'reader', $4, $5)", uuid.Must(uuid.NewV7()), first.ID, contactMessageID, "A follow-up for Tenant A.", "reader@example.test")
	seed("inbound email settings", "INSERT INTO tenant_inbound_email_config (tenant_id, provider, enabled, domain, credentials_encrypted) VALUES ($1, 'sendgrid', true, 'reply.tenant-a.example.com', '{\"webhook_token\":\"enc:probe\"}')", first.ID)
	seed("mail event settings", "INSERT INTO tenant_mail_event_config (tenant_id, provider, enabled, credentials_encrypted) VALUES ($1, 'mailgun', true, '{\"webhook_signing_key\":\"enc:probe\"}')", first.ID)
	seed("notification email delivery", "INSERT INTO notification_email_deliveries (id, tenant_id, user_id, message_id, relay, email) VALUES ($1, $2, $3, 'rls-probe@tenant-a.example.com', 'tenant', 'member@tenant-a.example.com')", uuid.Must(uuid.NewV7()), first.ID, member.ID)
	seed("outbox event", "INSERT INTO outbox_events (id, tenant_id, event_type, payload, idempotency_key) VALUES ($1, $2, 'rls_probe', $3, 'rls:probe')", uuid.Must(uuid.NewV7()), first.ID, `{"tenant_id":"`+first.ID.String()+`"}`)
	// What the tenant console and the worker keep beside the storefront's data:
	// the audit log, the staff's invitations and API keys, the integrations and
	// their sealed credentials, the payment reconciliations, and the review of
	// an episode before it is published.
	seed("audit log entry", "INSERT INTO audit_logs (id, tenant_id, actor_role, action, outcome) VALUES ($1, $2, 'system', 'rls.probe', 'success')", uuid.Must(uuid.NewV7()), first.ID)
	seed("staff invitation", "INSERT INTO tenant_admin_invitations (id, tenant_id, email, token_hash, expires_at) VALUES ($1, $2, 'invitee@tenant-a.example.com', 'invitation-hash', NOW() + INTERVAL '1 hour')", uuid.Must(uuid.NewV7()), first.ID)
	seed("API key", "INSERT INTO tenant_api_keys (id, tenant_id, name, prefix, key_hash, scopes) VALUES ($1, $2, 'Tenant A key', 'abcdefghijkl', $3, ARRAY['catalog:read'])", uuid.Must(uuid.NewV7()), first.ID, make([]byte, 32))
	seed("App Store settings", "INSERT INTO tenant_app_store_config (tenant_id) VALUES ($1)", first.ID)
	seed("Google Play settings", "INSERT INTO tenant_google_play_config (tenant_id) VALUES ($1)", first.ID)
	seed("payment settings", "INSERT INTO tenant_payment_config (tenant_id, currency) VALUES ($1, 'JPY')", first.ID)
	seed("payment provider", "INSERT INTO tenant_payment_providers (tenant_id, provider) VALUES ($1, 'stripe')", first.ID)
	seed("retention settings", "INSERT INTO tenant_retention_settings (tenant_id) VALUES ($1)", first.ID)
	seed("royalty settings", "INSERT INTO tenant_royalty_config (tenant_id) VALUES ($1)", first.ID)
	seed("SMTP settings", "INSERT INTO tenant_smtp_config (tenant_id) VALUES ($1)", first.ID)
	seed("tax rate", "INSERT INTO tenant_tax_rates (tenant_id, applies_from) VALUES ($1, NOW())", first.ID)
	reconciliationID := uuid.Must(uuid.NewV7())
	seed("payment reconciliation", `INSERT INTO payment_reconciliations (id, tenant_id, provider, start_date, end_date, time_zone, starts_at, ends_at)
		VALUES ($1, $2, 'stripe', '2026-01-01', '2026-01-31', 'UTC', '2026-01-01T00:00:00Z', '2026-02-01T00:00:00Z')`, reconciliationID, first.ID)
	seed("payment reconciliation finding", "INSERT INTO payment_reconciliation_findings (id, tenant_id, reconciliation_id, kind, provider_payment_id, is_test, occurred_at) VALUES ($1, $2, $3, 'record_unmatched', 'pi_rls_unmatched', false, NOW())", uuid.Must(uuid.NewV7()), first.ID, reconciliationID)
	seed("episode review", "INSERT INTO episode_reviews (id, tenant_id, episode_id) VALUES ($1, $2, $3)", uuid.Must(uuid.NewV7()), first.ID, episode.ID)
	// What a reader's account carries for signing in: a second factor, its
	// recovery codes and lockout, a passkey and the ceremony that registers
	// one, and the export of their data.
	seed("TOTP secret", "INSERT INTO user_mfa_totp (user_id, tenant_id, secret_encrypted) VALUES ($1, $2, 'enc:probe')", member.ID, first.ID)
	seed("recovery code", "INSERT INTO user_mfa_recovery_codes (id, tenant_id, user_id, code_hash) VALUES ($1, $2, $3, 'recovery-hash')", uuid.Must(uuid.NewV7()), first.ID, member.ID)
	seed("MFA lockout", "INSERT INTO user_mfa_lockouts (user_id, tenant_id) VALUES ($1, $2)", member.ID, first.ID)
	seed("spent MFA challenge", "INSERT INTO user_mfa_used_challenges (jti, tenant_id, user_id, expires_at) VALUES ($1, $2, $3, NOW() + INTERVAL '1 hour')", uuid.Must(uuid.NewV7()), first.ID, member.ID)
	seed("passkey", `INSERT INTO user_webauthn_credentials (id, public_id, tenant_id, user_id, relying_party, rp_id, credential_id, public_key, aaguid, backup_eligible, backed_up)
		VALUES ($1, 'PASSKEYA0001', $2, $3, 'site', 'tenant-a.example.com', '\x01', '\x00', '00000000-0000-0000-0000-000000000000', false, false)`, uuid.Must(uuid.NewV7()), first.ID, member.ID)
	seed("passkey ceremony", "INSERT INTO user_webauthn_ceremonies (challenge, tenant_id, user_id, ceremony, relying_party, rp_id, expires_at) VALUES ('rls-challenge', $1, $2, 'registration', 'site', 'tenant-a.example.com', NOW() + INTERVAL '1 hour')", first.ID, member.ID)
	seed("data export", "INSERT INTO user_data_exports (id, tenant_id, user_id) VALUES ($1, $2, $3)", uuid.Must(uuid.NewV7()), first.ID, member.ID)
	// A purchase of coins, and a checkout of a pack that expired.
	coinPurchaseID := uuid.Must(uuid.NewV7())
	seed("coin pack purchase", "INSERT INTO purchases (id, tenant_id, user_id, coin_pack_id, price_at_purchase, currency) VALUES ($1, $2, $3, $4, 100, 'JPY')", coinPurchaseID, first.ID, member.ID, coinPackID)
	seed("coins of a pack purchase", "INSERT INTO coin_pack_purchases (tenant_id, purchase_id, coins, bonus_coins) VALUES ($1, $2, 100, 0)", first.ID, coinPurchaseID)
	seed("expired coin pack checkout", "INSERT INTO expired_coin_pack_checkouts (tenant_id, user_id, coin_pack_id, provider, provider_checkout_id) VALUES ($1, $2, $3, 'stripe', 'cs_rls_coin_expired')", first.ID, member.ID, coinPackID)
	// A subscription's payment, and what a royalty statement took into account
	// of it and of a purchase.
	subscriptionPaymentID := uuid.Must(uuid.NewV7())
	// The current period's payment, which the episode read above completes, and
	// which is partly refunded after the statement counted it.
	seed("subscription payment", `INSERT INTO subscription_payments (id, tenant_id, subscription_id, plan_id, stripe_invoice_id, stripe_payment_intent_id, amount, refunded_amount, currency, period_start, period_end, paid_at)
		VALUES ($1, $2, $3, $4, 'in_rls', 'pi_rls_subscription', 980, 100, 'JPY', NOW() - INTERVAL '1 day', NOW() + INTERVAL '29 days', NOW() - INTERVAL '1 day')`,
		subscriptionPaymentID, first.ID, subscriptionID, plan.ID)
	// Two payments of the statement's month that it never counted: one recorded
	// before it closed, and one after.
	seed("unshared subscription payment", `INSERT INTO subscription_payments (id, tenant_id, subscription_id, plan_id, stripe_invoice_id, stripe_payment_intent_id, amount, currency, period_start, period_end, paid_at, created_at)
		VALUES ($1, $2, $3, $4, 'in_rls_unshared', 'pi_rls_unshared', 980, 'JPY', '2025-12-10T00:00:00Z', '2026-01-10T00:00:00Z', '2026-01-10T00:00:00Z', '2026-01-10T00:00:00Z')`,
		uuid.Must(uuid.NewV7()), first.ID, subscriptionID, plan.ID)
	seed("late subscription payment", `INSERT INTO subscription_payments (id, tenant_id, subscription_id, plan_id, stripe_invoice_id, stripe_payment_intent_id, amount, currency, period_start, period_end, paid_at, created_at)
		VALUES ($1, $2, $3, $4, 'in_rls_late', 'pi_rls_late', 980, 'JPY', '2025-12-25T00:00:00Z', '2026-01-25T00:00:00Z', '2026-01-25T00:00:00Z', '2026-01-25T00:00:00Z')`,
		uuid.Must(uuid.NewV7()), first.ID, subscriptionID, plan.ID)
	// A purchase of the statement's month that it never counted.
	seed("late purchase", "INSERT INTO purchases (id, tenant_id, user_id, episode_id, price_at_purchase, currency, purchased_at) VALUES ($1, $2, $3, $4, 300, 'JPY', '2026-01-15T00:00:00Z')", uuid.Must(uuid.NewV7()), first.ID, member.ID, freeEpisode.ID)
	seed("royalty statement purchase", "INSERT INTO royalty_statement_purchases (tenant_id, purchase_id, statement_id, sale_count, gross_amount, refunded_amount) VALUES ($1, $2, $3, 1, 900, 0)", first.ID, volumePurchaseID, statementID)
	seed("royalty statement subscription payment", "INSERT INTO royalty_statement_subscription_payments (tenant_id, subscription_payment_id, statement_id, sale_count, gross_amount, refunded_amount) VALUES ($1, $2, $3, 1, 980, 0)", first.ID, subscriptionPaymentID, statementID)
	seed("royalty statement subscription part", "INSERT INTO royalty_statement_subscription_parts (tenant_id, statement_id, subscription_payment_id, episode_id, price) VALUES ($1, $2, $3, $4, 980)", first.ID, statementID, subscriptionPaymentID, episode.ID)
	seed("royalty statement creator subtotal", `INSERT INTO royalty_statement_creator_subtotals (tenant_id, statement_id, "position", creator_name, payout_amount) VALUES ($1, $2, 1, 'Creator', 50)`, first.ID, statementID)
	// What the daily batch derives from reading, and the settings and links a
	// series page and a volume page read.
	seed("page reach", "INSERT INTO episode_page_reach_stats (tenant_id, stat_date, episode_id, page_index, reader_count) VALUES ($1, CURRENT_DATE, $2, 0, 1)", first.ID, episode.ID)
	seed("reader daily activity", "INSERT INTO reader_daily_activity (tenant_id, stat_date, user_id, series_id) VALUES ($1, CURRENT_DATE, $2, $3)", first.ID, member.ID, series.ID)
	seed("free-after settings", "INSERT INTO series_free_after_settings (tenant_id, series_id, enabled) VALUES ($1, $2, true)", first.ID, series.ID)
	seed("bookstore link", `INSERT INTO volume_bookstore_links (tenant_id, volume_id, "position", label, url) VALUES ($1, $2, 0, 'Bookstore', 'https://books.example.com/volume-a')`, first.ID, volume.ID)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	db := env.PG.OpenPublicDB(t)
	for _, relation := range tenantRelations(t, ctx, env.PG.DB) {
		if !relation.publicReadable {
			continue
		}
		count := "SELECT count(*) FROM " + pgx.Identifier{relation.name}.Sanitize()

		// The seed has to have landed, otherwise the assertion below is vacuous.
		if seeded := env.countRows(t, count); seeded == 0 {
			t.Errorf("seeded %s rows = 0, want the fail-closed check to run against real rows", relation.name)
			continue
		}

		var visible int
		if err := db.QueryRowContext(ctx, count).Scan(&visible); err != nil {
			t.Fatalf("count %s: %v", relation.name, err)
		}
		if visible != 0 {
			t.Errorf("%s rows visible without a tenant setting = %d, want 0", relation.name, visible)
		}
	}
	// reader_may_open_episode is a function rather than a relation, so it is
	// asked about one episode of each half of the rule: a guest on the free one
	// and the buyer on the purchased one.
	for _, probe := range []struct {
		name      string
		userID    uuid.NullUUID
		episodeID uuid.UUID
	}{
		{name: "free episode", episodeID: freeEpisode.ID},
		{name: "purchased episode", userID: uuid.NullUUID{UUID: member.ID, Valid: true}, episodeID: purchasedEpisode.ID},
	} {
		const mayOpen = "SELECT reader_may_open_episode($1, $2, $3)"
		var seeded, visible bool
		if err := env.PG.DB.QueryRowContext(ctx, mayOpen, first.ID, probe.userID, probe.episodeID).Scan(&seeded); err != nil {
			t.Fatalf("reader_may_open_episode on the %s as the owner: %v", probe.name, err)
		}
		if !seeded {
			t.Fatalf("reader_may_open_episode on the %s as the owner = false, want the fail-closed check to run against an open episode", probe.name)
		}
		if err := db.QueryRowContext(ctx, mayOpen, first.ID, probe.userID, probe.episodeID).Scan(&visible); err != nil {
			t.Fatalf("reader_may_open_episode on the %s: %v", probe.name, err)
		}
		if visible {
			t.Fatalf("reader_may_open_episode on the %s without a tenant setting = true, want false", probe.name)
		}
	}

	// credited_creator_of_account is the other function this connection asks,
	// once per listed comment, and it names the creator behind an account.
	const credited = "SELECT credited_creator_of_account($1, $2, $3)"
	var seededCreator, visibleCreator uuid.NullUUID
	if err := env.PG.DB.QueryRowContext(ctx, credited, first.ID, member.ID, episode.ID).Scan(&seededCreator); err != nil {
		t.Fatalf("credited_creator_of_account as the owner: %v", err)
	}
	if !seededCreator.Valid || seededCreator.UUID != creator.ID {
		t.Fatalf("credited_creator_of_account as the owner = %v, want %s so the fail-closed check runs against a credited account", seededCreator, creator.ID)
	}
	if err := db.QueryRowContext(ctx, credited, first.ID, member.ID, episode.ID).Scan(&visibleCreator); err != nil {
		t.Fatalf("credited_creator_of_account: %v", err)
	}
	if visibleCreator.Valid {
		t.Fatalf("credited_creator_of_account without a tenant setting = %s, want NULL", visibleCreator.UUID)
	}
}

// The reader-owned pair — a read state over an announcement, and whether the
// reader takes mail — carries member isolation rather than tenant isolation, so
// one member of a tenant cannot read or rewrite another's. These two cases are
// the reading position pair's, over the tables this inbox writes.
func TestDBReaderStateIsMemberScopedByRLS(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	owner := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "owner@tenant-a.example.com", "Owner")
	other := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0002", "other@tenant-a.example.com", "Other")
	// The inserts below are aimed at a reader who has saved nothing, so neither
	// row collides with a primary key: a policy that stopped refusing the write
	// would be the only thing left that could refuse it.
	unsaved := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0003", "unsaved@tenant-a.example.com", "Unsaved")
	announcementID := insertAnnouncement(t, env, tenant.ID, "/series/SERIESA00001", "Tenant A Announcement")

	client := env.authClient()
	ownerToken := tokenFor(t, tenant, owner)
	if _, err := client.MarkAnnouncementAsRead(testutil.WithBearer(context.Background(), ownerToken), &publirav1.MarkAnnouncementAsReadRequest{
		Tenant:         tenantContext(tenant),
		AnnouncementId: announcementID.String(),
	}); err != nil {
		t.Fatalf("MarkAnnouncementAsRead as the owner: %v", err)
	}
	if _, err := client.UpdateNotificationSettings(testutil.WithBearer(context.Background(), ownerToken), &publirav1.UpdateNotificationSettingsRequest{
		Tenant:                    tenantContext(tenant),
		EmailNotificationsEnabled: false,
	}); err != nil {
		t.Fatalf("UpdateNotificationSettings as the owner: %v", err)
	}

	otherToken := tokenFor(t, tenant, other)
	listed, err := client.ListAnnouncements(testutil.WithBearer(context.Background(), otherToken), &publirav1.ListAnnouncementsRequest{
		Tenant: tenantContext(tenant),
	})
	if err != nil {
		t.Fatalf("ListAnnouncements as the other member: %v", err)
	}
	if len(listed.Announcements) != 1 {
		t.Fatalf("announcements for the other member = %d, want 1", len(listed.Announcements))
	}
	if listed.Announcements[0].IsRead {
		t.Fatalf("announcement reads as read for the other member, want the owner's read state hidden")
	}
	settings, err := client.GetNotificationSettings(testutil.WithBearer(context.Background(), otherToken), &publirav1.GetNotificationSettingsRequest{
		Tenant: tenantContext(tenant),
	})
	if err != nil {
		t.Fatalf("GetNotificationSettings as the other member: %v", err)
	}
	if !settings.EmailNotificationsEnabled {
		t.Fatalf("other member email_notifications_enabled = false, want the owner's setting hidden")
	}

	env.withTenantConn(t, tenant.ID, func(ctx context.Context, conn *sql.Conn) {
		if _, err := conn.ExecContext(ctx, "SELECT set_config('app.current_user_id', $1, false)", other.ID.String()); err != nil {
			t.Fatalf("set app.current_user_id: %v", err)
		}
		var visibleReads int
		if err := conn.QueryRowContext(ctx, "SELECT count(*) FROM announcement_reads").Scan(&visibleReads); err != nil {
			t.Fatalf("count announcement_reads: %v", err)
		}
		if visibleReads != 0 {
			t.Fatalf("announcement_reads visible to the other member = %d, want 0", visibleReads)
		}
		var visibleSettings int
		if err := conn.QueryRowContext(ctx, "SELECT count(*) FROM user_notification_settings").Scan(&visibleSettings); err != nil {
			t.Fatalf("count user_notification_settings: %v", err)
		}
		if visibleSettings != 0 {
			t.Fatalf("user_notification_settings visible to the other member = %d, want 0", visibleSettings)
		}

		createdSettings, err := conn.ExecContext(ctx,
			"INSERT INTO user_notification_settings (tenant_id, user_id, email_notifications_enabled) VALUES ($1, $2, true)",
			tenant.ID, unsaved.ID,
		)
		if err == nil {
			t.Fatalf("write another member's notification settings succeeded: %#v", createdSettings)
		}
		// The SQLSTATE rather than any error, so a constraint the row happened to
		// break cannot stand in for the policy that has to refuse it.
		assertInsufficientPrivilege(t, err, "write another member's notification settings")
		createdRead, err := conn.ExecContext(ctx,
			"INSERT INTO announcement_reads (announcement_id, tenant_id, user_id) VALUES ($1, $2, $3)",
			announcementID, tenant.ID, unsaved.ID,
		)
		if err == nil {
			t.Fatalf("write another member's read state succeeded: %#v", createdRead)
		}
		assertInsufficientPrivilege(t, err, "write another member's read state")
		updated, err := conn.ExecContext(ctx,
			"UPDATE announcement_reads SET read_at = NOW() WHERE tenant_id = $1 AND user_id = $2",
			tenant.ID, owner.ID,
		)
		if err != nil {
			t.Fatalf("attempt to update another member's read state: %v", err)
		}
		if changed, err := updated.RowsAffected(); err != nil {
			t.Fatalf("other member update rows affected: %v", err)
		} else if changed != 0 {
			t.Fatalf("other member updated %d announcement reads, want 0", changed)
		}
	})
}

// The tenant half of the same policies, and the tenant isolation announcements
// itself gained. The other tenant's connection carries the same member id,
// which is the only thing member isolation would match on, so the tenant half
// is what has to hide every one of these rows.
func TestDBReaderStateIsTenantScopedByRLS(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant, otherTenant := env.seedTwoTenants(t)
	member := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	announcementID := insertAnnouncement(t, env, tenant.ID, "/series/SERIESA00001", "Tenant A Announcement")

	client := env.authClient()
	token := tokenFor(t, tenant, member)
	if _, err := client.MarkAnnouncementAsRead(testutil.WithBearer(context.Background(), token), &publirav1.MarkAnnouncementAsReadRequest{
		Tenant:         tenantContext(tenant),
		AnnouncementId: announcementID.String(),
	}); err != nil {
		t.Fatalf("MarkAnnouncementAsRead: %v", err)
	}
	if _, err := client.UpdateNotificationSettings(testutil.WithBearer(context.Background(), token), &publirav1.UpdateNotificationSettingsRequest{
		Tenant:                    tenantContext(tenant),
		EmailNotificationsEnabled: false,
	}); err != nil {
		t.Fatalf("UpdateNotificationSettings: %v", err)
	}

	env.withTenantConn(t, otherTenant.ID, func(ctx context.Context, conn *sql.Conn) {
		if _, err := conn.ExecContext(ctx, "SELECT set_config('app.current_user_id', $1, false)", member.ID.String()); err != nil {
			t.Fatalf("set app.current_user_id: %v", err)
		}
		var visibleAnnouncements int
		if err := conn.QueryRowContext(ctx, "SELECT count(*) FROM announcements").Scan(&visibleAnnouncements); err != nil {
			t.Fatalf("count announcements: %v", err)
		}
		if visibleAnnouncements != 0 {
			t.Fatalf("announcements visible to the other tenant = %d, want 0", visibleAnnouncements)
		}
		var visibleReads int
		if err := conn.QueryRowContext(ctx, "SELECT count(*) FROM announcement_reads").Scan(&visibleReads); err != nil {
			t.Fatalf("count announcement_reads: %v", err)
		}
		if visibleReads != 0 {
			t.Fatalf("announcement_reads visible to the other tenant = %d, want 0", visibleReads)
		}
		var visibleSettings int
		if err := conn.QueryRowContext(ctx, "SELECT count(*) FROM user_notification_settings").Scan(&visibleSettings); err != nil {
			t.Fatalf("count user_notification_settings: %v", err)
		}
		if visibleSettings != 0 {
			t.Fatalf("user_notification_settings visible to the other tenant = %d, want 0", visibleSettings)
		}
	})
}

// A bell row is one reader's, and so is the record that they have seen it.
// Another member's rows are hidden from a storefront connection, its read state
// is out of reach of the writes the storefront makes, and the writes it does not
// make are refused outright.
func TestDBNotificationsAreMemberScopedByRLS(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	owner := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "owner@tenant-a.example.com", "Owner")
	other := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0002", "other@tenant-a.example.com", "Other")
	// The writes below are aimed at a reader who has no bell row and no read
	// state yet, so no key can collide: a policy that stopped refusing the
	// write would be the only thing left that could refuse it.
	unsaved := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0003", "unsaved@tenant-a.example.com", "Unsaved")
	ownerBell := insertTenantNotification(t, env, tenant.ID, owner.ID, "episode_published", "episode:E001", `{"episode_id":"E001"}`)

	client := env.notificationClient()
	if _, err := client.MarkNotificationAsRead(testutil.WithBearer(context.Background(), tokenFor(t, tenant, owner)), &publirav1.MarkNotificationAsReadRequest{
		Tenant:         tenantContext(tenant),
		NotificationId: ownerBell.String(),
	}); err != nil {
		t.Fatalf("MarkNotificationAsRead as the owner: %v", err)
	}

	env.withTenantConn(t, tenant.ID, func(ctx context.Context, conn *sql.Conn) {
		if _, err := conn.ExecContext(ctx, "SELECT set_config('app.current_user_id', $1, false)", other.ID.String()); err != nil {
			t.Fatalf("set app.current_user_id: %v", err)
		}
		var visibleBells int
		if err := conn.QueryRowContext(ctx, "SELECT count(*) FROM notifications").Scan(&visibleBells); err != nil {
			t.Fatalf("count notifications: %v", err)
		}
		if visibleBells != 0 {
			t.Fatalf("notifications visible to the other member = %d, want 0", visibleBells)
		}
		var visibleReads int
		if err := conn.QueryRowContext(ctx, "SELECT count(*) FROM notification_reads").Scan(&visibleReads); err != nil {
			t.Fatalf("count notification_reads: %v", err)
		}
		if visibleReads != 0 {
			t.Fatalf("notification_reads visible to the other member = %d, want 0", visibleReads)
		}

		createdRead, err := conn.ExecContext(ctx,
			"INSERT INTO notification_reads (notification_id, user_id, tenant_id) VALUES ($1, $2, $3)",
			ownerBell, unsaved.ID, tenant.ID,
		)
		if err == nil {
			t.Fatalf("write another member's read state succeeded: %#v", createdRead)
		}
		assertInsufficientPrivilege(t, err, "write another member's read state")

		result, err := conn.ExecContext(ctx, "UPDATE notification_reads SET read_at = NOW() WHERE user_id = $1", owner.ID)
		if err != nil {
			t.Fatalf("update another member's read state: %v", err)
		}
		if changed, err := result.RowsAffected(); err != nil {
			t.Fatalf("update another member's read state rows affected: %v", err)
		} else if changed != 0 {
			t.Fatalf("update another member's read state changed %d rows, want 0", changed)
		}

		// The storefront deletes no read state and files, rewrites, or deletes
		// no bell row, the worker's delivery being what files one, so the
		// grant refuses these before any policy is asked.
		for _, attempt := range []struct{ what, query string }{
			{"delete another member's read state", "DELETE FROM notification_reads WHERE user_id = $1"},
			{"update another member's bell row", "UPDATE notifications SET payload = '{}' WHERE user_id = $1"},
			{"delete another member's bell row", "DELETE FROM notifications WHERE user_id = $1"},
		} {
			_, err := conn.ExecContext(ctx, attempt.query, owner.ID)
			assertInsufficientPrivilege(t, err, attempt.what)
		}
		_, err = conn.ExecContext(ctx,
			"INSERT INTO notifications (id, tenant_id, user_id, notification_type, subject_key, category) VALUES ($1, $2, $3, 'comment_approved', 'comment:CMT001', 'comments')",
			uuid.Must(uuid.NewV7()), tenant.ID, unsaved.ID,
		)
		assertInsufficientPrivilege(t, err, "file a bell row for another member")
	})

	if got := env.countRows(t, "SELECT count(*) FROM notification_reads WHERE user_id = $1", owner.ID); got != 1 {
		t.Fatalf("owner's notification_reads = %d, want the one they wrote left untouched", got)
	}
	if got := env.countRows(t, "SELECT count(*) FROM notifications WHERE user_id = $1 AND payload = '{\"episode_id\":\"E001\"}'::jsonb", owner.ID); got != 1 {
		t.Fatalf("owner's notifications = %d, want the one filed for them left untouched", got)
	}
}

// The tenant half of the same policies. The other tenant's connection carries
// the member's own id, which is all member isolation would match on, so the
// tenant half is what has to hide these rows and refuse these writes.
func TestDBNotificationsAreTenantScopedByRLS(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnv(t)
	tenant, otherTenant := env.seedTwoTenants(t)
	member := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	unsaved := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0002", "unsaved@tenant-a.example.com", "Unsaved")
	bell := insertTenantNotification(t, env, tenant.ID, member.ID, "episode_published", "episode:E001", `{"episode_id":"E001"}`)
	unread := insertTenantNotification(t, env, tenant.ID, member.ID, "episode_published", "episode:E002", `{"episode_id":"E002"}`)

	if _, err := env.notificationClient().MarkNotificationAsRead(testutil.WithBearer(context.Background(), tokenFor(t, tenant, member)), &publirav1.MarkNotificationAsReadRequest{
		Tenant:         tenantContext(tenant),
		NotificationId: bell.String(),
	}); err != nil {
		t.Fatalf("MarkNotificationAsRead: %v", err)
	}

	env.withTenantConn(t, otherTenant.ID, func(ctx context.Context, conn *sql.Conn) {
		if _, err := conn.ExecContext(ctx, "SELECT set_config('app.current_user_id', $1, false)", member.ID.String()); err != nil {
			t.Fatalf("set app.current_user_id: %v", err)
		}
		var visibleBells int
		if err := conn.QueryRowContext(ctx, "SELECT count(*) FROM notifications").Scan(&visibleBells); err != nil {
			t.Fatalf("count notifications: %v", err)
		}
		if visibleBells != 0 {
			t.Fatalf("notifications visible to the other tenant = %d, want 0", visibleBells)
		}
		var visibleReads int
		if err := conn.QueryRowContext(ctx, "SELECT count(*) FROM notification_reads").Scan(&visibleReads); err != nil {
			t.Fatalf("count notification_reads: %v", err)
		}
		if visibleReads != 0 {
			t.Fatalf("notification_reads visible to the other tenant = %d, want 0", visibleReads)
		}

		createdBell, err := conn.ExecContext(ctx,
			"INSERT INTO notifications (id, tenant_id, user_id, notification_type, subject_key, category) VALUES ($1, $2, $3, 'comment_approved', 'comment:CMT001', 'comments')",
			uuid.Must(uuid.NewV7()), tenant.ID, unsaved.ID,
		)
		if err == nil {
			t.Fatalf("file a bell row in another tenant succeeded: %#v", createdBell)
		}
		assertInsufficientPrivilege(t, err, "file a bell row in another tenant")

		// Aimed at the member's unread row, so no read state they already hold
		// can collide with it and the member half of the policy matches.
		createdRead, err := conn.ExecContext(ctx,
			"INSERT INTO notification_reads (notification_id, user_id, tenant_id) VALUES ($1, $2, $3)",
			unread, member.ID, tenant.ID,
		)
		if err == nil {
			t.Fatalf("write read state in another tenant succeeded: %#v", createdRead)
		}
		assertInsufficientPrivilege(t, err, "write read state in another tenant")
	})
}
