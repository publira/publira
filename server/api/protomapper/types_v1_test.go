package protomapper

import (
	"database/sql"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
)

var (
	testEpisodeID      = uuid.MustParse("018f0e76-0001-7000-8000-000000000001")
	testSeriesID       = uuid.MustParse("018f0e76-0001-7000-8000-000000000002")
	testLabelID        = uuid.MustParse("018f0e76-0001-7000-8000-000000000003")
	testScheduledAt    = time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	testPublishedAt    = time.Date(2026, 1, 2, 0, 0, 0, 0, time.UTC)
	testFreeUntil      = time.Date(2026, 1, 3, 0, 0, 0, 0, time.UTC)
	testCampaignEndsAt = time.Date(2026, 1, 4, 0, 0, 0, 0, time.UTC)
	testImageUpdatedAt = time.Date(2026, 1, 5, 0, 0, 0, 0, time.UTC)
)

func nullInt32(value int32) sql.NullInt32 {
	return sql.NullInt32{Int32: value, Valid: true}
}

func nullString(value string) sql.NullString {
	return sql.NullString{String: value, Valid: true}
}

func nullTime(value time.Time) sql.NullTime {
	return sql.NullTime{Time: value, Valid: true}
}

func expectMessage(t *testing.T, got, want proto.Message) {
	t.Helper()
	if !proto.Equal(got, want) {
		t.Fatalf("message differs\n got: %v\nwant: %v", got, want)
	}
}

// The console's reads name no locale and no free window or campaign, which the
// console reads through RPCs of their own.
func TestEpisodeFromConsoleRows(t *testing.T) {
	want := &publiratypesv1.Episode{
		Id:                 testEpisodeID.String(),
		PublicId:           "EPISODE00001",
		Title:              "Episode 1",
		OrderIndex:         3,
		Price:              300,
		Status:             "published",
		ReadingPeriodHours: 720,
		ScheduledAt:        "2026-01-01T00:00:00Z",
		PublishedAt:        "2026-01-02T00:00:00Z",
		RentalPrice:        100,
		RentalPeriodHours:  72,
		PreviewPageCount:   5,
		BodyKind:           publiratypesv1.EpisodeBodyKind_EPISODE_BODY_KIND_IMAGES,
	}

	t.Run("by id", func(t *testing.T) {
		expectMessage(t, EpisodeFromGetEpisodeByIDForTenantRow(dbmodels.GetEpisodeByIDForTenantRow{
			ID:                 testEpisodeID,
			PublicID:           "EPISODE00001",
			Title:              "Episode 1",
			OrderIndex:         3,
			Price:              300,
			ReadingPeriodHours: nullInt32(720),
			RentalPrice:        nullInt32(100),
			RentalPeriodHours:  nullInt32(72),
			PreviewPageCount:   5,
			Status:             "published",
			ScheduledAt:        nullTime(testScheduledAt),
			PublishedAt:        nullTime(testPublishedAt),
		}), want)
	})
	t.Run("by public ID", func(t *testing.T) {
		expectMessage(t, EpisodeFromGetEpisodeByPublicIDForTenantAndSeriesRow(dbmodels.GetEpisodeByPublicIDForTenantAndSeriesRow{
			ID:                 testEpisodeID,
			PublicID:           "EPISODE00001",
			Title:              "Episode 1",
			OrderIndex:         3,
			Price:              300,
			ReadingPeriodHours: nullInt32(720),
			RentalPrice:        nullInt32(100),
			RentalPeriodHours:  nullInt32(72),
			PreviewPageCount:   5,
			Status:             "published",
			ScheduledAt:        nullTime(testScheduledAt),
			PublishedAt:        nullTime(testPublishedAt),
		}), want)
	})
	t.Run("in the list of a series", func(t *testing.T) {
		expectMessage(t, EpisodeFromListEpisodesBySeriesForTenantRow(dbmodels.ListEpisodesBySeriesForTenantRow{
			ID:                 testEpisodeID,
			PublicID:           "EPISODE00001",
			Title:              "Episode 1",
			OrderIndex:         3,
			Price:              300,
			ReadingPeriodHours: nullInt32(720),
			RentalPrice:        nullInt32(100),
			RentalPeriodHours:  nullInt32(72),
			PreviewPageCount:   5,
			Status:             "published",
			ScheduledAt:        nullTime(testScheduledAt),
			PublishedAt:        nullTime(testPublishedAt),
		}), want)
	})
}

func TestEpisodeFromGetPublishedEpisodeForTenantRowCarriesEveryPart(t *testing.T) {
	expectMessage(t, EpisodeFromGetPublishedEpisodeForTenantRow(dbmodels.GetPublishedEpisodeForTenantRow{
		ID:                 testEpisodeID,
		PublicID:           "EPISODE00001",
		Title:              "Episode 1",
		TitleLocale:        "en",
		OrderIndex:         3,
		Price:              300,
		ReadingPeriodHours: nullInt32(720),
		RentalPrice:        nullInt32(100),
		RentalPeriodHours:  nullInt32(72),
		PreviewPageCount:   5,
		HasText:            true,
		Status:             "published",
		ScheduledAt:        nullTime(testScheduledAt),
		PublishedAt:        nullTime(testPublishedAt),
		FreeUntil:          nullTime(testFreeUntil),
		CampaignPrice:      nullInt32(200),
		CampaignEndsAt:     nullTime(testCampaignEndsAt),
		RatingCount:        128,
	}), &publiratypesv1.Episode{
		Id:                 testEpisodeID.String(),
		PublicId:           "EPISODE00001",
		Title:              "Episode 1",
		Locale:             "en",
		OrderIndex:         3,
		Price:              300,
		Status:             "published",
		ReadingPeriodHours: 720,
		ScheduledAt:        "2026-01-01T00:00:00Z",
		PublishedAt:        "2026-01-02T00:00:00Z",
		FreeUntil:          "2026-01-03T00:00:00Z",
		RentalPrice:        100,
		RentalPeriodHours:  72,
		CampaignPrice:      200,
		CampaignEndsAt:     "2026-01-04T00:00:00Z",
		PreviewPageCount:   5,
		BodyKind:           publiratypesv1.EpisodeBodyKind_EPISODE_BODY_KIND_TEXT,
		RatingCount:        128,
	})
}

// The episode a reader resumes carries its price and free window, and leaves
// out the rental, the campaign, the preview page count, and the rating count.
func TestEpisodeFromResumeRowsLeavesOutTheOffer(t *testing.T) {
	want := &publiratypesv1.Episode{
		Id:                 testEpisodeID.String(),
		PublicId:           "EPISODE00001",
		Title:              "Episode 1",
		Locale:             "en",
		OrderIndex:         3,
		Price:              300,
		Status:             "published",
		ReadingPeriodHours: 720,
		ScheduledAt:        "2026-01-01T00:00:00Z",
		PublishedAt:        "2026-01-02T00:00:00Z",
		FreeUntil:          "2026-01-03T00:00:00Z",
	}

	t.Run("reading progress", func(t *testing.T) {
		expectMessage(t, EpisodeFromGetMySeriesReadingProgressRow(dbmodels.GetMySeriesReadingProgressRow{
			EpisodeID:          testEpisodeID,
			EpisodePublicID:    "EPISODE00001",
			EpisodeTitle:       "Episode 1",
			EpisodeTitleLocale: "en",
			OrderIndex:         3,
			Price:              300,
			ReadingPeriodHours: nullInt32(720),
			Status:             "published",
			ScheduledAt:        nullTime(testScheduledAt),
			PublishedAt:        nullTime(testPublishedAt),
			FreeUntil:          nullTime(testFreeUntil),
		}), want)
	})
	t.Run("recent series", func(t *testing.T) {
		expectMessage(t, EpisodeFromListMyRecentSeriesRow(dbmodels.ListMyRecentSeriesDescRow{
			EpisodeID:          testEpisodeID,
			EpisodePublicID:    "EPISODE00001",
			EpisodeTitle:       "Episode 1",
			EpisodeTitleLocale: "en",
			OrderIndex:         3,
			Price:              300,
			ReadingPeriodHours: nullInt32(720),
			Status:             "published",
			ScheduledAt:        nullTime(testScheduledAt),
			PublishedAt:        nullTime(testPublishedAt),
			FreeUntil:          nullTime(testFreeUntil),
		}), want)
	})
}

func TestEpisodeFromListPublishedEpisodesRow(t *testing.T) {
	expectMessage(t, EpisodeFromListPublishedEpisodesRow(dbmodels.ListPublishedEpisodesDescRow{
		EpisodeID:          testEpisodeID,
		EpisodePublicID:    "EPISODE00001",
		EpisodeTitle:       "Episode 1",
		EpisodeTitleLocale: "en",
		EpisodeOrderIndex:  3,
		Price:              300,
		ReadingPeriodHours: nullInt32(720),
		Status:             "published",
		FreeUntil:          nullTime(testFreeUntil),
		PublishedAt:        testPublishedAt,
	}), &publiratypesv1.Episode{
		Id:                 testEpisodeID.String(),
		PublicId:           "EPISODE00001",
		Title:              "Episode 1",
		Locale:             "en",
		OrderIndex:         3,
		Price:              300,
		Status:             "published",
		ReadingPeriodHours: 720,
		PublishedAt:        "2026-01-02T00:00:00Z",
		FreeUntil:          "2026-01-03T00:00:00Z",
	})
}

func TestEpisodeLeavesAbsentColumnsUnset(t *testing.T) {
	expectMessage(t, Episode(EpisodeRow{
		ID:         testEpisodeID,
		PublicID:   "EPISODE00001",
		Title:      "Episode 1",
		OrderIndex: 3,
	}), &publiratypesv1.Episode{
		Id:         testEpisodeID.String(),
		PublicId:   "EPISODE00001",
		Title:      "Episode 1",
		OrderIndex: 3,
	})
}

// A client reads either half of a rental or a campaign as an offer, so one
// column without the other is answered as neither.
func TestEpisodeCarriesAnOfferWholeOrNotAtAll(t *testing.T) {
	for name, row := range map[string]EpisodeRow{
		"a rental price without its period": {RentalPrice: nullInt32(100)},
		"a rental period without its price": {RentalPeriodHours: nullInt32(72)},
		"a campaign price without its end":  {CampaignPrice: nullInt32(200)},
		"a campaign end without its price":  {CampaignEndsAt: nullTime(testCampaignEndsAt)},
	} {
		t.Run(name, func(t *testing.T) {
			row.ID = testEpisodeID
			expectMessage(t, Episode(row), &publiratypesv1.Episode{Id: testEpisodeID.String()})
		})
	}
}

func TestSeriesFromConsoleRows(t *testing.T) {
	row := dbmodels.GetSeriesByPublicIDForTenantRow{
		ID:                     testSeriesID,
		PublicID:               "SERIES000001",
		Title:                  "Series 1",
		LabelID:                uuid.NullUUID{UUID: testLabelID, Valid: true},
		LabelPublicID:          nullString("LABEL0000001"),
		LabelName:              nullString("Label 1"),
		Synopsis:               "Synopsis 1",
		ReadingPeriodHours:     nullInt32(720),
		RentalPeriodHours:      nullInt32(72),
		BundleDiscountPercent:  nullInt32(10),
		Status:                 nullString("ongoing"),
		ScheduleWeekdays:       []int32{1, 4},
		AgeRating:              nullString("r15"),
		IsPublished:            true,
		PublishedAt:            nullTime(testPublishedAt),
		EyeCatchImageUpdatedAt: nullTime(testImageUpdatedAt),
		Availability:           "web",
	}
	want := &publiratypesv1.Series{
		Id:                     testSeriesID.String(),
		PublicId:               "SERIES000001",
		Title:                  "Series 1",
		Synopsis:               "Synopsis 1",
		Label:                  &publiratypesv1.Label{Id: testLabelID.String(), PublicId: "LABEL0000001", Name: "Label 1"},
		ReadingPeriodHours:     720,
		RentalPeriodHours:      72,
		BundleDiscountPercent:  10,
		Status:                 publiratypesv1.SeriesStatus_SERIES_STATUS_ONGOING,
		ScheduleWeekdays:       []int32{1, 4},
		AgeRating:              publiratypesv1.SeriesAgeRating_SERIES_AGE_RATING_R15,
		IsPublished:            true,
		PublishedAt:            "2026-01-02T00:00:00Z",
		EyeCatchImageUpdatedAt: "2026-01-05T00:00:00Z",
		Availability:           publiratypesv1.SurfaceAvailability_SURFACE_AVAILABILITY_WEB,
	}

	t.Run("by public ID", func(t *testing.T) {
		got, err := SeriesFromGetSeriesByPublicIDForTenantRow(row)
		if err != nil {
			t.Fatal(err)
		}
		expectMessage(t, got, want)
	})
	t.Run("by id", func(t *testing.T) {
		got, err := SeriesFromGetSeriesByIDForTenantRow(dbmodels.GetSeriesByIDForTenantRow(row))
		if err != nil {
			t.Fatal(err)
		}
		expectMessage(t, got, want)
	})
}

func TestSeriesFromGetPublishedEpisodeForTenantRow(t *testing.T) {
	got, err := SeriesFromGetPublishedEpisodeForTenantRow(dbmodels.GetPublishedEpisodeForTenantRow{
		SeriesID:                     testSeriesID,
		SeriesPublicID:               "SERIES000001",
		SeriesTitle:                  "Series 1",
		SeriesTitleLocale:            "en",
		SeriesAgeRating:              nullString("r18"),
		SeriesEyeCatchImageUpdatedAt: nullTime(testImageUpdatedAt),
	})
	if err != nil {
		t.Fatal(err)
	}
	expectMessage(t, got, &publiratypesv1.Series{
		Id:                     testSeriesID.String(),
		PublicId:               "SERIES000001",
		Title:                  "Series 1",
		Locale:                 "en",
		AgeRating:              publiratypesv1.SeriesAgeRating_SERIES_AGE_RATING_R18,
		EyeCatchImageUpdatedAt: "2026-01-05T00:00:00Z",
	})
}

func TestSeriesLeavesAbsentColumnsUnset(t *testing.T) {
	got, err := Series(SeriesRow{ID: testSeriesID, PublicID: "SERIES000001", Title: "Series 1"})
	if err != nil {
		t.Fatal(err)
	}
	expectMessage(t, got, &publiratypesv1.Series{
		Id:       testSeriesID.String(),
		PublicId: "SERIES000001",
		Title:    "Series 1",
	})
}

func TestSeriesRefusesAStoredValueItDoesNotKnow(t *testing.T) {
	for name, tc := range map[string]struct {
		row  SeriesRow
		want error
	}{
		"status":       {SeriesRow{Status: nullString("paused")}, ErrUnknownSeriesStatus},
		"age rating":   {SeriesRow{AgeRating: nullString("r20")}, ErrUnknownSeriesAgeRating},
		"availability": {SeriesRow{Availability: nullString("kiosk")}, ErrUnknownSurfaceAvailability},
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := Series(tc.row); !errors.Is(err, tc.want) {
				t.Fatalf("error = %v, want %v", err, tc.want)
			}
		})
	}
}
