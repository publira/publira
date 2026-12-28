package dbtest

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/testutil"
)

// Every function that picks a translation picks one in a locale the tenant
// offers before any in a locale it has switched off, the asked locale's
// included. One with nothing but switched-off translations keeps answering one
// of them: the reads join the translation, so a series answered with none would
// drop out of the catalog.
func TestDBTranslationForPrefersTheLocalesTheTenantOffers(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Series", Published: true})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "EPISODEA0001", Title: "Episode"})
	genre := pg.SeedGenre(t, tenant.ID, testutil.GenreSeed{PublicID: "GENREA000001", Name: "Genre"})
	announcementID := mustInsertUntranslatedAnnouncement(t, ctx, pg.DB, tenant.ID)
	pageID := mustUUID(t)
	mustExec(t, ctx, pg.DB, `INSERT INTO pages (id, tenant_id, slug) VALUES ($1, $2, '/terms')`, pageID, tenant.ID)

	cases := []struct {
		name  string
		owner uuid.UUID
		// clear removes the translations the seed wrote, and insert writes one
		// in the locale $2, created $3 days ago.
		clear  string
		insert string
		// pick answers the locale of the translation picked for the locale $2.
		pick string
	}{
		{
			name:   "page_translation_for",
			owner:  pageID,
			clear:  `DELETE FROM page_translations WHERE page_id = $1`,
			insert: `INSERT INTO page_translations (id, page_id, tenant_id, locale, title, created_at) SELECT uuidv7(), id, tenant_id, $2, 'Title', now() - make_interval(days => $3) FROM pages WHERE id = $1`,
			pick:   `SELECT locale FROM page_translations WHERE id = page_translation_for($1, $2)`,
		},
		{
			name:   "series_translation_for",
			owner:  series.ID,
			clear:  `DELETE FROM series_translations WHERE series_id = $1`,
			insert: `INSERT INTO series_translations (id, series_id, tenant_id, locale, title, created_at) SELECT uuidv7(), id, tenant_id, $2, 'Title', now() - make_interval(days => $3) FROM series WHERE id = $1`,
			pick:   `SELECT locale FROM series_translation_for($1, $2)`,
		},
		{
			name:   "episode_translation_for",
			owner:  episode.ID,
			clear:  `DELETE FROM episode_translations WHERE episode_id = $1`,
			insert: `INSERT INTO episode_translations (id, episode_id, tenant_id, locale, title, created_at) SELECT uuidv7(), id, tenant_id, $2, 'Title', now() - make_interval(days => $3) FROM episodes WHERE id = $1`,
			pick:   `SELECT locale FROM episode_translation_for($1, $2)`,
		},
		{
			name:   "tenant_config_translation_for",
			owner:  tenant.ID,
			clear:  `DELETE FROM tenant_config_translations WHERE tenant_id = $1`,
			insert: `INSERT INTO tenant_config_translations (id, tenant_id, locale, copyright_text, created_at) VALUES (uuidv7(), $1, $2, 'Copyright', now() - make_interval(days => $3))`,
			pick:   `SELECT locale FROM tenant_config_translation_for($1, $2)`,
		},
		{
			name:   "genre_translation_for",
			owner:  genre.ID,
			clear:  `DELETE FROM genre_translations WHERE genre_id = $1`,
			insert: `INSERT INTO genre_translations (id, genre_id, tenant_id, locale, name, created_at) SELECT uuidv7(), id, tenant_id, $2, 'Name', now() - make_interval(days => $3) FROM genres WHERE id = $1`,
			pick:   `SELECT locale FROM genre_translation_for($1, $2)`,
		},
		{
			name:   "announcement_translation_for",
			owner:  announcementID,
			clear:  `DELETE FROM announcement_translations WHERE announcement_id = $1`,
			insert: `INSERT INTO announcement_translations (id, announcement_id, tenant_id, locale, title, body, created_at) SELECT uuidv7(), id, tenant_id, $2, 'Title', 'Body', now() - make_interval(days => $3) FROM announcements WHERE id = $1`,
			pick:   `SELECT locale FROM announcement_translation_for($1, $2)`,
		},
		{
			name:   "tenant_coin_name_for",
			owner:  tenant.ID,
			clear:  `DELETE FROM tenant_coin_name_translations WHERE tenant_id = $1`,
			insert: `INSERT INTO tenant_coin_name_translations (id, tenant_id, locale, name, created_at) VALUES (uuidv7(), $1, $2, 'Points', now() - make_interval(days => $3))`,
			pick:   `SELECT locale FROM tenant_coin_name_for($1, $2)`,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			expect := func(step, locale, want string) {
				t.Helper()
				var got string
				mustQueryRow(t, ctx, pg.DB, tc.pick, &got, tc.owner, locale)
				if got != want {
					t.Fatalf("%s: translation for %q is in %q, want %q", step, locale, got, want)
				}
			}
			offer := func(defaultLocale, supported string) {
				t.Helper()
				mustExec(t, ctx, pg.DB, `UPDATE tenants SET default_locale = $2, supported_locales = $3::text[] WHERE id = $1`, tenant.ID, defaultLocale, supported)
			}

			mustExec(t, ctx, pg.DB, tc.clear, tc.owner)
			mustExec(t, ctx, pg.DB, tc.insert, tc.owner, "ja", 3)
			mustExec(t, ctx, pg.DB, tc.insert, tc.owner, "ko", 2)
			mustExec(t, ctx, pg.DB, tc.insert, tc.owner, "en", 1)

			offer("zh-Hans", "{zh-Hans,ja,ko,en}")
			expect("every locale offered", "ko", "ko")
			expect("every locale offered", "", "ja")

			// en, the newest, is the one translation left in an offered locale.
			offer("zh-Hans", "{zh-Hans,en}")
			expect("ja and ko switched off", "", "en")
			expect("ja and ko switched off", "zh-Hans", "en")
			expect("ja and ko switched off", "ko", "en")

			offer("zh-Hans", "{zh-Hans}")
			expect("every translation switched off", "", "ja")
			expect("every translation switched off", "ko", "ko")
		})
	}
}
