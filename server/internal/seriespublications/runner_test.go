package seriespublications

import (
	"slices"
	"testing"

	"github.com/google/uuid"
)

// The series' own page is cached under its tag while the series is not found,
// so the drop names it beside the tenant's lists and creator pages.
func TestRevalidateTagsNameTheSeriesBesideTheTenantsLists(t *testing.T) {
	tenantID := uuid.Must(uuid.NewV7())
	prefix := "tenant:" + tenantID.String() + ":"

	want := []string{prefix + "series:list", prefix + "series:detail", prefix + "creators", prefix + "series:SERIESA00001"}
	if got := RevalidateTags(tenantID, "SERIESA00001"); !slices.Equal(got, want) {
		t.Fatalf("tags = %v, want %v", got, want)
	}
}
