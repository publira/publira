package publicapi

import (
	"context"
	"net/url"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/ageverification"
	"github.com/publira/publira/server/internal/auth"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/testutil"
)

// The age rule is three stored values meeting a fourth — the rating on the
// series — and then a date compared against the tenant's own calendar day.
// Only a real database puts all four in front of the handler at once, so the
// branches are driven here rather than replayed from canned rows.

// setTenantAgeVerification writes the rule the console would have saved. The
// superuser connection, so the row exists before any reader looks at it.
func setTenantAgeVerification(t *testing.T, env *publicDBEnv, tenantID uuid.UUID, rule string) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := env.PG.DB.ExecContext(ctx, `
		INSERT INTO tenant_config (tenant_id, age_verification)
		VALUES ($1, $2)
		ON CONFLICT (tenant_id) DO UPDATE SET age_verification = EXCLUDED.age_verification
	`, tenantID, rule); err != nil {
		t.Fatalf("set age_verification = %q: %v", rule, err)
	}
}

// setBirthDate writes the date the reader gave, as UpdateMe would have.
func setBirthDate(t *testing.T, env *publicDBEnv, userID uuid.UUID, birthDate time.Time) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := env.PG.DB.ExecContext(ctx,
		"UPDATE users SET birth_date = $2 WHERE id = $1", userID, birthDate,
	); err != nil {
		t.Fatalf("set birth_date: %v", err)
	}
}

// ageGateNow is the instant the age-rule cases hold the server's clock at, so
// a birthday falls where a case puts it rather than wherever the day of the run
// puts it. The cases about one particular day hold the clock at that day
// instead.
var ageGateNow = time.Date(2026, time.June, 15, 3, 0, 0, 0, time.UTC)

// setTenantTimeZone moves the tenant to zone, as the console would, and returns
// the tenant as it now reads.
func setTenantTimeZone(t *testing.T, env *publicDBEnv, tenant testutil.Tenant, zone string) testutil.Tenant {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := env.PG.DB.ExecContext(ctx,
		"UPDATE tenants SET timezone = $2 WHERE id = $1", tenant.ID, zone,
	); err != nil {
		t.Fatalf("set timezone = %q: %v", zone, err)
	}
	tenant.TimeZone = zone
	return tenant
}

// birthDateForAge is the birth date of the youngest reader who is age years old
// on the tenant's calendar day at the instant now, and of the oldest reader who
// is not yet when notYet is set.
//
// On most days that is the date age years back, and the day after it. On 29
// February of a leap year the date age years back can be one a common year
// does not have, and the youngest reader already that old was born on 28
// February: time.AddDate would roll the date over to 1 March, which is a
// reader a day short.
func birthDateForAge(t *testing.T, tenant testutil.Tenant, now time.Time, age int, notYet bool) time.Time {
	t.Helper()

	location, err := time.LoadLocation(tenant.TimeZone)
	if err != nil {
		t.Fatalf("load tenant time zone %q: %v", tenant.TimeZone, err)
	}
	today := ageverification.Today(now, location)
	born := time.Date(today.Year()-age, today.Month(), today.Day(), 0, 0, 0, 0, time.UTC)
	if born.Month() != today.Month() {
		// The year has no such day and time.Date carried it into the next
		// month; the last day of the month it belongs to is the birthday.
		born = born.AddDate(0, 0, -born.Day())
	}
	if notYet {
		born = born.AddDate(0, 0, 1)
	}
	return born
}

// civilDate is the calendar date a case names, written the way the column
// holds it.
func civilDate(t *testing.T, date string) time.Time {
	t.Helper()

	parsed, err := time.Parse(time.DateOnly, date)
	if err != nil {
		t.Fatalf("parse date %q: %v", date, err)
	}
	return parsed
}

func TestDBGetEpisodeDetailAppliesTheTenantAgeRule(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		rule string
		// rating is the series' own age_rating.
		rating string
		// signedIn seeds a reader and sends the request as them; a guest sends
		// no bearer at all.
		signedIn bool
		// age is how old that reader is today, and 0 with hasBirthDate unset
		// means an account that has never given a date.
		hasBirthDate bool
		age          int
		// oneDayShort makes the reader a day short of that birthday.
		oneDayShort bool
		want        publirav1.EpisodeAccess
	}{
		{
			name:   "a tenant verifying nothing opens a rated body to a guest",
			rule:   ageverification.None,
			rating: ageverification.RatingR18,
			want:   publirav1.EpisodeAccess_EPISODE_ACCESS_FREE,
		},
		{
			name:   "a guest cannot open a body the rule covers",
			rule:   ageverification.R18,
			rating: ageverification.RatingR18,
			want:   publirav1.EpisodeAccess_EPISODE_ACCESS_AGE_RESTRICTED,
		},
		{
			name:     "a reader who has given no birth date cannot either",
			rule:     ageverification.R18,
			rating:   ageverification.RatingR18,
			signedIn: true,
			want:     publirav1.EpisodeAccess_EPISODE_ACCESS_AGE_RESTRICTED,
		},
		{
			name:         "a reader a day short of eighteen cannot",
			rule:         ageverification.R18,
			rating:       ageverification.RatingR18,
			signedIn:     true,
			hasBirthDate: true,
			age:          18,
			oneDayShort:  true,
			want:         publirav1.EpisodeAccess_EPISODE_ACCESS_AGE_RESTRICTED,
		},
		{
			name:         "a reader eighteen today can",
			rule:         ageverification.R18,
			rating:       ageverification.RatingR18,
			signedIn:     true,
			hasBirthDate: true,
			age:          18,
			want:         publirav1.EpisodeAccess_EPISODE_ACCESS_FREE,
		},
		{
			name:   "the r18 rule leaves an r15 series to the client's confirmation",
			rule:   ageverification.R18,
			rating: ageverification.RatingR15,
			want:   publirav1.EpisodeAccess_EPISODE_ACCESS_FREE,
		},
		{
			name:   "the wider rule covers r15 as well",
			rule:   ageverification.R15AndR18,
			rating: ageverification.RatingR15,
			want:   publirav1.EpisodeAccess_EPISODE_ACCESS_AGE_RESTRICTED,
		},
		{
			name:         "a reader fifteen today clears an r15 series",
			rule:         ageverification.R15AndR18,
			rating:       ageverification.RatingR15,
			signedIn:     true,
			hasBirthDate: true,
			age:          15,
			want:         publirav1.EpisodeAccess_EPISODE_ACCESS_FREE,
		},
		{
			name:         "a reader fifteen today is still short of an r18 series",
			rule:         ageverification.R15AndR18,
			rating:       ageverification.RatingR18,
			signedIn:     true,
			hasBirthDate: true,
			age:          15,
			want:         publirav1.EpisodeAccess_EPISODE_ACCESS_AGE_RESTRICTED,
		},
		{
			name:   "an unrated series asks nothing of anyone",
			rule:   ageverification.R15AndR18,
			rating: ageverification.RatingAll,
			want:   publirav1.EpisodeAccess_EPISODE_ACCESS_FREE,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			env := newPublicDBEnvAt(t, ageGateNow)
			tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
			setTenantAgeVerification(t, env, tenant.ID, tt.rule)
			series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
				PublicID:  "SERIESA00001",
				Title:     "Rated Series",
				Published: true,
				AgeRating: tt.rating,
			})
			// Free, so nothing but the age rule can withhold the body.
			episode := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
				PublicID: "EPISODEAGE01",
				Title:    "Rated Episode",
				Status:   testutil.EpisodeStatusPublished,
			})
			env.PG.SeedEpisodeImage(t, tenant.ID, episode.ID, 1)

			request := &publirav1.GetEpisodeDetailRequest{
				Tenant:   tenantContext(tenant),
				PublicId: episode.PublicID,
			}
			ctx := context.Background()
			if tt.signedIn {
				reader := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
				if tt.hasBirthDate {
					setBirthDate(t, env, reader.ID, birthDateForAge(t, tenant, ageGateNow, tt.age, tt.oneDayShort))
				}
				ctx = testutil.WithBearer(ctx, tokenFor(t, tenant, reader))
			}

			resp, err := env.catalogClient().GetEpisodeDetail(ctx, request)
			if err != nil {
				t.Fatalf("GetEpisodeDetail: %v", err)
			}
			if resp.Access != tt.want {
				t.Fatalf("access = %v, want %v", resp.Access, tt.want)
			}
			// A withheld body carries no images, exactly as a locked one does.
			wantImages := 1
			if tt.want == publirav1.EpisodeAccess_EPISODE_ACCESS_AGE_RESTRICTED {
				wantImages = 0
			}
			if len(resp.Images) != wantImages {
				t.Fatalf("images = %d, want %d", len(resp.Images), wantImages)
			}
		})
	}
}

// An age is counted on the tenant's own calendar day, and on the days where
// counting goes wrong most easily: 29 February, which a birthday eighteen years
// back never falls on, and the minute either side of the tenant's midnight,
// while UTC is on another day. A tenant east of UTC reaches the birthday while
// UTC has not, and one west of it has not reached the birthday while UTC has,
// so a server that counted in UTC would get one side of each midnight wrong.
func TestDBGetEpisodeDetailCountsTheAgeOnTheTenantsCalendarDay(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		zone string
		now  time.Time
		born string
		want publirav1.EpisodeAccess
	}{
		{
			name: "on 29 February a reader born on 28 February eighteen years before is eighteen",
			zone: "Asia/Tokyo",
			now:  time.Date(2028, time.February, 29, 3, 0, 0, 0, time.UTC),
			born: "2010-02-28",
			want: publirav1.EpisodeAccess_EPISODE_ACCESS_FREE,
		},
		{
			name: "on 29 February a reader born on 1 March eighteen years before is not",
			zone: "Asia/Tokyo",
			now:  time.Date(2028, time.February, 29, 3, 0, 0, 0, time.UTC),
			born: "2010-03-01",
			want: publirav1.EpisodeAccess_EPISODE_ACCESS_AGE_RESTRICTED,
		},
		{
			name: "a reader born on 29 February is not eighteen on 28 February of a common year",
			zone: "Asia/Tokyo",
			now:  time.Date(2026, time.February, 28, 3, 0, 0, 0, time.UTC),
			born: "2008-02-29",
			want: publirav1.EpisodeAccess_EPISODE_ACCESS_AGE_RESTRICTED,
		},
		{
			name: "a reader born on 29 February is eighteen on 1 March of a common year",
			zone: "Asia/Tokyo",
			now:  time.Date(2026, time.March, 1, 3, 0, 0, 0, time.UTC),
			born: "2008-02-29",
			want: publirav1.EpisodeAccess_EPISODE_ACCESS_FREE,
		},
		{
			name: "east of UTC a minute before the tenant's midnight the birthday has not come",
			zone: "Asia/Tokyo",
			// 23:59 on 14 June in Tokyo, and in UTC as well.
			now:  time.Date(2026, time.June, 14, 14, 59, 0, 0, time.UTC),
			born: "2008-06-15",
			want: publirav1.EpisodeAccess_EPISODE_ACCESS_AGE_RESTRICTED,
		},
		{
			name: "east of UTC a minute after the tenant's midnight the birthday has come while UTC's has not",
			zone: "Asia/Tokyo",
			// 00:01 on 15 June in Tokyo, still 14 June in UTC.
			now:  time.Date(2026, time.June, 14, 15, 1, 0, 0, time.UTC),
			born: "2008-06-15",
			want: publirav1.EpisodeAccess_EPISODE_ACCESS_FREE,
		},
		{
			name: "west of UTC a minute before the tenant's midnight the birthday has not come while UTC's has",
			zone: "America/Los_Angeles",
			// 23:59 on 14 June in Los Angeles, already 15 June in UTC.
			now:  time.Date(2026, time.June, 15, 6, 59, 0, 0, time.UTC),
			born: "2008-06-15",
			want: publirav1.EpisodeAccess_EPISODE_ACCESS_AGE_RESTRICTED,
		},
		{
			name: "west of UTC a minute after the tenant's midnight the birthday has come",
			zone: "America/Los_Angeles",
			// 00:01 on 15 June in Los Angeles, and in UTC as well.
			now:  time.Date(2026, time.June, 15, 7, 1, 0, 0, time.UTC),
			born: "2008-06-15",
			want: publirav1.EpisodeAccess_EPISODE_ACCESS_FREE,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			env := newPublicDBEnvAt(t, tt.now)
			tenant := setTenantTimeZone(t, env, env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A"), tt.zone)
			setTenantAgeVerification(t, env, tenant.ID, ageverification.R18)
			series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
				PublicID:  "SERIESA00001",
				Title:     "Rated Series",
				Published: true,
				AgeRating: ageverification.RatingR18,
			})
			episode := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
				PublicID: "EPISODEAGE01",
				Title:    "Rated Episode",
				Status:   testutil.EpisodeStatusPublished,
			})
			env.PG.SeedEpisodeImage(t, tenant.ID, episode.ID, 1)
			reader := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
			setBirthDate(t, env, reader.ID, civilDate(t, tt.born))

			resp, err := env.catalogClient().GetEpisodeDetail(testutil.WithBearer(context.Background(), tokenFor(t, tenant, reader)), &publirav1.GetEpisodeDetailRequest{Tenant: tenantContext(tenant), PublicId: episode.PublicID})
			if err != nil {
				t.Fatalf("GetEpisodeDetail: %v", err)
			}
			if resp.Access != tt.want {
				t.Fatalf("access = %v, want %v", resp.Access, tt.want)
			}
		})
	}
}

// image-server refuses a rated body on the path that names no reader, so the
// token on a gated body's image URLs has to name one. A free-episode token is
// the same value for everyone and would put the pages one shared link away
// from the reader the rule stopped.
func TestDBGetEpisodeDetailNamesTheReaderInAGatedBodysMediaToken(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnvAt(t, ageGateNow)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	setTenantAgeVerification(t, env, tenant.ID, ageverification.R18)
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID:  "SERIESA00001",
		Title:     "Rated Series",
		Published: true,
		AgeRating: ageverification.RatingR18,
	})
	episode := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "EPISODEAGE01",
		Title:    "Rated Episode",
		Status:   testutil.EpisodeStatusPublished,
	})
	env.PG.SeedEpisodeImage(t, tenant.ID, episode.ID, 1)
	reader := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	setBirthDate(t, env, reader.ID, birthDateForAge(t, tenant, ageGateNow, 18, false))

	read := func(t *testing.T) string {
		t.Helper()
		resp, err := env.catalogClient().GetEpisodeDetail(testutil.WithBearer(context.Background(), tokenFor(t, tenant, reader)), &publirav1.GetEpisodeDetailRequest{Tenant: tenantContext(tenant), PublicId: episode.PublicID})
		if err != nil {
			t.Fatalf("GetEpisodeDetail: %v", err)
		}
		if resp.Access != publirav1.EpisodeAccess_EPISODE_ACCESS_FREE || len(resp.Images) != 1 {
			t.Fatalf("access = %v with %d images, want free with 1", resp.Access, len(resp.Images))
		}
		return mediaTokenSubjectAt(t, resp.Images[0].ImageUrl, ageGateNow)
	}

	if subject := read(t); subject != reader.PublicID {
		t.Fatalf("media token subject under the rule = %q, want the reader %q", subject, reader.PublicID)
	}

	// The same body, once the tenant asks for nothing, goes back to the token
	// that names nobody and keeps one shared response for every reader.
	setTenantAgeVerification(t, env, tenant.ID, ageverification.None)
	if subject := read(t); subject != auth.FreeEpisodeMediaSubject {
		t.Fatalf("media token subject without the rule = %q, want %q", subject, auth.FreeEpisodeMediaSubject)
	}
}

// mediaTokenSubject reads back who the token on an image URL was issued for.
func mediaTokenSubject(t *testing.T, imageURL string) string {
	t.Helper()

	return mediaTokenSubjectAt(t, imageURL, time.Now())
}

// mediaTokenSubjectAt is mediaTokenSubject for a token the server issued with
// its clock held at now, which is when the token is checked as well: a token
// issued at a fixed instant has long expired by the wall clock.
func mediaTokenSubjectAt(t *testing.T, imageURL string, now time.Time) string {
	t.Helper()

	parsed, err := url.Parse(imageURL)
	if err != nil {
		t.Fatalf("parse image url %q: %v", imageURL, err)
	}
	raw := parsed.Query().Get(auth.MediaTokenQueryParam)
	if raw == "" {
		t.Fatalf("image url %q carries no media token", imageURL)
	}
	claims := &auth.AccessTokenClaims{}
	if _, err := jwt.ParseWithClaims(raw, claims, func(*jwt.Token) (any, error) {
		return []byte(testutil.JWTSecret), nil
	},
		jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}),
		jwt.WithIssuer(auth.JWTIssuer),
		jwt.WithAudience(auth.AudienceMedia),
		jwt.WithTimeFunc(func() time.Time { return now }),
	); err != nil {
		t.Fatalf("verify media token: %v", err)
	}
	return claims.Subject
}

// Buying an episode is not proof of an age. A reader the rule stops is stopped
// on a body they have already paid for.
func TestDBGetEpisodeDetailAgeRuleOutranksAPurchase(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnvAt(t, ageGateNow)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	setTenantAgeVerification(t, env, tenant.ID, ageverification.R18)
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID:  "SERIESA00001",
		Title:     "Rated Series",
		Published: true,
		AgeRating: ageverification.RatingR18,
	})
	episode := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "EPISODEAGE01",
		Title:    "Rated Episode",
		Status:   testutil.EpisodeStatusPublished,
		Price:    500,
	})
	env.PG.SeedEpisodeImage(t, tenant.ID, episode.ID, 1)
	reader := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERA0001", "member@tenant-a.example.com", "Member")
	env.PG.SeedPurchase(t, tenant.ID, reader.ID, episode.ID, 500)

	resp, err := env.catalogClient().GetEpisodeDetail(testutil.WithBearer(context.Background(), tokenFor(t, tenant, reader)), &publirav1.GetEpisodeDetailRequest{Tenant: tenantContext(tenant), PublicId: episode.PublicID})
	if err != nil {
		t.Fatalf("GetEpisodeDetail: %v", err)
	}
	if resp.Access != publirav1.EpisodeAccess_EPISODE_ACCESS_AGE_RESTRICTED {
		t.Fatalf("access = %v, want age restricted", resp.Access)
	}
	if len(resp.Images) != 0 {
		t.Fatalf("images = %d, want none", len(resp.Images))
	}

	// The same reader, once they have proven the age, gets the body the
	// purchase entitles them to.
	setBirthDate(t, env, reader.ID, birthDateForAge(t, tenant, ageGateNow, 18, false))
	entitled, err := env.catalogClient().GetEpisodeDetail(testutil.WithBearer(context.Background(), tokenFor(t, tenant, reader)), &publirav1.GetEpisodeDetailRequest{Tenant: tenantContext(tenant), PublicId: episode.PublicID})
	if err != nil {
		t.Fatalf("GetEpisodeDetail after the birth date: %v", err)
	}
	if entitled.Access != publirav1.EpisodeAccess_EPISODE_ACCESS_ENTITLED {
		t.Fatalf("access = %v, want entitled", entitled.Access)
	}
	if len(entitled.Images) != 1 {
		t.Fatalf("images = %d, want 1", len(entitled.Images))
	}
}

// The series detail says what the rule asks of the series and nothing about
// the reader, so it stays one shared answer.
func TestDBGetSeriesDetailReportsTheRequiredMinimumAge(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name   string
		rule   string
		rating string
		want   int32
	}{
		{name: "a tenant verifying nothing", rule: ageverification.None, rating: ageverification.RatingR18, want: 0},
		{name: "an unrated series", rule: ageverification.R15AndR18, rating: ageverification.RatingAll, want: 0},
		{name: "r15 under the r18 rule", rule: ageverification.R18, rating: ageverification.RatingR15, want: 0},
		{name: "r15 under the wider rule", rule: ageverification.R15AndR18, rating: ageverification.RatingR15, want: 15},
		{name: "r18 under the r18 rule", rule: ageverification.R18, rating: ageverification.RatingR18, want: 18},
		{name: "r18 under the wider rule", rule: ageverification.R15AndR18, rating: ageverification.RatingR18, want: 18},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			env := newPublicDBEnv(t)
			tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
			setTenantAgeVerification(t, env, tenant.ID, tt.rule)
			series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
				PublicID:  "SERIESA00001",
				Title:     "Rated Series",
				Published: true,
				AgeRating: tt.rating,
			})

			resp, err := env.catalogClient().GetSeriesDetail(context.Background(),
				&publirav1.GetSeriesDetailRequest{Tenant: tenantContext(tenant), PublicId: series.PublicID},
			)
			if err != nil {
				t.Fatalf("GetSeriesDetail: %v", err)
			}
			if resp.RequiredMinimumAge != tt.want {
				t.Fatalf("required_minimum_age = %d, want %d", resp.RequiredMinimumAge, tt.want)
			}
		})
	}
}

// Commenting on an episode and rating it are what a reader does with a body
// they have read, so the age rule that withholds the body withholds both, and
// says so with the same reason: on a free episode, where nothing but the rule
// stands in the way, and on one the reader bought, where the purchase would
// otherwise open it.
func TestDBCommentingAndRatingFollowTheTenantAgeRule(t *testing.T) {
	t.Parallel()

	env := newPublicDBEnvAt(t, ageGateNow)
	tenant := env.seedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	setTenantAgeVerification(t, env, tenant.ID, ageverification.R18)
	env.setCommentMode(t, tenant.ID, "immediate")
	series := env.PG.SeedSeries(t, tenant.ID, testutil.SeriesSeed{
		PublicID:  "SERIESA00001",
		Title:     "Rated Series",
		Published: true,
		AgeRating: ageverification.RatingR18,
	})
	free := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "EPISODEFRE01",
		Title:    "Free Episode",
		Status:   testutil.EpisodeStatusPublished,
	})
	bought := env.PG.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{
		PublicID: "EPISODEBUY01",
		Title:    "Bought Episode",
		Status:   testutil.EpisodeStatusPublished,
		Price:    500,
	})

	noBirthDate := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERNOB01", "no-birth-date@tenant-a.example.com", "No Birth Date")
	dayShort := env.PG.SeedEndUser(t, tenant.ID, "ENDUSERSHT01", "day-short@tenant-a.example.com", "Day Short")
	setBirthDate(t, env, dayShort.ID, birthDateForAge(t, tenant, ageGateNow, 18, true))
	for _, reader := range []testutil.TenantUser{noBirthDate, dayShort} {
		env.PG.SeedPurchase(t, tenant.ID, reader.ID, bought.ID, 500)
	}

	for _, reader := range []testutil.TenantUser{noBirthDate, dayShort} {
		for _, episode := range []testutil.Episode{free, bought} {
			detail, err := env.catalogClient().GetEpisodeDetail(testutil.WithBearer(context.Background(), tokenFor(t, tenant, reader)), &publirav1.GetEpisodeDetailRequest{Tenant: tenantContext(tenant), PublicId: episode.PublicID})
			if err != nil {
				t.Fatalf("GetEpisodeDetail %s by %s: %v", episode.PublicID, reader.PublicID, err)
			}
			if detail.Access != publirav1.EpisodeAccess_EPISODE_ACCESS_AGE_RESTRICTED {
				t.Fatalf("GetEpisodeDetail %s by %s access = %v, want age restricted", episode.PublicID, reader.PublicID, detail.Access)
			}

			_, err = env.postComment(t, tenant, reader, episode.ID.String(), "Too young to have read this.")
			assertPermissionDeniedReason(t, err, rpcerrors.ReasonAgeRestricted)
			_, err = env.ratingClient().RateEpisode(testutil.WithBearer(context.Background(), tokenFor(t, tenant, reader)), rateEpisodeRequest(tenant, episode.ID.String(), 1))
			assertPermissionDeniedReason(t, err, rpcerrors.ReasonAgeRestricted)
		}
	}
	if got := env.countRows(t, "SELECT COUNT(*) FROM episode_comments WHERE tenant_id = $1", tenant.ID); got != 0 {
		t.Fatalf("episode_comments = %d rows, want a refused post to write nothing", got)
	}
	if got := env.countRows(t, "SELECT COUNT(*) FROM episode_ratings WHERE tenant_id = $1", tenant.ID); got != 0 {
		t.Fatalf("episode_ratings = %d rows, want a refused rating to write nothing", got)
	}

	// The reader a day short turns eighteen, and both episodes take their
	// comment and their rating as they take any reader's.
	setBirthDate(t, env, dayShort.ID, birthDateForAge(t, tenant, ageGateNow, 18, false))
	for _, episode := range []testutil.Episode{free, bought} {
		env.mustPostComment(t, tenant, dayShort, episode.ID.String(), "Read it on my birthday.")
		if _, err := env.ratingClient().RateEpisode(testutil.WithBearer(context.Background(), tokenFor(t, tenant, dayShort)), rateEpisodeRequest(tenant, episode.ID.String(), 1)); err != nil {
			t.Fatalf("RateEpisode %s after the birthday: %v", episode.PublicID, err)
		}
	}
}
