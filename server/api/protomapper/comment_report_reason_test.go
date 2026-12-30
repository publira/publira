package protomapper

import (
	"errors"
	"testing"

	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
)

func TestCommentReportReasonRoundTripsEveryReason(t *testing.T) {
	stored := []string{CommentReportReasonSpam, CommentReportReasonAbuse, CommentReportReasonSpoiler, CommentReportReasonOther}
	fromStored := func(stored string) (publirav1.CommentReportReason, error) {
		return CommentReportReasonFromStored(stored), nil
	}
	checkRoundTrips(t, publirav1.CommentReportReason_name, stored, CommentReportReasonToStored, fromStored)
}

func TestCommentReportReasonToStoredRefusesAReasonItDoesNotStore(t *testing.T) {
	for _, reason := range []publirav1.CommentReportReason{
		publirav1.CommentReportReason_COMMENT_REPORT_REASON_UNSPECIFIED,
		publirav1.CommentReportReason(99),
	} {
		if _, err := CommentReportReasonToStored(reason); !errors.Is(err, ErrUnknownCommentReportReason) {
			t.Fatalf("CommentReportReasonToStored(%d) err = %v, want ErrUnknownCommentReportReason", reason, err)
		}
	}
}

func TestCommentReportReasonFromStoredAnswersUnspecifiedForAValueItDoesNotKnow(t *testing.T) {
	if got := CommentReportReasonFromStored("harassment"); got != publirav1.CommentReportReason_COMMENT_REPORT_REASON_UNSPECIFIED {
		t.Fatalf("CommentReportReasonFromStored(harassment) = %s, want unspecified", got)
	}
}
