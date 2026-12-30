package protomapper

import (
	"errors"
	"slices"
	"testing"

	"github.com/publira/publira/server/internal/ageverification"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
)

func TestSeriesStatusRoundTripsEveryStatus(t *testing.T) {
	stored := []string{seriesStatusOngoing, seriesStatusCompleted, seriesStatusHiatus}
	checkRoundTrips(t, publiratypesv1.SeriesStatus_name, stored, SeriesStatusToStored, SeriesStatusFromStored)
}

func TestSeriesAgeRatingRoundTripsEveryRating(t *testing.T) {
	stored := []string{ageverification.RatingAll, ageverification.RatingR15, ageverification.RatingR18}
	checkRoundTrips(t, publiratypesv1.SeriesAgeRating_name, stored, SeriesAgeRatingToStored, SeriesAgeRatingFromStored)
}

func TestSeriesStatusFromStoredRejectsAValueNamingNoStatus(t *testing.T) {
	if _, err := SeriesStatusFromStored("cancelled"); !errors.Is(err, ErrUnknownSeriesStatus) {
		t.Fatalf("SeriesStatusFromStored error = %v, want ErrUnknownSeriesStatus", err)
	}
}

func TestSeriesAgeRatingFromStoredRejectsAValueNamingNoRating(t *testing.T) {
	if _, err := SeriesAgeRatingFromStored("r12"); !errors.Is(err, ErrUnknownSeriesAgeRating) {
		t.Fatalf("SeriesAgeRatingFromStored error = %v, want ErrUnknownSeriesAgeRating", err)
	}
}

func TestSeriesMetadataToStoredRejectsAnUnknownEnumValue(t *testing.T) {
	if _, err := SeriesStatusToStored(publiratypesv1.SeriesStatus(99)); !errors.Is(err, ErrUnknownSeriesStatus) {
		t.Fatalf("status error = %v, want ErrUnknownSeriesStatus", err)
	}
	if _, err := SeriesAgeRatingToStored(publiratypesv1.SeriesAgeRating(99)); !errors.Is(err, ErrUnknownSeriesAgeRating) {
		t.Fatalf("age rating error = %v, want ErrUnknownSeriesAgeRating", err)
	}
}

// A client that carries neither field stores the same values the column
// defaults to, which is what keeps an older console saving series.
func TestUnspecifiedStoresTheColumnDefault(t *testing.T) {
	status, err := SeriesStatusToStored(publiratypesv1.SeriesStatus_SERIES_STATUS_UNSPECIFIED)
	if err != nil {
		t.Fatalf("SeriesStatusToStored(UNSPECIFIED): %v", err)
	}
	if status != seriesStatusOngoing {
		t.Fatalf("SeriesStatusToStored(UNSPECIFIED) = %q, want %q", status, seriesStatusOngoing)
	}

	rating, err := SeriesAgeRatingToStored(publiratypesv1.SeriesAgeRating_SERIES_AGE_RATING_UNSPECIFIED)
	if err != nil {
		t.Fatalf("SeriesAgeRatingToStored(UNSPECIFIED): %v", err)
	}
	if rating != ageverification.RatingAll {
		t.Fatalf("SeriesAgeRatingToStored(UNSPECIFIED) = %q, want %q", rating, ageverification.RatingAll)
	}
}

func TestScheduleWeekdaysToStoredSortsAndDeduplicates(t *testing.T) {
	stored, err := ScheduleWeekdaysToStored([]int32{5, 2, 5, 0})
	if err != nil {
		t.Fatalf("ScheduleWeekdaysToStored: %v", err)
	}
	if want := []int32{0, 2, 5}; !slices.Equal(stored, want) {
		t.Fatalf("stored weekdays = %v, want %v", stored, want)
	}
}

func TestScheduleWeekdaysToStoredKeepsAnEmptyScheduleEmpty(t *testing.T) {
	stored, err := ScheduleWeekdaysToStored(nil)
	if err != nil {
		t.Fatalf("ScheduleWeekdaysToStored: %v", err)
	}
	if len(stored) != 0 {
		t.Fatalf("stored weekdays = %v, want empty", stored)
	}
}

func TestScheduleWeekdaysToStoredRejectsADayOutsideTheWeek(t *testing.T) {
	for _, weekday := range []int32{-1, 7} {
		if _, err := ScheduleWeekdaysToStored([]int32{weekday}); !errors.Is(err, ErrInvalidScheduleWeekday) {
			t.Fatalf("ScheduleWeekdaysToStored(%d) error = %v, want ErrInvalidScheduleWeekday", weekday, err)
		}
	}
}
