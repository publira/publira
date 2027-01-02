package adminapi

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/google/uuid"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// The series read the web apps cache answers when the next episode is to be
// published, so every write that changes the answer owes that read a drop,
// though no episode was published or taken down.
func TestDBWritesThatMoveTheNextEpisodeDropTheSeriesRead(t *testing.T) {
	t.Parallel()

	env := newReaderIconDBEnv(t)
	f := env.seedEpisodeReviewFixture(t, "NXTDRP")
	env.PG.SeedEpisodeImage(t, f.admin.Tenant.ID, uuid.MustParse(f.episodeID), 1)
	ctx := testutil.WithBearer(context.Background(), f.admin.token())
	series := env.seriesClient()
	tag := fmt.Sprintf("tenant:%s:series:detail", f.admin.Tenant.ID)
	drops := 0
	assertDropped := func(after string) {
		t.Helper()
		count := 0
		for _, recorded := range env.revalidatedTags(t, f.admin.Tenant) {
			if recorded == tag {
				count++
			}
		}
		if count != drops+1 {
			t.Fatalf("drops after %s = %d, want %d", after, count, drops+1)
		}
		drops = count
	}
	schedule := func(scheduledAt string) {
		t.Helper()
		if _, err := series.UpdateEpisodePublishSchedule(ctx, &publiraadminv1.UpdateEpisodePublishScheduleRequest{
			Tenant: f.admin.tenantContext(), EpisodeId: f.episodeID, ScheduledAt: scheduledAt,
		}); err != nil {
			t.Fatalf("UpdateEpisodePublishSchedule(%q): %v", scheduledAt, err)
		}
	}
	at := func(days int) string {
		return time.Now().AddDate(0, 0, days).UTC().Format(time.RFC3339)
	}

	schedule(at(7))
	assertDropped("scheduling the episode")
	schedule(at(8))
	assertDropped("rescheduling the episode")
	env.setEpisodeReviewRequired(t, f.admin, true)
	assertDropped("turning review on")
	if _, err := series.ApproveEpisode(ctx, &publiraadminv1.ApproveEpisodeRequest{
		Tenant: f.admin.tenantContext(), EpisodeId: f.episodeID,
	}); err != nil {
		t.Fatalf("ApproveEpisode: %v", err)
	}
	assertDropped("approving the episode ahead of its time")
	env.setEpisodeReviewRequired(t, f.admin, false)
	assertDropped("turning review off")
	schedule("")
	assertDropped("taking the episode back to a draft")
}
