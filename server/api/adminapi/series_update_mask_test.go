package adminapi

import (
	"testing"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
)

func TestApplyUpdateSeriesMask(t *testing.T) {
	t.Parallel()

	t.Run("without a mask the request is written as it is", func(t *testing.T) {
		t.Parallel()

		req := &publiraadminv1.UpdateSeriesRequest{Title: "Story"}
		got, writes, err := applyUpdateSeriesMask(req)
		if err != nil {
			t.Fatalf("applyUpdateSeriesMask: %v", err)
		}
		if got != req {
			t.Fatal("the request was replaced, want it written as it is")
		}
		want := seriesWrites{title: true, publication: true, tags: true, credits: true, genres: true}
		if writes != want {
			t.Fatalf("writes = %+v, want %+v", writes, want)
		}
	})

	t.Run("a mask clears what it does not name and states what it names", func(t *testing.T) {
		t.Parallel()

		req := &publiraadminv1.UpdateSeriesRequest{
			SeriesId:          "series",
			Locale:            "en",
			Title:             "Not named",
			Synopsis:          new("Not named either"),
			Status:            publirattypesv1.SeriesStatus_SERIES_STATUS_COMPLETED.Enum(),
			TagNames:          []string{"kept"},
			EyeCatchImageData: []byte("image"),
			UpdateMask:        &fieldmaskpb.FieldMask{Paths: []string{"age_rating", "weekly_schedule", "genre_ids", "published_at"}},
		}
		got, writes, err := applyUpdateSeriesMask(req)
		if err != nil {
			t.Fatalf("applyUpdateSeriesMask: %v", err)
		}
		if got.Title != "" || got.Synopsis != nil || got.Status != nil || got.TagNames != nil {
			t.Fatalf("fields the mask does not name = (%q, %v, %v, %v), want each cleared", got.Title, got.Synopsis, got.Status, got.TagNames)
		}
		if got.AgeRating == nil || got.GetAgeRating() != publirattypesv1.SeriesAgeRating_SERIES_AGE_RATING_UNSPECIFIED || got.WeeklySchedule == nil {
			t.Fatalf("fields the mask names = (%v, %v), want each stated with its default", got.AgeRating, got.WeeklySchedule)
		}
		if got.SeriesId != "series" || got.Locale != "en" || string(got.EyeCatchImageData) != "image" {
			t.Fatalf("selectors and eye-catch = (%q, %q, %q), want them as the request held them", got.SeriesId, got.Locale, got.EyeCatchImageData)
		}
		if req.Title != "Not named" || req.Status == nil {
			t.Fatal("the caller's request was changed")
		}
		want := seriesWrites{publication: true, genres: true}
		if writes != want {
			t.Fatalf("writes = %+v, want %+v", writes, want)
		}
	})

	t.Run("naming one half of the publication keeps the other from the request", func(t *testing.T) {
		t.Parallel()

		got, _, err := applyUpdateSeriesMask(&publiraadminv1.UpdateSeriesRequest{
			IsPublished: true,
			PublishedAt: "2026-12-08T00:00:00Z",
			UpdateMask:  &fieldmaskpb.FieldMask{Paths: []string{"published_at"}},
		})
		if err != nil {
			t.Fatalf("applyUpdateSeriesMask: %v", err)
		}
		if !got.IsPublished || got.PublishedAt != "2026-12-08T00:00:00Z" {
			t.Fatalf("publication = (%v, %q), want both as the request held them", got.IsPublished, got.PublishedAt)
		}
	})

	for name, paths := range map[string][]string{
		"no field":           {},
		"a selector":         {"locale"},
		"an unknown name":    {"subtitle"},
		"a nested name":      {"weekly_schedule.weekdays"},
		"a name twice":       {"tag_names", "tag_names"},
		"an eye-catch field": {"clear_eye_catch_image"},
		"the mask itself":    {"update_mask"},
	} {
		t.Run("refuses a mask naming "+name, func(t *testing.T) {
			t.Parallel()

			_, _, err := applyUpdateSeriesMask(&publiraadminv1.UpdateSeriesRequest{UpdateMask: &fieldmaskpb.FieldMask{Paths: paths}})
			if connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Fatalf("applyUpdateSeriesMask = %v, want %v", connect.CodeOf(err), connect.CodeInvalidArgument)
			}
		})
	}
}
